import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ComponentProps } from 'react';
import { moneyShort, num } from '../lib/format';

/*
 * Recharts types its Tooltip callbacks as an intersection of two overloads that
 * a plain (value, name, item) function cannot satisfy structurally. The casts
 * below are confined to this boundary; the runtime shapes are what Recharts
 * actually passes.
 */
type TooltipComponentProps = ComponentProps<typeof Tooltip>;
type ValueFormatter = TooltipComponentProps['formatter'];
type LabelFormatter = TooltipComponentProps['labelFormatter'];

export const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

const axisProps = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-axis)', fontSize: 11 },
  tickLine: false,
} as const;

const tooltipStyle = {
  contentStyle: {
    background: 'var(--color-surface, #1c1c1f)',
    border: '1px solid var(--chart-grid)',
    borderRadius: 10,
    fontSize: 12,
    color: 'var(--color-foreground, #fff)',
  },
  labelStyle: { color: 'var(--chart-axis)', marginBottom: 4 },
  cursor: { fill: 'var(--chart-grid)' },
} as const;

export interface SeriesDef {
  key: string;
  name: string;
  color?: string;
  /** Format values as money rather than plain counts. */
  money?: boolean;
}

interface TimeChartProps {
  data: Array<Record<string, unknown>>;
  series: SeriesDef[];
  xKey: string;
  xFormatter: (v: string) => string;
  height?: number;
  type?: 'area' | 'bar';
}

export function TimeChart({
  data,
  series,
  xKey,
  xFormatter,
  height = 280,
  type = 'area',
}: TimeChartProps) {
  const fmt = ((value: number, _name: string, item: { dataKey?: string | number }) => {
    const def = series.find((s) => s.key === item?.dataKey);
    return def?.money ? moneyShort(value) : num(value);
  }) as ValueFormatter;

  const labelFmt = ((label: string) => xFormatter(label)) as LabelFormatter;

  if (type === 'bar') {
    return (
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={xFormatter} {...axisProps} />
          <YAxis tickFormatter={(v: number) => moneyShort(v)} width={70} {...axisProps} />
          <Tooltip {...tooltipStyle} formatter={fmt} labelFormatter={labelFmt} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.name}
              fill={s.color ?? CHART_COLORS[i % CHART_COLORS.length]}
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
        <defs>
          {series.map((s, i) => {
            const color = s.color ?? CHART_COLORS[i % CHART_COLORS.length];
            return (
              <linearGradient key={s.key} id={`grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            );
          })}
        </defs>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey={xKey} tickFormatter={xFormatter} {...axisProps} />
        <YAxis tickFormatter={(v: number) => moneyShort(v)} width={70} {...axisProps} />
        <Tooltip {...tooltipStyle} formatter={fmt} labelFormatter={labelFmt} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {series.map((s, i) => {
          const color = s.color ?? CHART_COLORS[i % CHART_COLORS.length];
          return (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={color}
              strokeWidth={2}
              fill={`url(#grad-${s.key})`}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          );
        })}
      </AreaChart>
    </ResponsiveContainer>
  );
}

interface RankBarProps {
  data: Array<{ name: string; value: number }>;
  height?: number;
  money?: boolean;
  colorByIndex?: boolean;
  /** Colour negative bars as losses. */
  signed?: boolean;
}

/** Horizontal ranking bar chart — used for top products, channels, customers. */
export function RankBar({ data, height = 320, money = true, colorByIndex, signed }: RankBarProps) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 0 }}>
        <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
        <XAxis type="number" tickFormatter={(v: number) => (money ? moneyShort(v) : num(v))} {...axisProps} />
        <YAxis
          type="category"
          dataKey="name"
          width={230}
          {...axisProps}
          tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
          tickFormatter={(v: string) => (v.length > 34 ? `${v.slice(0, 33)}…` : v)}
        />
        <Tooltip
          {...tooltipStyle}
          formatter={((v: number) => (money ? moneyShort(v) : num(v))) as ValueFormatter}
        />
        <Bar dataKey="value" radius={[0, 4, 4, 0]} isAnimationActive={false}>
          {data.map((d, i) => (
            <Cell
              key={d.name + String(i)}
              fill={
                signed && d.value < 0
                  ? 'var(--chart-4)'
                  : colorByIndex
                    ? CHART_COLORS[i % CHART_COLORS.length]
                    : 'var(--chart-1)'
              }
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export { Line };
