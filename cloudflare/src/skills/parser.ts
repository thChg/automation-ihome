import { HTTPException } from 'hono/http-exception'
import { sanitizeSiteSlug } from '../seo/sites'
import { MAX_SKILL_FILE_BYTES } from './types'

export interface ParsedMarkdownSkill {
  name: string
  description: string
  contentMd: string
  contentChars: number
  estimatedTokens: number
}

const BLOCK_SCALAR_RE = /^([>|])([+-])?$/
const TOP_LEVEL_KEY_RE = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/
const H1_HEADING_RE = /^#[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/m

export function estimateSkillTokens(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0
  return Math.ceil(chars / 3.5)
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\(["\\ntr])/g, (_, ch: string) => {
        if (ch === 'n') return '\n'
        if (ch === 't') return '\t'
        if (ch === 'r') return '\r'
        return ch
      })
      .trim()
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'").trim()
  }
  return trimmed
}

function foldBlockScalarLines(lines: string[], style: '>' | '|'): string {
  // Trim leading/trailing blank lines for metadata values
  let start = 0
  let end = lines.length
  while (start < end && lines[start].trim() === '') start++
  while (end > start && lines[end - 1].trim() === '') end--
  const slice = lines.slice(start, end)
  if (slice.length === 0) return ''

  let minIndent = Infinity
  for (const line of slice) {
    if (line.trim() === '') continue
    const indentMatch = line.match(/^[ \t]*/)
    const indentLen = indentMatch ? indentMatch[0].length : 0
    if (indentLen < minIndent) minIndent = indentLen
  }
  if (!Number.isFinite(minIndent)) minIndent = 0

  const dedented = slice.map((line) => (line.trim() === '' ? '' : line.slice(minIndent)))
  if (style === '|') {
    return dedented.join('\n').trim()
  }

  // Folded scalar ('>'): join consecutive non-empty lines with a single space,
  // preserving blank lines as paragraph breaks.
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of dedented) {
    if (line.trim() === '') {
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
    } else {
      current.push(line.trim())
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join(' '))
  }
  return paragraphs.join('\n').trim()
}

function parseYamlFrontmatter(lines: string[]): Record<string, string> {
  const fields: Record<string, string> = {}
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      i++
      continue
    }

    const match = line.match(TOP_LEVEL_KEY_RE)
    if (!match) {
      i++
      continue
    }

    const key = match[1].toLowerCase()
    const rawValue = match[2].trim()
    const blockMatch = rawValue.match(BLOCK_SCALAR_RE)

    if (blockMatch) {
      const style = blockMatch[1] as '>' | '|'
      const blockLines: string[] = []
      i++
      while (i < lines.length) {
        const nextLine = lines[i]
        if (nextLine.trim() === '' || /^[ \t]+/.test(nextLine)) {
          blockLines.push(nextLine)
          i++
        } else {
          break
        }
      }
      fields[key] = foldBlockScalarLines(blockLines, style)
      continue
    }

    if (rawValue === '') {
      const continuationLines: string[] = []
      i++
      while (i < lines.length) {
        const nextLine = lines[i]
        if (nextLine.trim() === '' || /^[ \t]+/.test(nextLine)) {
          continuationLines.push(nextLine)
          i++
        } else {
          break
        }
      }
      if (key === 'name' || key === 'description') {
        fields[key] = foldBlockScalarLines(continuationLines, '>')
      }
      continue
    }

    const parts = [unquoteYamlScalar(rawValue)]
    i++
    while (i < lines.length) {
      const nextLine = lines[i]
      if (/^[ \t]+\S/.test(nextLine) && !TOP_LEVEL_KEY_RE.test(nextLine.trim())) {
        parts.push(nextLine.trim())
        i++
      } else {
        break
      }
    }
    fields[key] = parts.join(' ').trim()
  }

  return fields
}

function extractFilenameStem(filename?: string): string {
  if (!filename || typeof filename !== 'string') return ''
  const normalized = filename.normalize('NFC').trim()
  if (!normalized) return ''
  const base = normalized.split(/[\\/]/).pop() || ''
  return base.replace(/\.(md|markdown)$/i, '').trim()
}

export function deriveSkillSlug(name: string, filename?: string): string {
  const fromName = sanitizeSiteSlug(name)
  if (fromName) return fromName
  const fromFile = sanitizeSiteSlug(extractFilenameStem(filename))
  if (fromFile) return fromFile
  return 'skill'
}

function extractFirstH1Heading(markdown: string): string {
  const lines = markdown.split('\n')
  let inFence = false
  let fenceChar = ''

  for (const line of lines) {
    const fenceMatch = line.match(/^[ \t]*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0]
      if (!inFence) {
        inFence = true
        fenceChar = markerChar
      } else if (markerChar === fenceChar) {
        inFence = false
        fenceChar = ''
      }
      continue
    }
    if (inFence) continue

    const headingMatch = line.match(H1_HEADING_RE)
    if (headingMatch) {
      return headingMatch[1].trim()
    }
  }
  return ''
}

function hasFrontmatterKey(lines: string[]): boolean {
  return lines.some((line) => TOP_LEVEL_KEY_RE.test(line))
}

export function parseMarkdownSkill(raw: string, filename?: string): ParsedMarkdownSkill {
  if (typeof raw !== 'string') {
    throw new HTTPException(400, { message: 'Nội dung file Skill không hợp lệ.' })
  }

  const byteLength = new TextEncoder().encode(raw).byteLength
  if (byteLength > MAX_SKILL_FILE_BYTES) {
    throw new HTTPException(400, {
      message: 'File Skill vượt quá giới hạn tối đa 100 KB (102.400 byte).',
    })
  }

  const normalized = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')

  const lines = normalized.split('\n')
  let frontmatter: Record<string, string> = {}
  let body = normalized

  if (lines.length >= 2 && /^---[ \t]*$/.test(lines[0])) {
    let closingIndex = -1
    for (let i = 1; i < lines.length; i++) {
      if (/^---[ \t]*$/.test(lines[i])) {
        closingIndex = i
        break
      }
    }
    if (closingIndex !== -1) {
      const candidateLines = lines.slice(1, closingIndex)
      if (hasFrontmatterKey(candidateLines)) {
        frontmatter = parseYamlFrontmatter(candidateLines)
        body = lines.slice(closingIndex + 1).join('\n')
      }
    }
  }

  const contentMd = body.trim()
  if (!contentMd) {
    throw new HTTPException(400, { message: 'Nội dung file Skill không được để trống.' })
  }

  const h1Title = extractFirstH1Heading(contentMd)
  const fileStem = extractFilenameStem(filename)

  const name = (frontmatter.name || h1Title || fileStem || 'Skill chưa đặt tên').trim()
  const description = (frontmatter.description || '').trim()
  const contentChars = contentMd.length
  const estimatedTokens = estimateSkillTokens(contentChars)

  return {
    name,
    description,
    contentMd,
    contentChars,
    estimatedTokens,
  }
}
