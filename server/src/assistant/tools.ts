import type { StatsService, Interval } from '../stats/stats.service';
import { parseInterval, parsePeriod } from '../stats/period.dto';

/**
 * Tool surface for the assistant.
 *
 * Every tool is a thin wrapper over StatsService, so the assistant reads exactly
 * the numbers the dashboard shows — one definition of "revenue", one join
 * between stock and sales, one margin convention. A tool that recomputed
 * anything here would be a second source of truth waiting to disagree.
 *
 * Declaration and handler are defined together so the schema the model sees and
 * the code that runs cannot drift apart.
 *
 * Descriptions state *when* to call, not just what the tool does — that is what
 * decides whether the model reaches for the right tool at all.
 */

/**
 * JSON Schema subset the DeepSeek (OpenAI-compatible) API accepts.
 *
 * Type aliases rather than interfaces: the SDK types `parameters` as
 * Record<string, unknown>, and only aliases get an implicit index signature.
 */
export type JsonSchema = {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
};

export type ToolDeclaration = {
  name: string;
  description: string;
  parameters: JsonSchema;
};

export interface ToolDef {
  declaration: ToolDeclaration;
  run: (args: Record<string, unknown>) => Promise<unknown>;
}

const DATE_FROM = {
  type: 'string',
  description: 'Start of the period, YYYY-MM-DD. Defaults to 30 days ago.',
};
const DATE_TO = {
  type: 'string',
  description: 'End of the period, YYYY-MM-DD, inclusive. Defaults to today.',
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const int = (v: unknown, fallback: number, max: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
};

/** Trim a result set so one tool result cannot flood the context window. */
const cap = <T>(rows: T[], limit: number) => rows.slice(0, Math.min(limit, 100));

export function buildTools(stats: StatsService): Record<string, ToolDef> {
  const resolve = (a: Record<string, unknown>) => parsePeriod(str(a.from), str(a.to));

  const defs: ToolDef[] = [
    {
      declaration: {
        name: 'get_account_info',
        description:
          'Warehouses, legal entities and the account currency. Call this when a question ' +
          'names a warehouse, or when you need to know the currency before quoting figures.',
        parameters: { type: 'object' as const, properties: {}, required: [] },
      },
      run: () => stats.meta(),
    },

    {
      declaration: {
        name: 'get_overview',
        description:
          'Headline totals for a period — revenue, profit, margin, cost, returns, units sold, ' +
          'shipment count, order count, average cheque — each with the change versus the ' +
          'preceding period of equal length. Call this first for any "how are we doing", ' +
          '"how was <month>", or period-comparison question.',
        parameters: { type: 'object' as const, properties: { from: DATE_FROM, to: DATE_TO } },
      },
      run: (a) => stats.overview(resolve(a)),
    },

    {
      declaration: {
        name: 'search_products',
        description:
          'Look up specific products by name or article and get stock, sales, margin and ' +
          'days of cover for each. Call this whenever the question names a product or a ' +
          'product type. This is the only tool that can answer about an individual item — ' +
          'every other product tool returns ranked lists. Product names are mostly in ' +
          'Russian, so search with a Russian term; if nothing matches, the result carries ' +
          'category names you can retry with.',
        parameters: {
          type: 'object' as const,
          properties: {
            query: {
              type: 'string',
              description:
                'Word or fragment matched against product name and article, case-insensitive. ' +
                'Any single word may match. Prefer a distinctive Russian word ("дорожка", ' +
                '"гантель") or an article code ("MT200A").',
            },
            from: DATE_FROM,
            to: DATE_TO,
            limit: { type: 'integer', description: 'Max rows (default 20, max 100).' },
          },
          required: ['query'],
        },
      },
      run: (a) => stats.search(resolve(a), str(a.query) ?? '', int(a.limit, 20, 100)),
    },

    {
      declaration: {
        name: 'get_products',
        description:
          'Ranked product performance for a period: revenue, cost, profit, margin, markup, ' +
          'units and returns per product, plus how few SKUs make 80% of revenue. Call this ' +
          'for "best sellers", "most profitable", "which products lose money", "what gets ' +
          'returned most". For a named product use search_products instead.',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            rank: {
              type: 'string',
              enum: ['revenue', 'profit', 'loss_makers', 'returns'],
              description:
                'Which ranking. "loss_makers" = sold below cost, "returns" = largest returned ' +
                'value. Default "revenue".',
            },
            limit: { type: 'integer', description: 'Max rows (default 20, max 100).' },
          },
        },
      },
      run: async (a) => {
        const data = await stats.products(resolve(a), 1000);
        const rank = str(a.rank) ?? 'revenue';
        const rows =
          {
            revenue: data.topByRevenue,
            profit: data.topByProfit,
            loss_makers: data.lossMakers,
            returns: data.highReturns,
          }[rank] ?? data.topByRevenue;
        return { period: data.period, totals: data.totals, rank, rows: cap(rows, int(a.limit, 20, 100)) };
      },
    },

    {
      declaration: {
        name: 'get_stock',
        description:
          'Warehouse position: total stock value, out-of-stock count, dead-stock value, units ' +
          'per warehouse, and four action lists — running low, out of stock but selling, dead ' +
          '(no sales in the period), and overstocked. Call this for "what should we reorder", ' +
          '"what is stuck", "how much stock do we hold", "what is out of stock".',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            view: {
              type: 'string',
              enum: ['restock_soon', 'out_of_stock', 'dead', 'overstocked', 'summary'],
              description:
                'Which list. "summary" returns totals and the per-warehouse breakdown with no ' +
                'item list. Default "summary".',
            },
            limit: { type: 'integer', description: 'Max rows (default 20, max 100).' },
          },
        },
      },
      run: async (a) => {
        const data = await stats.stock(resolve(a), 1000);
        const view = str(a.view) ?? 'summary';
        const rows =
          {
            restock_soon: data.restockSoon,
            out_of_stock: data.outOfStockButSelling,
            dead: data.deadStock,
            overstocked: data.overstocked,
            summary: [] as typeof data.restockSoon,
          }[view] ?? [];
        return {
          period: data.period,
          totals: data.totals,
          byStore: data.byStore,
          view,
          rows: cap(rows, int(a.limit, 20, 100)),
        };
      },
    },

    {
      declaration: {
        name: 'get_customers',
        description:
          'Customer and channel performance: top buyers by revenue or profit, repeat rate, ' +
          'how much of revenue the top 10 hold, plus per-sales-channel and per-employee ' +
          'breakdowns. Call this for "who are our biggest customers", "who buys most", ' +
          '"how are the sales reps doing", "how concentrated is our revenue".',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            rank: {
              type: 'string',
              enum: ['revenue', 'profit'],
              description: 'Sort customers by revenue or profit. Default "revenue".',
            },
            limit: { type: 'integer', description: 'Max customers (default 20, max 100).' },
          },
        },
      },
      run: async (a) => {
        const data = await stats.customers(resolve(a), 1000);
        const rows = str(a.rank) === 'profit' ? data.byProfit : data.topCustomers;
        return {
          period: data.period,
          totals: data.totals,
          customers: cap(rows, int(a.limit, 20, 100)),
          channels: data.channels,
          employees: data.employees,
          available: data.available,
        };
      },
    },

    {
      declaration: {
        name: 'get_trends',
        description:
          'Time series over a period: sales, order value, order count and cash in/out per ' +
          'hour, day or month. Call this for "is it growing", "which month was best", ' +
          '"show the trend", or any question about change over time.',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            interval: {
              type: 'string',
              enum: ['hour', 'day', 'month'],
              description:
                'Bucket size. Use "month" for windows longer than ~3 months, "day" otherwise. ' +
                'Default "day".',
            },
          },
        },
      },
      run: (a) => {
        const interval: Interval = parseInterval(str(a.interval));
        return stats.trends(resolve(a), interval);
      },
    },
  ];

  return Object.fromEntries(defs.map((d) => [d.declaration.name, d]));
}
