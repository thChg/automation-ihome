import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function stripJsoncComments(text) {
  let out = ''
  let inString = false
  let escaped = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

export function joinRoutePath(prefix, subPath) {
  const cleanPrefix = prefix.replace(/\/+$/, '')
  const cleanSub = subPath.startsWith('/') ? subPath : `/${subPath}`
  if (cleanSub === '/') return cleanPrefix || '/'
  return `${cleanPrefix}${cleanSub}`
}

export function extractHonoRoutes(source, prefix, relFile) {
  const routerNames = new Set()
  const declRe = /\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+Hono\b/g
  for (const match of source.matchAll(declRe)) {
    routerNames.add(match[1])
  }
  if (routerNames.size === 0) return []

  const escapedNames = [...routerNames].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const routeRe = new RegExp(
    `\\b(?:${escapedNames})\\.(get|post|patch|put|delete)\\(\\s*['"]([^'"]+)['"]`,
    'g',
  )
  const routes = []
  for (const match of source.matchAll(routeRe)) {
    routes.push({
      method: match[1].toUpperCase(),
      path: joinRoutePath(prefix, match[2]),
      file: relFile,
    })
  }
  return routes
}

function readIfExists(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null
}

function listFilesSorted(dirPath, rootDir) {
  if (!fs.existsSync(dirPath)) return []
  const out = []
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      out.push(...listFilesSorted(full, rootDir))
    } else if (entry.isFile()) {
      out.push(path.relative(rootDir, full).split(path.sep).join('/'))
    }
  }
  return out.sort()
}

function parseImportMap(source) {
  const importMap = new Map()
  const importRe = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g
  for (const match of source.matchAll(importRe)) {
    const specifiers = match[1].split(',').map((s) => s.trim()).filter(Boolean)
    const target = match[2]
    for (const spec of specifiers) {
      const cleaned = spec.replace(/^type\s+/, '')
      const parts = cleaned.split(/\s+as\s+/)
      const localName = (parts[1] || parts[0]).trim()
      importMap.set(localName, target)
    }
  }
  return importMap
}

function resolveRouteModulePath(baseDir, relImport) {
  if (!relImport.startsWith('.')) return null
  const directTs = path.resolve(baseDir, `${relImport}.ts`)
  if (fs.existsSync(directTs) && fs.statSync(directTs).isFile()) return directTs
  const indexTs = path.resolve(baseDir, relImport, 'index.ts')
  if (fs.existsSync(indexTs) && fs.statSync(indexTs).isFile()) return indexTs
  return null
}

function extractMountedRoutes(rootDir, relFile, prefix, visited) {
  const visitKey = `${relFile}::${prefix}`
  if (visited.has(visitKey)) return []
  visited.add(visitKey)

  const absFile = path.join(rootDir, relFile)
  const source = readIfExists(absFile)
  if (!source) return []

  const routes = extractHonoRoutes(source, prefix, relFile)

  const routerNames = new Set()
  const declRe = /\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+Hono\b/g
  for (const match of source.matchAll(declRe)) {
    routerNames.add(match[1])
  }
  if (routerNames.size === 0) return routes

  const importMap = parseImportMap(source)
  const escapedNames = [...routerNames].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const mountRe = new RegExp(
    `\\b(?:${escapedNames})\\.route\\(\\s*['"]([^'"]+)['"]\\s*,\\s*([A-Za-z_$][\\w$]*)\\s*\\)`,
    'g',
  )
  for (const match of source.matchAll(mountRe)) {
    const subPrefix = match[1]
    const childVar = match[2]
    const relImport = importMap.get(childVar)
    if (!relImport) continue
    const resolved = resolveRouteModulePath(path.dirname(absFile), relImport)
    if (!resolved) continue
    const childRelFile = path.relative(rootDir, resolved).split(path.sep).join('/')
    const childPrefix = joinRoutePath(prefix, subPrefix)
    routes.push(...extractMountedRoutes(rootDir, childRelFile, childPrefix, visited))
  }

  return routes
}

