import { Panel } from '../components/Panel';
import { DataTable, type Column } from '../components/DataTable';
import { KpiCard } from '../components/KpiCard';
import { RankBar } from '../components/charts';
import { useApi } from '../lib/api';
import { date, money, moneyShort, num, percent } from '../lib/format';
import type { CustomerRow, Customers, GroupRow, Period } from '../lib/types';

const customerColumns: Array<Column<CustomerRow>> = [
  {
    key: 'name',
    header: 'Контрагент',
    render: (c) => <span className="truncate font-medium">{c.name}</span>,
    sortValue: (c) => c.name,
    width: '26%',
  },
  { key: 'orders', header: 'Продаж', numeric: true, render: (c) => num(c.orders), sortValue: (c) => c.orders },
  { key: 'revenue', header: 'Выручка', numeric: true, render: (c) => money(c.revenue), sortValue: (c) => c.revenue },
  {
    key: 'avg',
    header: 'Средний чек',
    numeric: true,
    render: (c) => money(c.averageCheck),
    sortValue: (c) => c.averageCheck,
  },
  {
    key: 'profit',
    header: 'Прибыль',
    numeric: true,
    render: (c) => <span className={c.profit < 0 ? 'text-danger' : undefined}>{money(c.profit)}</span>,
    sortValue: (c) => c.profit,
  },
  {
    key: 'discounts',
    header: 'Скидки',
    numeric: true,
    render: (c) => money(c.discounts),
    sortValue: (c) => c.discounts,
  },
  { key: 'first', header: 'Первая', numeric: true, render: (c) => date(c.firstSale), sortValue: (c) => c.firstSale ?? '' },
  { key: 'last', header: 'Последняя', numeric: true, render: (c) => date(c.lastSale), sortValue: (c) => c.lastSale ?? '' },
];

const groupColumns: Array<Column<GroupRow>> = [
  {
    key: 'name',
    header: 'Название',
    render: (g) => <span className="truncate font-medium">{g.name}</span>,
    sortValue: (g) => g.name,
    width: '40%',
  },
  { key: 'salesCount', header: 'Продаж', numeric: true, render: (g) => num(g.salesCount), sortValue: (g) => g.salesCount },
  { key: 'avgCheck', header: 'Ср. чек', numeric: true, render: (g) => money(g.avgCheck), sortValue: (g) => g.avgCheck },
  { key: 'revenue', header: 'Выручка', numeric: true, render: (g) => money(g.revenue), sortValue: (g) => g.revenue },
  { key: 'profit', header: 'Прибыль', numeric: true, render: (g) => money(g.profit), sortValue: (g) => g.profit },
  { key: 'margin', header: 'Маржа', numeric: true, render: (g) => percent(g.margin), sortValue: (g) => g.margin },
  { key: 'markup', header: 'Наценка', numeric: true, render: (g) => percent(g.markup), sortValue: (g) => g.markup },
];

export function CustomersPage({ period }: { period: Period }) {
  const { data, loading, error } = useApi<Customers>('/stats/customers', { ...period, limit: 300 });

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard label="Покупателей" value={num(data?.totals.customers)} loading={loading} />
        <KpiCard
          label="Повторные"
          value={num(data?.totals.repeatCustomers)}
          hint={data ? percent(data.totals.repeatRate) : undefined}
          loading={loading}
        />
        <KpiCard label="Выручка" value={moneyShort(data?.totals.revenue)} loading={loading} />
        <KpiCard label="Средний чек" value={moneyShort(data?.totals.averageCheck)} loading={loading} />
        <KpiCard
          label="Доля топ-10"
          value={percent(data?.totals.top10Share)}
          hint="от всей выручки"
          loading={loading}
        />
      </div>

      <Panel
        title="Топ покупателей"
        description="Отсортировано по выручке за период — нажмите на заголовок для другой сортировки"
        loading={loading}
        error={error}
        empty={!data?.topCustomers.length}
      >
        <DataTable
          rows={data?.topCustomers ?? []}
          columns={customerColumns}
          ariaLabel="Топ покупателей"
          rowKey={(c, i) => c.href ?? `${c.name}-${i}`}
          initialRows={20}
        />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title="Каналы продаж"
          description="Выручка по каналам"
          loading={loading}
          error={error}
          empty={!data?.channels.length}
          emptyText={
            data && !data.available.channels
              ? 'Нет прав на отчёт по каналам продаж'
              : 'Каналы продаж не заполнены в МоемСкладе'
          }
        >
          <RankBar
            colorByIndex
            height={Math.max(180, (data?.channels.length ?? 0) * 42)}
            data={(data?.channels ?? []).map((c) => ({ name: c.name, value: c.revenue }))}
          />
        </Panel>

        <Panel
          title="Сотрудники"
          description="Выручка по ответственным"
          loading={loading}
          error={error}
          empty={!data?.employees.length}
          emptyText={
            data && !data.available.employees
              ? 'Нет прав на отчёт по сотрудникам'
              : 'Нет данных по сотрудникам'
          }
        >
          <RankBar
            colorByIndex
            height={Math.max(180, (data?.employees.length ?? 0) * 42)}
            data={(data?.employees ?? []).map((c) => ({ name: c.name, value: c.revenue }))}
          />
        </Panel>
      </div>

      {data?.channels.length ? (
        <Panel title="Каналы продаж — детально">
          <DataTable
            rows={data.channels}
            columns={groupColumns}
            ariaLabel="Каналы продаж"
            rowKey={(g, i) => `${g.name}-${i}`}
            initialRows={15}
          />
        </Panel>
      ) : null}
    </div>
  );
}
