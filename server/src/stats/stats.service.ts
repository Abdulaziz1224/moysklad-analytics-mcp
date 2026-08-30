import { Injectable } from '@nestjs/common';
import { MoySkladError, MoySkladService } from '../moysklad/moysklad.service';
import { TtlCache } from './cache';
import type {
  Collection,
  CounterpartyRow,
  PlotSeries,
  ProfitGroupRow,
  ProfitRow,
  StockByStoreRow,
  StockRow,
} from '../moysklad/moysklad.types';

export interface Period {
  from: string;
  to: string;
}

export type Interval = 'hour' | 'day' | 'month';

/** MoySklad returns money in minor units (tiyin/kopeck). */
const money = (v: number | undefined): number => (v ?? 0) / 100;

const pct = (part: number, whole: number): number => (whole === 0 ? 0 : (part / whole) * 100);

/**
 * Join key for an assortment across reports.
 *
 * /report/stock/all returns hrefs with a query suffix (".../product/<id>?expand=supplier")
 * while /report/profit/byproduct returns the bare href. Comparing them raw makes
 * every product look unsold — which silently turned the entire catalogue into
 * "dead stock". Strip the query before matching.
 */
const hrefKey = (href: string | undefined): string => (href ? href.split('?')[0] : '');

@Injectable()
export class StatsService {
  private readonly cache = new TtlCache(5 * 60_000);

  constructor(private readonly ms: MoySkladService) {}