function extractApiRoutes(rootDir) {
  return extractMountedRoutes(rootDir, 'cloudflare/src/api.ts', '', new Set())
}

function stripSqlCommentsAndLiterals(sql) {
  let out = ''
  let inSingle = false
  let inDouble = false
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    const next = sql[i + 1]
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i += 2
        continue
      }
      if (ch === "'") {
        inSingle = false
        out += "'"
      }
      i += 1
      continue
    }
    if (inDouble) {
      out += ch
      if (ch === '"' && next === '"') {
        out += next
        i += 2
        continue
      }
      if (ch === '"') inDouble = false
      i += 1
      continue
    }
    if (ch === '-' && next === '-') {
      i += 2
      while (i < sql.length && sql[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === "'") {
      inSingle = true
      out += "'"
      i += 1
      continue
    }
    if (ch === '"') {
      inDouble = true
      out += ch
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function normalizeSqlIdent(raw) {
  return raw.replace(/^["`\[]|["`\]]$/g, '')
}

export function extractD1Tables(rootDir) {
  const migDir = path.join(rootDir, 'cloudflare/migrations')
  if (!fs.existsSync(migDir)) return []
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()
  const tableMap = new Map()
  const ident = '(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[A-Za-z_][\\w]*)'
  const ddlRe = new RegExp(
    `\\bCREATE\\s+(?:(TEMP|TEMPORARY)\\s+)?TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(${ident})`
      + `|\\bDROP\\s+TABLE(?:\\s+IF\\s+EXISTS)?\\s+(${ident})`
      + `|\\bALTER\\s+TABLE\\s+(${ident})\\s+RENAME\\s+TO\\s+(${ident})`,
    'gi',
  )
  for (const file of files) {
    const rawSql = fs.readFileSync(path.join(migDir, file), 'utf8')
    const sql = stripSqlCommentsAndLiterals(rawSql)
    const migration = `cloudflare/migrations/${file}`
    for (const match of sql.matchAll(ddlRe)) {
      if (match[2]) {
        if (match[1]) continue
        const name = normalizeSqlIdent(match[2])
        if (!tableMap.has(name)) {
          tableMap.set(name, { table: name, migration })
        }
      } else if (match[3]) {
        const name = normalizeSqlIdent(match[3])
        tableMap.delete(name)
      } else if (match[4] && match[5]) {
        const oldName = normalizeSqlIdent(match[4])
        const newName = normalizeSqlIdent(match[5])
        const prev = tableMap.get(oldName)
        tableMap.delete(oldName)
        tableMap.set(newName, { table: newName, migration: prev ? prev.migration : migration })
      }
    }
  }
  return [...tableMap.values()]
}

function extractWrangler(rootDir) {
  const raw = readIfExists(path.join(rootDir, 'cloudflare/wrangler.jsonc'))
  if (!raw) return null
  return JSON.parse(stripJsoncComments(raw))
}

function extractFrontendRoutes(rootDir) {
  const appSource = readIfExists(path.join(rootDir, 'frontend/src/App.tsx'))
  if (!appSource) return []
  const routes = []
  const routeRe = /<Route\b[^>]*\bpath="([^"]+)"[^>]*\belement=\{([^}]+)\}/g
  for (const match of appSource.matchAll(routeRe)) {
    const routePath = match[1]
    const rawEl = match[2].replace(/\s+/g, ' ').trim()
    if (routePath === '*') continue
    routes.push({ path: routePath, element: rawEl })
  }
  return routes
}

function groupByDirectory(files) {
  const groups = new Map()
  for (const file of files) {
    const idx = file.lastIndexOf('/')
    const dir = idx >= 0 ? file.slice(0, idx) : '.'
    const base = idx >= 0 ? file.slice(idx + 1) : file
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(base)
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

export function generateRepoMap(rootDir = process.cwd()) {
  const apiRoutes = extractApiRoutes(rootDir)
  const d1Tables = extractD1Tables(rootDir)
  const wrangler = extractWrangler(rootDir)
  const feRoutes = extractFrontendRoutes(rootDir)

  const beFiles = listFilesSorted(path.join(rootDir, 'cloudflare/src'), rootDir)
  const feApiFiles = listFilesSorted(path.join(rootDir, 'frontend/src/api'), rootDir)
  const feFeatureFiles = listFilesSorted(path.join(rootDir, 'frontend/src/features'), rootDir)

  const lines = [
    '# Repository Map (Auto-Generated)',
    '',
    '> Generated deterministically by `npm run map` (`scripts/gen-repo-map.mjs`). Do not hand-edit.',
    '> Read this file instead of running repo-wide `find`/`grep` to locate routes, tables, bindings, and modules.',
    '',
    '## 1. Cloudflare Bindings & Triggers (`cloudflare/wrangler.jsonc`)',
    '',
  ]

  if (wrangler) {
    const d1 = (wrangler.d1_databases || []).map((d) => `\`${d.binding}\` (${d.database_name})`).join(', ') || 'none'
    const workflows = (wrangler.workflows || []).map((w) => `\`${w.binding}\` (${w.class_name})`).join(', ') || 'none'
    const queues = (wrangler.queues?.producers || []).map((q) => `\`${q.binding}\` (${q.queue})`).join(', ') || 'none'
    const crons = (wrangler.triggers?.crons || []).map((c) => `\`${c}\``).join(', ') || 'none'
    lines.push(
      `- **Worker:** \`${wrangler.name || 'unknown'}\` (entry: \`cloudflare/${wrangler.main || 'src/index.ts'}\`, assets: \`${wrangler.assets?.directory || 'none'}\`)`,
      `- **D1 Databases:** ${d1}`,
      `- **Workflows:** ${workflows}`,
      `- **Queues:** ${queues}`,
      `- **Cron Triggers:** ${crons}`,
      '',
    )
  }

  lines.push(
    '## 2. Backend API Routes',
    '',
    '| Method | Path | Source |',
    '| --- | --- | --- |',
  )
  for (const r of apiRoutes) {
    lines.push(`| ${r.method} | \`${r.path}\` | \`${r.file}\` |`)
  }
  lines.push('')

  lines.push(
    '## 3. D1 Database Tables',
    '',
    '| Table | Migration |',
    '| --- | --- |',
  )
  for (const t of d1Tables) {
    lines.push(`| \`${t.table}\` | \`${t.migration}\` |`)
  }
  lines.push('')

  lines.push(
    '## 4. Frontend Routes (`frontend/src/App.tsx`)',
    '',
    '| Route | Component / Redirect |',
    '| --- | --- |',
  )
  for (const r of feRoutes) {
    lines.push(`| \`${r.path}\` | \`${r.element}\` |`)
  }
  lines.push('')

  lines.push('## 5. Backend Source Modules (`cloudflare/src/`)', '')
  for (const [dir, files] of groupByDirectory(beFiles)) {
    lines.push(`- \`${dir}/\`: ${files.map((f) => `\`${f}\``).join(', ')}`)
  }
  lines.push('')

  lines.push('## 6. Frontend API & Feature Modules (`frontend/src/`)', '')
  for (const [dir, files] of groupByDirectory([...feApiFiles, ...feFeatureFiles])) {
    lines.push(`- \`${dir}/\`: ${files.map((f) => `\`${f}\``).join(', ')}`)
  }
  lines.push('')

  return `${lines.join('\n')}`
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  const rootDir = process.cwd()
  const outPath = path.join(rootDir, 'docs/REPO_MAP.md')
  const checkMode = process.argv.includes('--check')
  const generated = generateRepoMap(rootDir)

  if (checkMode) {
    const existing = readIfExists(outPath)
    if (existing !== generated) {
      console.error('docs/REPO_MAP.md is out of date. Run `npm run map` and commit the updated map.')
      process.exit(1)
    }
    console.log('docs/REPO_MAP.md is up to date.')
  } else {
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, generated, 'utf8')
    console.log(`Generated ${path.relative(rootDir, outPath)} (${generated.split('\n').length} lines).`)
  }
}
