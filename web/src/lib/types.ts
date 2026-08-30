/**
 * Declared as type aliases rather than interfaces: TypeScript only infers an
 * implicit index signature for aliases, and these get passed to helpers typed
 * as Record<string, …> (query params, Recharts data rows).
 */
export type Period = {
  from: string;
  to: string;
};

export interface Delta {
  value: number;
  deltaPct: number | null;
}

export interface Meta {
  stores: Array<{ name: string; href: string }>;
  organizations: string[];
  currency: string;
}

export interface Overview {
  period: Period;
  comparedTo: Period;
  revenue: Delta;
  profit: Delta;
  margin: Delta;
  cost: Delta;
  returns: Delta;
  unitsSold: Delta;
  skusSold: Delta;
  averageCheck: Delta;
  /** Customer orders placed in the window. */
  ordersCount: Delta;
  /** Shipments (demands) in the window — the base for the average cheque. */
  salesCount: Delta;
}

export interface ProductRow {
  name: string;
  article: string | null;
  href: string | null;
  quantity: number;
  revenue: number;
  cost: number;
  profit: number;
  /** profit / revenue, in percent (MoySklad salesMargin, scaled) */
  margin: number;
  /** profit / cost, in percent (MoySklad margin, scaled) */
  markup: number;
  returnQuantity: number;
  returnSum: number;
  avgPrice: number;
}

export interface Products {
  period: Period;
  totals: {
    revenue: number;
    profit: number;
    skus: number;
    paretoSkus: number;
    paretoShare: number;
  };
  topByRevenue: ProductRow[];
  topByProfit: ProductRow[];
  lossMakers: ProductRow[];
  highReturns: ProductRow[];
}

export interface StockItem {
  name: string;
  article: string | null;
  href: string | null;
  folder: string | null;
  stock: number;
  reserve: number;
  inTransit: number;
  available: number;
  price: number;
  salePrice: number;
  stockValue: number;
  soldInPeriod: number;
  perDay: number;
  daysOfCover: number;
}

export interface Stock {
  period: Period;
  totals: {
    skus: number;
    stockValue: number;
    unitsInStock: number;
    outOfStock: number;
    deadStockValue: number;
  };
  restockSoon: StockItem[];
  outOfStockButSelling: StockItem[];
  deadStock: StockItem[];
  overstocked: StockItem[];
  byStore: Array<{ name: string; units: number; skus: number }>;
  /** false = the token's user lacks rights for that report, not "no data". */
  available: { byStore: boolean };
}

export interface CustomerRow {
  name: string;
  href: string | null;
  firstSale: string | null;
  lastSale: string | null;
  orders: number;
  revenue: number;
  averageCheck: number;
  profit: number;
  discounts: number;
  returns: number;
}

export interface GroupRow {
  name: string;
  revenue: number;
  profit: number;
  margin: number;
  markup: number;
  /** Number of sales documents — these reports do not count units. */
  salesCount: number;
  avgCheck: number;
}

export interface Customers {
  period: Period;
  totals: {
    customers: number;
    repeatCustomers: number;
    repeatRate: number;
    revenue: number;
    averageCheck: number;
    top10Share: number;
  };
  topCustomers: CustomerRow[];
  byProfit: CustomerRow[];
  channels: GroupRow[];
  employees: GroupRow[];
  counterpartyProfit: GroupRow[];
  /** false = the token's user lacks rights for that report, not "no data". */
  available: {
    counterparty: boolean;
    channels: boolean;
    employees: boolean;
    counterpartyProfit: boolean;
  };
}

export type TrendPoint = {
  date: string;
  salesSum?: number;
  salesQuantity?: number;
  ordersSum?: number;
  ordersCount?: number;
  cashIn?: number;
  cashOut?: number;
  cashBalance?: number;
};

export interface Trends {
  period: Period;
  interval: 'hour' | 'day' | 'month';
  series: TrendPoint[];
  totals: { sales: number; orders: number; ordersSum: number; cashIn: number; cashOut: number };
  available: { sales: boolean; orders: boolean; money: boolean };
}
