import { useState } from 'react';
import { Button } from '@heroui/react';
import { Panel } from '../components/Panel';
import { DataTable, type Column } from '../components/DataTable';
import { useApi } from '../lib/api';
import { money, num, percent } from '../lib/format';
import type { Period, ProductRow, Products } from '../lib/types';

type Tab = 'revenue' | 'profit' | 'loss' | 'returns';

const tabs: Array<{ id: Tab; label: string; description: string }> = [
  { id: 'revenue', label: 'По выручке', description: 'Товары, приносящие больше всего денег' },
  { id: 'profit', label: 'По прибыли', description: 'Товары с наибольшей валовой прибылью' },
  { id: 'loss', label: 'Убыточные', description: 'Проданы ниже себестоимости' },
  { id: 'returns', label: 'Возвраты', description: 'Наибольшая сумма возвратов' },
];

const columns: Array<Column<ProductRow>> = [
  {
    key: 'name',
    header: 'Товар',
    render: (p) => (
      <div className="min-w-0">
        <div className="truncate font-medium">{p.name}</div>
        {p.article ? <div className="truncate text-xs text-foreground-secondary">{p.article}</div> : null}
      </div>
    ),
    sortValue: (p) => p.name,
    width: '30%',
  },
  { key: 'quantity', header: 'Кол-во', numeric: true, render: (p) => num(p.quantity, 2), sortValue: (p) => p.quantity },
  { key: 'avgPrice', header: 'Ср. цена', numeric: true, render: (p) => money(p.avgPrice), sortValue: (p) => p.avgPrice },
  { key: 'revenue', header: 'Выручка', numeric: true, render: (p) => money(p.revenue), sortValue: (p) => p.revenue },
  { key: 'cost', header: 'Себестоимость', numeric: true, render: (p) => money(p.cost), sortValue: (p) => p.cost },
  {
    key: 'profit',
    header: 'Прибыль',
    numeric: true,
    render: (p) => <span className={p.profit < 0 ? 'text-danger' : undefined}>{money(p.profit)}</span>,
    sortValue: (p) => p.profit,
  },
  {
    key: 'margin',
    header: 'Маржа',
    numeric: true,
    render: (p) => <span className={p.margin < 0 ? 'text-danger' : undefined}>{percent(p.margin)}</span>,
    sortValue: (p) => p.margin,
  },
  {
    key: 'markup',
    header: 'Наценка',
    numeric: true,
    render: (p) => <span className={p.markup < 0 ? 'text-danger' : undefined}>{percent(p.markup)}</span>,
    sortValue: (p) => p.markup,
  },
  {
    key: 'returns',
    header: 'Возвраты',
    numeric: true,
    render: (p) => (p.returnQuantity ? `${num(p.returnQuantity, 2)} / ${money(p.returnSum)}` : '—'),
    sortValue: (p) => p.returnSum,
  },
];

export function ProductsPage({ period }: { period: Period }) {
  const [tab, setTab] = useState<Tab>('revenue');
  const { data, loading, error } = useApi<Products>('/stats/products', { ...period, limit: 300 });

  const rowsFor = (t: Tab): ProductRow[] => {
    if (!data) return [];
    if (t === 'revenue') return data.topByRevenue;
    if (t === 'profit') return data.topByProfit;
    if (t === 'loss') return data.lossMakers;
    return data.highReturns;
  };

  const rows = rowsFor(tab);
  const active = tabs.find((t) => t.id === tab)!;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Выручка за период" value={money(data?.totals.revenue)} loading={loading} />
        <Stat label="Прибыль за период" value={money(data?.totals.profit)} loading={loading} />
        <Stat label="SKU с продажами" value={num(data?.totals.skus)} loading={loading} />
        <Stat
          label="80% выручки дают"
          value={data ? `${num(data.totals.paretoSkus)} SKU` : '—'}
          loading={loading}
        />
      </div>

      <Panel
        title={`Товары — ${active.label.toLowerCase()}`}
        description={active.description}
        loading={loading}
        error={error}
        empty={!rows.length}
        emptyText={
          tab === 'loss'
            ? 'Убыточных товаров за период нет'
            : tab === 'returns'
              ? 'Возвратов за период нет'
              : 'Нет продаж за выбранный период'
        }
        action={
          <div className="flex flex-wrap gap-2">
            {tabs.map((t) => (
              <Button
                key={t.id}
                size="sm"
                variant={t.id === tab ? 'primary' : 'secondary'}
                onPress={() => setTab(t.id)}
              >
                {t.label}
              </Button>
            ))}
          </div>
        }
      >
        <DataTable
          rows={rows}
          columns={columns}
          ariaLabel={`Товары — ${active.label}`}
          rowKey={(p, i) => p.href ?? `${p.name}-${i}`}
          initialRows={20}
        />
      </Panel>
    </div>
  );
}

function Stat({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  return (
    <div className="rounded-xl border border-default bg-surface px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-foreground-secondary">{label}</div>
      <div className="tnum mt-1 truncate text-lg font-semibold">{loading ? '…' : value}</div>
    </div>
  );
}
