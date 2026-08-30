import { KpiCard } from '../components/KpiCard';
import { Panel } from '../components/Panel';
import { RankBar, TimeChart } from '../components/charts';
import { useApi } from '../lib/api';
import { axisDate, date, money, moneyShort, num, percent } from '../lib/format';
import type { Overview as OverviewData, Period, ProductRow, Products, Trends } from '../lib/types';

/**
 * Several products legitimately share a name ("Беговая дорожка" appears for
 * multiple models); only the article distinguishes them, so chart labels carry it.
 */
const label = (p: ProductRow): string => (p.article ? `${p.name} · ${p.article}` : p.name);

export function Overview({ period }: { period: Period }) {
  const overview = useApi<OverviewData>('/stats/overview', period);
  const trends = useApi<Trends>('/stats/trends', { ...period, interval: 'day' });
  const products = useApi<Products>('/stats/products', { ...period, limit: 10 });

  const o = overview.data;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-5">
        <KpiCard
          label="Выручка"
          value={moneyShort(o?.revenue.value)}
          deltaPct={o?.revenue.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Прибыль"
          value={moneyShort(o?.profit.value)}
          deltaPct={o?.profit.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Маржа"
          value={percent(o?.margin.value)}
          deltaPct={o?.margin.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Себестоимость"
          value={moneyShort(o?.cost.value)}
          deltaPct={o?.cost.deltaPct}
          invertDelta
          loading={overview.loading}
        />
        <KpiCard
          label="Возвраты"
          value={moneyShort(o?.returns.value)}
          deltaPct={o?.returns.deltaPct}
          invertDelta
          loading={overview.loading}
        />
        <KpiCard
          label="Продаж (отгрузок)"
          value={num(o?.salesCount.value)}
          deltaPct={o?.salesCount.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Заказов"
          value={num(o?.ordersCount.value)}
          deltaPct={o?.ordersCount.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Средний чек"
          value={moneyShort(o?.averageCheck.value)}
          deltaPct={o?.averageCheck.deltaPct}
          hint="на отгрузку"
          loading={overview.loading}
        />
        <KpiCard
          label="Продано единиц"
          value={num(o?.unitsSold.value)}
          deltaPct={o?.unitsSold.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="SKU с продажами"
          value={num(o?.skusSold.value)}
          deltaPct={o?.skusSold.deltaPct}
          loading={overview.loading}
        />
        <KpiCard
          label="Сравнение с"
          value={o ? `${date(o.comparedTo.from)}` : '—'}
          hint={o ? `по ${date(o.comparedTo.to)}` : undefined}
          loading={overview.loading}
        />
      </div>

      <Panel
        title="Продажи по дням"
        description="Отгрузки и заказы за период"
        loading={trends.loading}
        error={trends.error}
        empty={!trends.data?.series.length}
      >
        <TimeChart
          data={trends.data?.series ?? []}
          xKey="date"
          xFormatter={(v) => axisDate(v, 'day')}
          series={[
            { key: 'salesSum', name: 'Продажи', money: true },
            { key: 'ordersSum', name: 'Заказы', money: true },
          ]}
        />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title="Топ-10 товаров по выручке"
          loading={products.loading}
          error={products.error}
          empty={!products.data?.topByRevenue.length}
        >
          <RankBar
            data={(products.data?.topByRevenue ?? []).slice(0, 10).map((p) => ({
              name: label(p),
              value: p.revenue,
            }))}
          />
        </Panel>

        <Panel
          title="Топ-10 товаров по прибыли"
          loading={products.loading}
          error={products.error}
          empty={!products.data?.topByProfit.length}
        >
          <RankBar
            signed
            data={(products.data?.topByProfit ?? []).slice(0, 10).map((p) => ({
              name: label(p),
              value: p.profit,
            }))}
          />
        </Panel>
      </div>

      {products.data ? (
        <Panel title="Концентрация ассортимента" description="Правило Парето по выручке">
          <p className="text-sm leading-relaxed text-foreground-secondary">
            <span className="font-semibold text-foreground">
              {num(products.data.totals.paretoSkus)}
            </span>{' '}
            из {num(products.data.totals.skus)} товаров (
            {percent(products.data.totals.paretoShare)}) дают 80% выручки —{' '}
            {money(products.data.totals.revenue)} за период.
          </p>
        </Panel>
      ) : null}
    </div>
  );
}
