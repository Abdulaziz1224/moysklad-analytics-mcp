import { useState } from 'react';
import { Button } from '@heroui/react';
import { Panel } from '../components/Panel';
import { KpiCard } from '../components/KpiCard';
import { TimeChart } from '../components/charts';
import { useApi } from '../lib/api';
import { axisDate, moneyShort, num } from '../lib/format';
import type { Period, Trends } from '../lib/types';

const intervals: Array<{ id: 'hour' | 'day' | 'month'; label: string }> = [
  { id: 'hour', label: 'По часам' },
  { id: 'day', label: 'По дням' },
  { id: 'month', label: 'По месяцам' },
];

export function TrendsPage({ period }: { period: Period }) {
  const [interval, setInterval] = useState<'hour' | 'day' | 'month'>('day');
  const { data, loading, error } = useApi<Trends>('/stats/trends', { ...period, interval });

  const series = data?.series ?? [];
  const fmt = (v: string) => axisDate(v, interval);

  const switcher = (
    <div className="flex flex-wrap gap-2">
      {intervals.map((i) => (
        <Button
          key={i.id}
          size="sm"
          variant={i.id === interval ? 'primary' : 'secondary'}
          onPress={() => setInterval(i.id)}
        >
          {i.label}
        </Button>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Продажи за период" value={moneyShort(data?.totals.sales)} loading={loading} />
        <KpiCard label="Сумма заказов" value={moneyShort(data?.totals.ordersSum)} loading={loading} />
        <KpiCard label="Заказов" value={num(data?.totals.orders)} loading={loading} />
        <KpiCard
          label="Средний заказ"
          value={
            data && data.totals.orders > 0 ? moneyShort(data.totals.ordersSum / data.totals.orders) : '—'
          }
          loading={loading}
        />
      </div>

      <Panel
        title="Продажи и заказы"
        description="Отгрузки против заказов покупателей"
        loading={loading}
        error={error}
        empty={!series.length}
        action={switcher}
      >
        <TimeChart
          data={series}
          xKey="date"
          xFormatter={fmt}
          height={320}
          series={[
            { key: 'salesSum', name: 'Продажи', money: true },
            { key: 'ordersSum', name: 'Заказы', money: true },
          ]}
        />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title="Количество заказов"
          loading={loading}
          error={error}
          empty={!series.length}
        >
          <TimeChart
            data={series}
            xKey="date"
            xFormatter={fmt}
            type="bar"
            series={[{ key: 'ordersCount', name: 'Заказов' }]}
          />
        </Panel>

        <Panel
          title="Движение денег"
          description="Поступления и списания"
          loading={loading}
          error={error}
          empty={!data?.available.money}
          emptyText="Отчёт по деньгам недоступен для этого токена"
        >
          <TimeChart
            data={series}
            xKey="date"
            xFormatter={fmt}
            series={[
              { key: 'cashIn', name: 'Приход', money: true, color: 'var(--chart-2)' },
              { key: 'cashOut', name: 'Расход', money: true, color: 'var(--chart-4)' },
            ]}
          />
        </Panel>
      </div>

      {data && !data.available.sales ? (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          Отчёт продаж недоступен — вероятно, у пользователя токена нет прав на просмотр продаж.
        </div>
      ) : null}
    </div>
  );
}