  /**
   * Some reports depend on rights the token's user may not have (cost price,
   * sales channels, money). Only a 403 means "this account cannot show it" —
   * a bad token, a network fault or a 5xx must propagate, otherwise a broken
   * connection renders as an innocuous "no data for this period".
   */
  private async optional<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof MoySkladError && err.status === 403) return null;
      throw err;
    }
  }

  private periodParams({ from, to }: Period) {
    return {
      momentFrom: MoySkladService.moment(from),
      momentTo: MoySkladService.moment(to, true),
    };
  }

  /** Previous window of equal length, for period-over-period comparison. */
  private previousPeriod({ from, to }: Period): Period {
    const f = new Date(`${from}T00:00:00Z`).getTime();
    const t = new Date(`${to}T00:00:00Z`).getTime();
    const span = Math.max(t - f, 864e5);
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    return { from: iso(f - span - 864e5), to: iso(f - 864e5) };
  }

  // ── Reference data ───────────────────────────────────────────────

  async meta() {
    return this.cache.wrap(
      'meta',
      async () => {
        const [stores, currencies, orgs] = await Promise.all([
          this.ms.fetchAll<{ name: string; archived?: boolean; meta: { href: string } }>('/entity/store'),
          this.ms.fetchAll<{ name: string; isoCode?: string; default?: boolean }>('/entity/currency'),
          this.ms.fetchAll<{ name: string }>('/entity/organization'),
        ]);
        const defaultCurrency = currencies.find((c) => c.default) ?? currencies[0];
        return {
          stores: stores.filter((s) => !s.archived).map((s) => ({ name: s.name, href: s.meta.href })),
          organizations: orgs.map((o) => o.name),
          currency: defaultCurrency?.isoCode ?? 'UZS',
        };
      },
      30 * 60_000,
    );
  }

  // ── Overview KPIs ────────────────────────────────────────────────

  async overview(period: Period) {
    return this.cache.wrap(`overview:${period.from}:${period.to}`, async () => {
      const prev = this.previousPeriod(period);
      const [current, previous] = await Promise.all([
        this.periodTotals(period),
        this.periodTotals(prev),
      ]);

      const delta = (a: number, b: number) => (b === 0 ? null : ((a - b) / Math.abs(b)) * 100);

      return {
        period,
        comparedTo: prev,
        revenue: { value: current.revenue, deltaPct: delta(current.revenue, previous.revenue) },
        profit: { value: current.profit, deltaPct: delta(current.profit, previous.profit) },
        margin: { value: current.margin, deltaPct: delta(current.margin, previous.margin) },
        cost: { value: current.cost, deltaPct: delta(current.cost, previous.cost) },
        returns: { value: current.returns, deltaPct: delta(current.returns, previous.returns) },
        unitsSold: { value: current.unitsSold, deltaPct: delta(current.unitsSold, previous.unitsSold) },
        skusSold: { value: current.skusSold, deltaPct: delta(current.skusSold, previous.skusSold) },
        averageCheck: { value: current.averageCheck, deltaPct: delta(current.averageCheck, previous.averageCheck) },
        ordersCount: { value: current.ordersCount, deltaPct: delta(current.ordersCount, previous.ordersCount) },
        salesCount: { value: current.salesCount, deltaPct: delta(current.salesCount, previous.salesCount) },
      };
    });
  }

  private async periodTotals(period: Period) {
    const params = this.periodParams(period);

    const [profitRows, ordersSeries, salesCount] = await Promise.all([
      this.ms.fetchAll<ProfitRow>('/report/profit/byproduct', params, { limit: 1000 }),
      this.optional(() =>
        this.ms.request<PlotSeries>('/report/orders/plotseries', { ...params, interval: 'day' }),
      ),
      // Number of shipments in the window. The average cheque must divide
      // shipment revenue by shipment count — dividing it by the customer-order
      // count mixes two different bases and disagrees with the Customers page.
      this.optional(() =>
        this.ms.count('/entity/demand', {
          filter: [`moment>=${params.momentFrom}`, `moment<=${params.momentTo}`],
        }),
      ),
    ]);

    let revenue = 0;
    let cost = 0;
    let profit = 0;
    let returns = 0;
    let unitsSold = 0;
    let skusSold = 0;

    for (const r of profitRows) {
      revenue += money(r.sellSum);
      cost += money(r.sellCostSum);
      profit += money(r.profit);
      returns += money(r.returnSum);
      unitsSold += r.sellQuantity ?? 0;
      if ((r.sellQuantity ?? 0) > 0) skusSold++;
    }

    const ordersCount = (ordersSeries?.series ?? []).reduce((a, p) => a + (p.quantity ?? 0), 0);

    const sales = salesCount ?? 0;

    return {
      revenue,
      cost,
      profit,
      returns,
      unitsSold,
      skusSold,
      ordersCount,
      salesCount: sales,
      margin: pct(profit, revenue),
      averageCheck: sales === 0 ? 0 : revenue / sales,
    };
  }

  // ── Products: sales & profit ─────────────────────────────────────

  /** Full result set, cached once per period. Callers slice; the cache never duplicates per limit. */
  private productsFull(period: Period) {
    return this.cache.wrap(`products:${period.from}:${period.to}`, async () => {
      const params = this.periodParams(period);
      const rows = await this.ms.fetchAll<ProfitRow>('/report/profit/byproduct', params, { limit: 1000 });

      const mapped = rows.map((r) => ({
        name: r.assortment?.name ?? '—',
        article: r.assortment?.article ?? r.assortment?.code ?? null,
        href: r.assortment?.meta?.href ?? null,
        quantity: r.sellQuantity ?? 0,
        revenue: money(r.sellSum),
        cost: money(r.sellCostSum),
        profit: money(r.profit),
        // salesMargin is profit/revenue, margin is profit/cost; both arrive as
        // fractions, so scale to percent and keep them distinct.
        margin: (r.salesMargin ?? 0) * 100,
        markup: (r.margin ?? 0) * 100,
        returnQuantity: r.returnQuantity ?? 0,
        returnSum: money(r.returnSum),
        avgPrice: (r.sellQuantity ?? 0) === 0 ? 0 : money(r.sellSum) / r.sellQuantity,
      }));

      const sold = mapped.filter((p) => p.quantity !== 0 || p.revenue !== 0);
      const byRevenue = [...sold].sort((a, b) => b.revenue - a.revenue);
      const byProfit = [...sold].sort((a, b) => b.profit - a.profit);
      const totalRevenue = sold.reduce((a, p) => a + p.revenue, 0);

      // Pareto: how few SKUs make 80% of revenue
      let cum = 0;
      let paretoCount = 0;
      for (const p of byRevenue) {
        if (cum >= totalRevenue * 0.8) break;
        cum += p.revenue;
        paretoCount++;
      }

      return {
        period,
        totals: {
          revenue: totalRevenue,
          profit: sold.reduce((a, p) => a + p.profit, 0),
          skus: sold.length,
          paretoSkus: paretoCount,
          paretoShare: pct(paretoCount, sold.length),
        },
        topByRevenue: byRevenue,
        topByProfit: byProfit,
        lossMakers: byProfit.filter((p) => p.profit < 0),
        highReturns: [...sold]
          .filter((p) => p.returnQuantity > 0)
          .sort((a, b) => b.returnSum - a.returnSum),
      };
    });
  }

  async products(period: Period, limit = 100) {
    const full = await this.productsFull(period);
    return {
      ...full,
      topByRevenue: full.topByRevenue.slice(0, limit),
      topByProfit: full.topByProfit.slice(0, limit),
      lossMakers: full.lossMakers.slice(0, limit),
      highReturns: full.highReturns.slice(0, limit),
    };
  }

  // ── Stock & restocking ───────────────────────────────────────────

  /** Full result set, cached once per period. Callers slice. */
  private stockFull(period: Period) {
    return this.cache.wrap(`stock:${period.from}:${period.to}`, async () => {
      const params = this.periodParams(period);

      const [stockRows, byStore, profitRows] = await Promise.all([
        this.ms.fetchAll<StockRow>('/report/stock/all', { stockType: 'quantity' }, { limit: 1000 }),
        this.optional(() =>
          this.ms.fetchAll<StockByStoreRow>('/report/stock/bystore', {}, { limit: 1000 }),
        ),
        this.ms.fetchAll<ProfitRow>('/report/profit/byproduct', params, { limit: 1000 }),
      ]);

      const days = Math.max(
        1,
        Math.round(
          (new Date(`${period.to}T00:00:00Z`).getTime() - new Date(`${period.from}T00:00:00Z`).getTime()) / 864e5,
        ) + 1,
      );

      // Sales velocity per product, keyed by assortment href.
      const velocity = new Map<string, { qty: number; revenue: number }>();
      for (const r of profitRows) {
        const href = hrefKey(r.assortment?.meta?.href);
        if (!href) continue;
        velocity.set(href, {
          qty: (velocity.get(href)?.qty ?? 0) + (r.sellQuantity ?? 0),
          revenue: (velocity.get(href)?.revenue ?? 0) + money(r.sellSum),
        });
      }

      const items = stockRows.map((s) => {
        const sold = velocity.get(hrefKey(s.meta?.href))?.qty ?? 0;
        const perDay = sold / days;
        const stock = s.stock ?? 0;
        return {
          name: s.name,
          article: s.article ?? s.code ?? null,
          href: s.meta?.href ?? null,
          folder: s.folder?.pathName ?? s.folder?.name ?? null,
          stock,
          reserve: s.reserve ?? 0,
          inTransit: s.inTransit ?? 0,
          available: stock - (s.reserve ?? 0),
          price: money(s.price),
          salePrice: money(s.salePrice),
          stockValue: stock * money(s.price),
          soldInPeriod: sold,
          perDay,
          daysOfCover: perDay > 0 ? stock / perDay : stock > 0 ? Infinity : 0,
        };
      });

      const selling = items.filter((i) => i.perDay > 0);

      return {
        period,
        totals: {
          skus: items.length,
          stockValue: items.reduce((a, i) => a + i.stockValue, 0),
          unitsInStock: items.reduce((a, i) => a + i.stock, 0),
          outOfStock: items.filter((i) => i.stock <= 0).length,
          deadStockValue: items
            .filter((i) => i.soldInPeriod === 0 && i.stock > 0)
            .reduce((a, i) => a + i.stockValue, 0),
        },
        // Still has stock but will run out soon. Items already at or below zero
        // (MoySklad allows negative stock when oversold) are not "running low" —
        // they are out, and belong in the list below.
        restockSoon: [...selling]
          .filter((i) => i.stock > 0 && i.daysOfCover < 30)
          .sort((a, b) => a.daysOfCover - b.daysOfCover),
        outOfStockButSelling: [...selling]
          .filter((i) => i.stock <= 0)
          .sort((a, b) => b.soldInPeriod - a.soldInPeriod),
        // Held stock with no movement in the window
        deadStock: items
          .filter((i) => i.soldInPeriod === 0 && i.stock > 0)
          .sort((a, b) => b.stockValue - a.stockValue),
        overstocked: [...selling]
          .filter((i) => Number.isFinite(i.daysOfCover) && i.daysOfCover > 180)
          .sort((a, b) => b.stockValue - a.stockValue),
        // Every item, for lookups by name/article
        allItems: items,
        byStore: this.summariseStores(byStore ?? []),
        available: { byStore: byStore !== null },
      };
    });
  }

  async stock(period: Period, limit = 200) {
    const full = await this.stockFull(period);
    const { allItems, ...rest } = full;
    void allItems;
    return {
      ...rest,
      restockSoon: full.restockSoon.slice(0, limit),
      outOfStockButSelling: full.outOfStockButSelling.slice(0, limit),
      deadStock: full.deadStock.slice(0, limit),
      overstocked: full.overstocked.slice(0, limit),
    };
  }

  /**
   * Find products by name or article and join stock with period sales.
   * This is what answers "how are we doing on <product>" — the dashboard
   * panels are all ranked lists and cannot address a single item.
   */
  async search(period: Period, query: string, limit = 20) {
    const needle = query.trim().toLowerCase();
    if (!needle) return { period, query, totalMatches: 0, matches: [], suggestions: [] };

    // Token match, not whole-phrase: the catalogue mixes Russian and English, so
    // a caller searching "беговая дорожка" or "rubber dumbbell" should still hit
    // rows whose name contains only one of those words.
    const tokens = needle.split(/\s+/).filter((t) => t.length >= 2);

    const [products, stock] = await Promise.all([
      this.productsFull(period),
      this.stockFull(period),
    ]);

    const salesByKey = new Map<string, (typeof products.topByRevenue)[number]>();
    for (const p of products.topByRevenue) salesByKey.set(hrefKey(p.href ?? undefined), p);

    const hit = (name: string, article: string | null) => {
      const hay = `${name} ${article ?? ''}`.toLowerCase();
      return hay.includes(needle) || tokens.some((t) => hay.includes(t));
    };

    const matches = stock.allItems
      .filter((i) => hit(i.name, i.article))
      .map((i) => {
        const sales = salesByKey.get(hrefKey(i.href ?? undefined));
        return {
          name: i.name,
          article: i.article,
          folder: i.folder,
          stock: i.stock,
          reserve: i.reserve,
          available: i.available,
          inTransit: i.inTransit,
          costPrice: i.price,
          salePrice: i.salePrice,
          stockValue: i.stockValue,
          soldInPeriod: i.soldInPeriod,
          perDay: i.perDay,
          daysOfCover: Number.isFinite(i.daysOfCover) ? i.daysOfCover : null,
          revenue: sales?.revenue ?? 0,
          profit: sales?.profit ?? 0,
          margin: sales?.margin ?? 0,
          markup: sales?.markup ?? 0,
          returnQuantity: sales?.returnQuantity ?? 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    // Products that sold in the window but hold no stock row won't appear above.
    const seen = new Set(matches.map((m) => `${m.name}|${m.article ?? ''}`));
    for (const p of products.topByRevenue) {
      if (!hit(p.name, p.article) || seen.has(`${p.name}|${p.article ?? ''}`)) continue;
      matches.push({
        name: p.name,
        article: p.article,
        folder: null,
        stock: 0,
        reserve: 0,
        available: 0,
        inTransit: 0,
        costPrice: 0,
        salePrice: 0,
        stockValue: 0,
        soldInPeriod: p.quantity,
        perDay: 0,
        daysOfCover: null,
        revenue: p.revenue,
        profit: p.profit,
        margin: p.margin,
        markup: p.markup,
        returnQuantity: p.returnQuantity,
      });
    }

    // A miss is usually a language mismatch (catalogue is largely Russian).
    // Hand back the category names so the caller can retry with a real term
    // instead of guessing again.
    const suggestions = matches.length
      ? []
      : [...new Set(stock.allItems.map((i) => i.folder).filter((f): f is string => Boolean(f)))].slice(0, 25);

    return {
      period,
      query,
      totalMatches: matches.length,
      matches: matches.slice(0, limit),
      suggestions,
      ...(matches.length
        ? {}
        : {
            hint:
              'No product matched. Product names in this catalogue are mostly Russian. ' +
              'Retry with a Russian term or a shorter fragment, or pick from "suggestions" (category names).',
          }),
    };
  }

  private summariseStores(rows: StockByStoreRow[]) {
    const stores = new Map<string, { name: string; units: number; skus: number }>();
    for (const row of rows) {
      for (const s of row.stockByStore ?? []) {
        const cur = stores.get(s.name) ?? { name: s.name, units: 0, skus: 0 };
        cur.units += s.stock ?? 0;
        if ((s.stock ?? 0) > 0) cur.skus++;
        stores.set(s.name, cur);
      }
    }
    return [...stores.values()].sort((a, b) => b.units - a.units);
  }

  // ── Customers & channels ─────────────────────────────────────────

  async customers(period: Period, limit = 100) {
    return this.cache.wrap(`customers:${period.from}:${period.to}:${limit}`, async () => {
      const params = this.periodParams(period);

      const [report, byCounterparty, byChannel, byEmployee] = await Promise.all([
        this.optional(() => this.ms.fetchAll<CounterpartyRow>('/report/counterparty', params, { limit: 1000 })),
        this.optional(() =>
          this.ms.fetchAll<ProfitGroupRow>('/report/profit/bycounterparty', params, { limit: 1000 }),
        ),
        this.optional(() =>
          this.ms.fetchAll<ProfitGroupRow>('/report/profit/bysaleschannel', params, { limit: 1000 }),
        ),
        this.optional(() =>
          this.ms.fetchAll<ProfitGroupRow>('/report/profit/byemployee', params, { limit: 1000 }),
        ),
      ]);

      const customers = (report ?? []).map((c) => ({
        name: c.counterparty?.name ?? c.name ?? '—',
        href: c.counterparty?.meta?.href ?? c.meta?.href ?? null,
        firstSale: c.firstDemandDate ?? null,
        lastSale: c.lastDemandDate ?? null,
        orders: c.demandsCount ?? 0,
        revenue: money(c.demandsSum),
        averageCheck: money(c.averageReceipt),
        profit: money(c.profit),
        discounts: money(c.discountsSum),
        returns: money(c.returnsSum),
      }));

      const withSales = customers.filter((c) => c.orders > 0);
      const totalRevenue = withSales.reduce((a, c) => a + c.revenue, 0);
      const repeat = withSales.filter((c) => c.orders > 1);

      const group = (rows: ProfitGroupRow[], key: 'counterparty' | 'salesChannel' | 'employee') =>
        rows
          .map((r) => ({
            name: r[key]?.name ?? '—',
            revenue: money(r.sellSum),
            profit: money(r.profit),
            margin: (r.salesMargin ?? 0) * 100,
            markup: (r.margin ?? 0) * 100,
            // These reports count documents, not units.
            salesCount: r.salesCount ?? 0,
            avgCheck: money(r.salesAvgCheck),
          }))
          .filter((r) => r.revenue !== 0 || r.profit !== 0)
          .sort((a, b) => b.revenue - a.revenue);

      return {
        period,
        totals: {
          customers: withSales.length,
          repeatCustomers: repeat.length,
          repeatRate: pct(repeat.length, withSales.length),
          revenue: totalRevenue,
          averageCheck:
            withSales.reduce((a, c) => a + c.orders, 0) === 0
              ? 0
              : totalRevenue / withSales.reduce((a, c) => a + c.orders, 0),
          // Revenue concentration: share held by the top 10 customers
          top10Share: pct(
            [...withSales].sort((a, b) => b.revenue - a.revenue).slice(0, 10).reduce((a, c) => a + c.revenue, 0),
            totalRevenue,
          ),
        },
        topCustomers: [...withSales].sort((a, b) => b.revenue - a.revenue).slice(0, limit),
        byProfit: [...withSales].sort((a, b) => b.profit - a.profit).slice(0, limit),
        channels: group(byChannel ?? [], 'salesChannel'),
        employees: group(byEmployee ?? [], 'employee'),
        counterpartyProfit: group(byCounterparty ?? [], 'counterparty').slice(0, limit),
        // null means the token's user lacks rights, which the UI reports
        // differently from a report that is simply empty.
        available: {
          counterparty: report !== null,
          channels: byChannel !== null,
          employees: byEmployee !== null,
          counterpartyProfit: byCounterparty !== null,
        },
      };
    });
  }

  // ── Trends ───────────────────────────────────────────────────────

  async trends(period: Period, interval: Interval = 'day') {
    return this.cache.wrap(`trends:${period.from}:${period.to}:${interval}`, async () => {
      const params = { ...this.periodParams(period), interval };

      const [sales, orders, cash] = await Promise.all([
        this.optional(() => this.ms.request<PlotSeries>('/report/sales/plotseries', params)),
        this.optional(() => this.ms.request<PlotSeries>('/report/orders/plotseries', params)),
        this.optional(() => this.ms.request<PlotSeries>('/report/money/plotseries', params)),
      ]);

      const byDate = new Map<string, Record<string, number | string>>();
      const put = (date: string, key: string, value: number) => {
        const row = byDate.get(date) ?? { date };
        row[key] = value;
        byDate.set(date, row);
      };

      for (const p of sales?.series ?? []) {
        put(p.date, 'salesSum', money(p.sum));
        put(p.date, 'salesQuantity', p.quantity ?? 0);
      }
      for (const p of orders?.series ?? []) {
        put(p.date, 'ordersSum', money(p.sum));
        put(p.date, 'ordersCount', p.quantity ?? 0);
      }
      // The money series speaks credit/debit, not income/outcome.
      for (const p of cash?.series ?? []) {
        put(p.date, 'cashIn', money(p.credit));
        put(p.date, 'cashOut', money(p.debit));
        put(p.date, 'cashBalance', money(p.balance));
      }

      const series = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));

      return {
        period,
        interval,
        series,
        totals: {
          sales: money(sales?.series?.reduce((a, p) => a + (p.sum ?? 0), 0) ?? 0),
          orders: orders?.series?.reduce((a, p) => a + (p.quantity ?? 0), 0) ?? 0,
          ordersSum: money(orders?.series?.reduce((a, p) => a + (p.sum ?? 0), 0) ?? 0),
          cashIn: money(cash?.series?.reduce((a, p) => a + (p.credit ?? 0), 0) ?? 0),
          cashOut: money(cash?.series?.reduce((a, p) => a + (p.debit ?? 0), 0) ?? 0),
        },
        available: {
          sales: Boolean(sales),
          orders: Boolean(orders),
          money: Boolean(cash),
        },
      };
    });
  }

  clearCache(): { cleared: boolean } {
    this.cache.clear();
    return { cleared: true };
  }
}
