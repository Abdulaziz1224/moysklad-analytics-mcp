import { useState } from 'react';
import { Button } from '@heroui/react';
import { Panel } from '../components/Panel';
import { DataTable, type Column } from '../components/DataTable';
import { KpiCard } from '../components/KpiCard';
import { RankBar } from '../components/charts';
import { useApi } from '../lib/api';
import { days, money, moneyShort, num } from '../lib/format';
import type { Period, Stock, StockItem } from '../lib/types';

type Tab = 'restock' | 'outofstock' | 'dead' | 'over';

const tabs: Array<{ id: Tab; label: string; description: string; empty: string }> = [
  {
    id: 'restock',
    label: 'Скоро закончится',
    description: 'Запаса меньше чем на 30 дней при текущей скорости продаж',
    empty: 'Ничего не заканчивается в ближайшие 30 дней',
  },
  {
    id: 'outofstock',
    label: 'Нет в наличии',
    description: 'Продавались в периоде, но остаток нулевой — упущенные продажи',
    empty: 'Все продающиеся товары в наличии',
  },
  {
    id: 'dead',
    label: 'Мёртвый запас',
    description: 'Лежат на складе, но ни одной продажи за период',
    empty: 'Мёртвого запаса нет',
  },
  {
    id: 'over',
    label: 'Затоварено',
    description: 'Запаса больше чем на 180 дней — замороженные деньги',
    empty: 'Затоваривания нет',
  },
];

const columns: Array<Column<StockItem>> = [
  {
    key: 'name',
    header: 'Товар',
    render: (s) => (
      <div className="min-w-0">
        <div className="truncate font-medium">{s.name}</div>
        <div className="truncate text-xs text-foreground-secondary">
          {[s.article, s.folder].filter(Boolean).join(' · ') || '—'}
        </div>
      </div>
    ),
    sortValue: (s) => s.name,
    width: '30%',
  },
  { key: 'stock', header: 'Остаток', numeric: true, render: (s) => num(s.stock, 2), sortValue: (s) => s.stock },
  { key: 'reserve', header: 'Резерв', numeric: true, render: (s) => num(s.reserve, 2), sortValue: (s) => s.reserve },
  {
    key: 'available',
    header: 'Доступно',
    numeric: true,
    render: (s) => (
      <span className={s.available <= 0 ? 'text-danger' : undefined}>{num(s.available, 2)}</span>
    ),
    sortValue: (s) => s.available,
  },
  {
    key: 'inTransit',
    header: 'В пути',
    numeric: true,
    render: (s) => num(s.inTransit, 2),
    sortValue: (s) => s.inTransit,
  },
  {
    key: 'sold',
    header: 'Продано',
    numeric: true,
    render: (s) => num(s.soldInPeriod, 2),
    sortValue: (s) => s.soldInPeriod,
  },
  {
    key: 'perDay',
    header: 'В день',
    numeric: true,
    render: (s) => num(s.perDay, 2),
    sortValue: (s) => s.perDay,
  },
  {
    key: 'cover',
    header: 'Хватит на',
    numeric: true,
    render: (s) => (
      <span className={s.daysOfCover < 14 ? 'text-warning' : undefined}>{days(s.daysOfCover)}</span>
    ),
    sortValue: (s) => (Number.isFinite(s.daysOfCover) ? s.daysOfCover : Number.MAX_SAFE_INTEGER),
  },
  {
    key: 'value',
    header: 'Стоимость',
    numeric: true,
    render: (s) => money(s.stockValue),
    sortValue: (s) => s.stockValue,
  },
];

export function StockPage({ period }: { period: Period }) {
  const [tab, setTab] = useState<Tab>('restock');
  const { data, loading, error } = useApi<Stock>('/stats/stock', { ...period, limit: 300 });

  const rowsFor = (t: Tab): StockItem[] => {
    if (!data) return [];
    if (t === 'restock') return data.restockSoon;
    if (t === 'outofstock') return data.outOfStockButSelling;
    if (t === 'dead') return data.deadStock;
    return data.overstocked;
  };

  const rows = rowsFor(tab);
  const active = tabs.find((t) => t.id === tab)!;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard label="Стоимость запаса" value={moneyShort(data?.totals.stockValue)} loading={loading} />
        <KpiCard label="Всего SKU" value={num(data?.totals.skus)} loading={loading} />
        <KpiCard label="Единиц на складе" value={num(data?.totals.unitsInStock)} loading={loading} />
        <KpiCard label="Нет в наличии" value={num(data?.totals.outOfStock)} loading={loading} />
        <KpiCard label="Мёртвый запас" value={moneyShort(data?.totals.deadStockValue)} loading={loading} />
      </div>

      <Panel
        title={active.label}
        description={active.description}
        loading={loading}
        error={error}
        empty={!rows.length}
        emptyText={active.empty}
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
          ariaLabel={active.label}
          rowKey={(s, i) => s.href ?? `${s.name}-${i}`}
          initialRows={20}
        />
      </Panel>

      <Panel
        title="Остатки по складам"
        description="Единиц товара и активных SKU на каждом складе"
        loading={loading}
        error={error}
        empty={!data?.byStore.length}
        emptyText={
          data && !data.available.byStore
            ? 'Нет прав на просмотр остатков по складам у пользователя токена'
            : 'Остатки по складам пусты'
        }
      >
        <RankBar
          money={false}
          colorByIndex
          height={Math.max(180, (data?.byStore.length ?? 0) * 42)}
          data={(data?.byStore ?? []).map((s) => ({ name: s.name, value: s.units }))}
        />
      </Panel>
    </div>
  );
}
