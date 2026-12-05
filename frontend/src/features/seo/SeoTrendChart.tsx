import { useState } from 'react'
import type { SeoDailyPoint } from '../../api'

interface SeoTrendChartProps {
  series: SeoDailyPoint[]
  days: number
  onChangeDays: (days: number) => void
}

export function SeoTrendChart({ series, days, onChangeDays }: SeoTrendChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const currentPoints = series.filter((pt) => pt.period === 'current')
  const displayPoints = currentPoints.length > 0 ? currentPoints : series

  if (displayPoints.length === 0) {
    return (
      <section className="seo-card seo-chart-card">
        <div className="seo-card-header">
          <div>
            <h2>Xu hướng Traffic &amp; Impressions (Google Search Console)</h2>
            <p className="seo-muted">Chưa có dữ liệu GSC. Hãy chọn Search Console Property trong Configuration rồi bấm &ldquo;Chỉ đồng bộ GSC&rdquo;.</p>
          </div>
        </div>
      </section>
    )
  }

  const width = 880
  const height = 220
  const padLeft = 44
  const padRight = 44
  const padTop = 18
  const padBottom = 30
  const innerW = width - padLeft - padRight
  const innerH = height - padTop - padBottom

  const maxClicks = Math.max(1, ...displayPoints.map((p) => p.clicks))
  const maxImpr = Math.max(1, ...displayPoints.map((p) => p.impressions))

  const xFor = (i: number) =>
    displayPoints.length === 1 ? padLeft + innerW / 2 : padLeft + (i / (displayPoints.length - 1)) * innerW
  const yClicks = (v: number) => padTop + innerH - (v / maxClicks) * innerH
  const yImpr = (v: number) => padTop + innerH - (v / maxImpr) * innerH

  const clicksLine = displayPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yClicks(p.clicks).toFixed(1)}`).join(' ')
  const clicksArea = `${clicksLine} L${xFor(displayPoints.length - 1).toFixed(1)},${(padTop + innerH).toFixed(1)} L${xFor(0).toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
  const imprLine = displayPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yImpr(p.impressions).toFixed(1)}`).join(' ')

  const hovered = hoveredIdx !== null ? displayPoints[hoveredIdx] : null

  return (
    <section className="seo-card seo-chart-card">
      <div className="seo-card-header">
        <div>
          <h2>Xu hướng Traffic &amp; Impressions ({days} ngày gần nhất)</h2>
          <div className="seo-chart-legend">
            <span><i className="legend-dot legend-clicks" /> Clicks (tối đa {maxClicks.toLocaleString('en-US')})</span>
            <span><i className="legend-dot legend-impr" /> Impressions (tối đa {maxImpr.toLocaleString('en-US')})</span>
          </div>
        </div>
        <div className="seo-window-switch">
          {[28, 56].map((d) => (
            <button
              key={d}
              type="button"
              className={days === d ? 'active' : ''}
              onClick={() => onChangeDays(d)}
            >
              {d} ngày
            </button>
          ))}
        </div>
      </div>

      <div className="seo-chart-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} className="seo-svg-chart" role="img" aria-label="Biểu đồ Clicks và Impressions từ Google Search Console">
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + innerH * ratio
            return <line key={ratio} x1={padLeft} y1={y} x2={width - padRight} y2={y} className="seo-grid-line" />
          })}
          <path d={clicksArea} className="seo-clicks-area" />
          <path d={imprLine} className="seo-impr-line" />
          <path d={clicksLine} className="seo-clicks-line" />
          {displayPoints.map((pt, idx) => (
            <g key={pt.date}>
              <circle
                cx={xFor(idx)}
                cy={yClicks(pt.clicks)}
                r={hoveredIdx === idx ? 5 : 2.5}
                className="seo-clicks-dot"
              />
              <rect
                x={xFor(idx) - Math.max(8, innerW / Math.max(1, displayPoints.length) / 2)}
                y={padTop}
                width={Math.max(16, innerW / Math.max(1, displayPoints.length))}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            </g>
          ))}
          <text x={padLeft} y={height - 8} className="seo-axis-label">{displayPoints[0]?.date}</text>
          <text x={width - padRight} y={height - 8} textAnchor="end" className="seo-axis-label">
            {displayPoints[displayPoints.length - 1]?.date}
          </text>
        </svg>

        {hovered && (
          <div className="seo-chart-tooltip">
            <strong>{hovered.date}</strong>
            <span>Clicks: <b>{hovered.clicks.toLocaleString('en-US')}</b></span>
            <span>Impressions: <b>{hovered.impressions.toLocaleString('en-US')}</b></span>
            <span>CTR: <b>{(hovered.ctr * 100).toFixed(2)}%</b></span>
            <span>Vị trí TB: <b>{hovered.position.toFixed(1)}</b></span>
          </div>
        )}
      </div>
    </section>
  )
}
