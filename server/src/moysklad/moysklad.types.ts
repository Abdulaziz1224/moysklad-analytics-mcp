export interface Meta {
  href?: string;
  type?: string;
  size?: number;
  limit?: number;
  offset?: number;
  nextHref?: string;
}

export interface Collection<T> {
  context?: unknown;
  meta: Meta;
  rows: T[];
}

export interface ApiErrorItem {
  error: string;
  code?: number;
  moreInfo?: string;
  parameter?: string;
}

/**
 * Row of /report/profit/byproduct and /byvariant.
 *
 * Both margin fields are FRACTIONS (0.6071 = 60.71%), and they mean different
 * things — verified against live data:
 *   margin      = profit / cost    (наценка, markup on cost)
 *   salesMargin = profit / revenue (рентабельность продаж)
 * Reporting `margin` as "маржа" would overstate it and mislabel it.
 */
export interface ProfitRow {
  assortment: { meta: Meta; name: string; code?: string; article?: string; image?: unknown };
  sellQuantity: number;
  sellPrice: number;
  sellCost: number;
  sellSum: number;
  sellCostSum: number;
  returnQuantity: number;
  returnPrice: number;
  returnCost: number;
  returnSum: number;
  returnCostSum: number;
  profit: number;
  margin: number;
  salesMargin: number;
}

/**
 * Row of /report/profit/bycounterparty | /byemployee | /bysaleschannel.
 * These group reports count documents (salesCount), not units — there is no
 * sellQuantity field on them.
 */
export interface ProfitGroupRow {
  counterparty?: { meta: Meta; name: string };
  employee?: { meta: Meta; name: string };
  salesChannel?: { meta: Meta; name: string };
  salesCount: number;
  salesAvgCheck: number;
  sellSum: number;
  sellCostSum: number;
  returnCount: number;
  returnAvgCheck: number;
  returnSum: number;
  returnCostSum: number;
  profit: number;
  margin: number;
  salesMargin: number;
}

/** Row of /report/stock/all (extended stock report). */
export interface StockRow {
  meta: Meta;
  name: string;
  code?: string;
  article?: string;
  price: number;
  salePrice: number;
  stock: number;
  reserve: number;
  inTransit: number;
  quantity: number;
  folder?: { meta: Meta; name: string; pathName?: string };
  image?: unknown;
  uom?: { meta: Meta; name: string };
  stockDays?: number;
}

/** Row of /report/stock/bystore. */
export interface StockByStoreRow {
  meta: Meta;
  name: string;
  code?: string;
  article?: string;
  stockByStore: Array<{
    meta: Meta;
    name: string;
    stock: number;
    reserve: number;
    inTransit: number;
  }>;
}

/** Row of /report/counterparty. */
export interface CounterpartyRow {
  meta: Meta;
  id?: string;
  name?: string;
  counterparty?: { meta: Meta; name: string };
  firstDemandDate?: string;
  lastDemandDate?: string;
  demandsCount: number;
  demandsSum: number;
  averageReceipt: number;
  returnsCount?: number;
  returnsSum?: number;
  discountsSum?: number;
  profit: number;
  lastEventDate?: string;
  lastEventText?: string;
}

/** Row of /report/turnover/all. */
export interface TurnoverRow {
  assortment: { meta: Meta; name: string; code?: string; article?: string };
  onPeriodStart: TurnoverBucket;
  income: TurnoverBucket;
  outcome: TurnoverBucket;
  onPeriodEnd: TurnoverBucket;
}

export interface TurnoverBucket {
  quantity: number;
  sum: number;
}

/**
 * Point of /report/{sales,orders,money}/plotseries.
 *
 * The shapes differ: sales and orders return {date, quantity, sum}, while money
 * returns {date, credit, debit, balance} — credit is cash in, debit is cash out.
 */
export interface PlotPoint {
  date: string;
  quantity?: number;
  sum?: number;
  credit?: number;
  debit?: number;
  balance?: number;
}

export interface PlotSeries {
  context?: unknown;
  meta?: Meta;
  series: PlotPoint[];
}
