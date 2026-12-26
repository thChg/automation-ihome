import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { PriceScanSnapshotSummary } from '../../api'
import { formatVnd } from '../products/product-helpers'

interface PricingHistoryChartProps {
  history: PriceScanSnapshotSummary[]
}

export function PricingHistoryChart({ history }: PricingHistoryChartProps) {
  if (history.length === 0) {
    return (
      <p className="py-10 text-center text-xs text-muted-foreground">
        Chưa có dữ liệu lịch sử quét giá.
      </p>
    )
  }

  const data = [...history]
    .reverse()
    .map((point) => ({
      date: point.createdAt.slice(5, 16).replace('T', ' '),
      ownPrice: point.ownSalePrice ?? point.ownRegularPrice,
      marketMin: point.marketMinPrice,
      marketMedian: point.marketMedianPrice,
    }))

  return (
    <div className="h-[240px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis dataKey="date" tick={{ fontSize: 10 }} />
          <YAxis
            tick={{ fontSize: 10 }}
            width={62}
            tickFormatter={(v: number) => `${Math.round(v / 1_000_000)}tr`}
          />
          <Tooltip
            formatter={(val) =>
              typeof val === 'number' ? formatVnd(val) : String(val ?? '—')
            }
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line
            type="monotone"
            dataKey="ownPrice"
            name="Giá của bạn"
            stroke="#ef4444"
            strokeWidth={2}
            dot={{ r: 3 }}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="marketMin"
            name="Thấp nhất TT"
            stroke="#72a440"
            strokeWidth={2}
            dot={{ r: 3 }}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="marketMedian"
            name="Trung vị TT"
            stroke="#3b82f6"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
