import { MoySkladService, type Query } from '../moysklad/moysklad.service';
import { parsePeriod } from '../stats/period.dto';
import type { ToolDef } from '../assistant/tools';

/**
 * MCP tools over the parts of MoySklad the dashboard does not model:
 * documents, cash flow by expense category, purchases, mutual settlements,
 * counterparty lookup, and stock turnover.
 *
 * Built for what this account actually holds (probed 2026-08-26): the cash
 * desk is the busiest surface (1331 cashout / 487 cashin, categorized by 27
 * expense items), then sales docs, supplies, and warehouse ops (enter / loss /
 * inventory / move) across 5 stores and 2 legal entities, in USD.
 *
 * These wrap MoySkladService directly — there is no dashboard number they
 * could disagree with. They follow the curated-tool conventions: money is
 * converted to major units here, so the model must never divide again.
 */

const DATE_FROM = {
  type: 'string',
  description: 'Start of the period, YYYY-MM-DD. Defaults to 30 days ago.',
};
const DATE_TO = {
  type: 'string',
  description: 'End of the period, YYYY-MM-DD, inclusive. Defaults to today.',
};

/** Raw API money is in hundredths; every value leaving these tools is major units. */
const money = (v: unknown): number => Math.round(Number(v) || 0) / 100;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const int = (v: unknown, fallback: number, max: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
};
const nameOf = (ref: unknown): string | null =>
  ref && typeof ref === 'object' && typeof (ref as { name?: unknown }).name === 'string'
    ? ((ref as { name: string }).name)
    : null;
const idOf = (ref: unknown): string | null => {
  const href = (ref as { meta?: { href?: string } } | null)?.meta?.href;
  return typeof href === 'string' ? (href.split('?')[0].split('/').pop() ?? null) : null;
};

interface Row {
  [key: string]: unknown;
}

/**
 * The document types this account uses, with the expands each supports —
 * expanding a field a type does not have is a MoySklad error, not a no-op.
 */
const DOC_TYPES: Record<string, { label: string; expand: string; positions: boolean }> = {
  customerorder: { label: 'customer order (заказ покупателя)', expand: 'agent,store,state', positions: true },
  demand: { label: 'shipment (отгрузка) — the completed sale', expand: 'agent,store,state', positions: true },
  invoiceout: { label: 'invoice to a customer (счёт покупателю)', expand: 'agent,state', positions: true },
  salesreturn: { label: 'sales return (возврат покупателя)', expand: 'agent,store,state', positions: true },
  supply: { label: 'supply / goods receipt (приёмка)', expand: 'agent,store,state', positions: true },
  purchaseorder: { label: 'purchase order to a supplier (заказ поставщику)', expand: 'agent,store,state', positions: true },
  paymentin: { label: 'incoming bank payment (входящий платёж)', expand: 'agent', positions: false },
  paymentout: { label: 'outgoing bank payment (исходящий платёж)', expand: 'agent,expenseItem', positions: false },
  cashin: { label: 'cash receipt (приходный ордер)', expand: 'agent', positions: false },
  cashout: { label: 'cash payment (расходный ордер)', expand: 'agent,expenseItem', positions: false },
  enter: { label: 'stock posting (оприходование)', expand: 'store', positions: true },
  loss: { label: 'stock write-off (списание)', expand: 'store', positions: true },
  inventory: { label: 'inventory count (инвентаризация)', expand: 'store', positions: true },
  move: { label: 'transfer between warehouses (перемещение)', expand: 'sourceStore,targetStore', positions: true },
  internalorder: { label: 'internal order (внутренний заказ)', expand: 'store', positions: true },
  counterpartyadjustment: { label: 'mutual-settlement adjustment (корректировка взаиморасчётов)', expand: 'agent', positions: false },
};

const momentFilter = (from: string, to: string): string =>
  `moment>=${MoySkladService.moment(from)};moment<=${MoySkladService.moment(to, true)}`;

/** Compact one raw document row for a model-facing listing. */
function mapDoc(row: Row): Row {
  const out: Row = {
    id: idOf(row),
    number: row.name,
    moment: row.moment,
  };
  if (row.sum !== undefined) out.sum = money(row.sum);
  const agent = nameOf(row.agent);
  if (agent) out.counterparty = agent;
  const store = nameOf(row.store);
  if (store) out.store = store;
  const source = nameOf(row.sourceStore);
  if (source) out.from = source;
  const target = nameOf(row.targetStore);
  if (target) out.to = target;
  const state = nameOf(row.state);
  if (state) out.state = state;
  const expense = nameOf(row.expenseItem);
  if (expense) out.expenseItem = expense;
  if (typeof row.description === 'string' && row.description) out.description = row.description.slice(0, 200);
  if (row.applicable === false) out.draft = true;
  return out;
}

export function buildBusinessTools(ms: MoySkladService): ToolDef[] {
  const resolve = (a: Record<string, unknown>) => parsePeriod(str(a.from), str(a.to));

  /** Fetch a period's documents of one type with the right expands, capped. */
  const fetchDocs = (type: string, from: string, to: string, max: number): Promise<Row[]> =>
    ms.fetchAll<Row>(
      `/entity/${type}`,
      { filter: momentFilter(from, to), expand: DOC_TYPES[type].expand, order: 'moment,desc' },
      { limit: 100, max },
    );

  return [
    {
      declaration: {
        name: 'get_documents',
        description:
          'List documents of one type for a period: orders, shipments, invoices, returns, ' +
          'supplies, purchase orders, bank payments, cash receipts/payments, stock postings, ' +
          'write-offs, inventories, warehouse transfers, internal orders, settlement ' +
          'adjustments. Call this for "show recent shipments", "what did we write off", ' +
          '"cash payments last week", "покажи расходы". Money is in the account currency, ' +
          'major units.',
        parameters: {
          type: 'object' as const,
          properties: {
            type: {
              type: 'string',
              enum: Object.keys(DOC_TYPES),
              description: Object.entries(DOC_TYPES)
                .map(([k, v]) => `${k} = ${v.label}`)
                .join('; '),
            },
            from: DATE_FROM,
            to: DATE_TO,
            search: {
              type: 'string',
              description: 'Optional text match on document number and description.',
            },
            limit: { type: 'integer', description: 'Max rows (default 25, max 100).' },
          },
          required: ['type'],
        },
      },
      run: async (a) => {
        const type = str(a.type) ?? '';
        if (!DOC_TYPES[type]) {
          return { error: `Unknown type "${type}". Use one of: ${Object.keys(DOC_TYPES).join(', ')}.` };
        }
        const period = resolve(a);
        const limit = int(a.limit, 25, 100);
        const params: Query = {
          filter: momentFilter(period.from, period.to),
          expand: DOC_TYPES[type].expand,
          order: 'moment,desc',
          limit,
        };
        const search = str(a.search);
        if (search) params.search = search;
        const page = await ms.request<{ meta?: { size?: number }; rows?: Row[] }>(`/entity/${type}`, params);
        const rows = (page?.rows ?? []).map(mapDoc);
        return {
          type,
          period,
          totalMatching: page?.meta?.size ?? rows.length,
          returned: rows.length,
          sumOfReturned: Math.round(rows.reduce((s, r) => s + (Number(r.sum) || 0), 0) * 100) / 100,
          documents: rows,
        };
      },
    },

    {
      declaration: {
        name: 'get_document',
        description:
          'One document in full, with its line items (product, quantity, price). Call this ' +
          'when a question names a specific document number ("what is in shipment 00646", ' +
          '"покажи заказ 00123") or follows up on a document from get_documents. Pass the id ' +
          'when you have it (more precise); otherwise the number.',
        parameters: {
          type: 'object' as const,
          properties: {
            type: {
              type: 'string',
              enum: Object.keys(DOC_TYPES),
              description: 'Document type, same values as get_documents.',
            },
            number: { type: 'string', description: 'Document number as shown in MoySklad, e.g. "00646".' },
            id: { type: 'string', description: 'Document UUID from a previous result.' },
          },
          required: ['type'],
        },
      },
      run: async (a) => {
        const type = str(a.type) ?? '';
        const def = DOC_TYPES[type];
        if (!def) {
          return { error: `Unknown type "${type}". Use one of: ${Object.keys(DOC_TYPES).join(', ')}.` };
        }

        let doc: Row | undefined;
        const id = str(a.id);
        if (id) {
          doc = await ms.request<Row>(`/entity/${type}/${id}`, { expand: def.expand });
        } else {
          const number = str(a.number);
          if (!number) return { error: 'Pass either "number" or "id".' };
          const found = await ms.request<{ rows?: Row[] }>(`/entity/${type}`, {
            filter: `name=${number}`,
            expand: def.expand,
            limit: 1,
          });
          doc = found?.rows?.[0];
          if (!doc) return { error: `No ${type} with number "${number}".` };
        }

        const header = mapDoc(doc);
        if (!def.positions) return { document: header };

        const docId = idOf(doc);
        const pos = await ms.request<{ meta?: { size?: number }; rows?: Row[] }>(
          `/entity/${type}/${docId}/positions`,
          { expand: 'assortment', limit: 100 },
        );
        const items = (pos?.rows ?? []).map((p) => {
          const assortment = p.assortment as Row | undefined;
          return {
            name: nameOf(assortment),
            article: (assortment as { article?: string } | undefined)?.article,
            quantity: p.quantity,
            price: money(p.price),
            discountPct: Number(p.discount) || 0,
          };
        });
        const size = pos?.meta?.size ?? items.length;
        return {
          document: header,
          positions: items,
          ...(size > items.length ? { note: `${size} positions total; first ${items.length} shown.` } : {}),
        };
      },
    },

    {
      declaration: {
        name: 'get_money',
        description:
          'Cash position and cash flow: balance per organization/account, money in and out ' +
          'for the period split cash vs bank, and outgoing money broken down by expense ' +
          'category. Call this for "where does the money go", "какие расходы", "cash balance", ' +
          '"сколько потратили на аренду", "income vs expenses".',
        parameters: { type: 'object' as const, properties: { from: DATE_FROM, to: DATE_TO } },
      },
      run: async (a) => {
        const period = resolve(a);
        const max = 1000;

        const [accounts, cashouts, payouts, cashins, payins] = await Promise.all([
          ms.request<{ rows?: Row[] }>('/report/money/byaccount'),
          fetchDocs('cashout', period.from, period.to, max),
          fetchDocs('paymentout', period.from, period.to, max),
          fetchDocs('cashin', period.from, period.to, max),
          fetchDocs('paymentin', period.from, period.to, max),
        ]);

        const total = (rows: Row[]) =>
          Math.round(rows.reduce((s, r) => s + money(r.sum), 0) * 100) / 100;

        const byCategory = new Map<string, { sum: number; count: number }>();
        for (const r of [...cashouts, ...payouts]) {
          const key = nameOf(r.expenseItem) ?? '(без статьи)';
          const slot = byCategory.get(key) ?? { sum: 0, count: 0 };
          slot.sum += money(r.sum);
          slot.count += 1;
          byCategory.set(key, slot);
        }
        const expensesByCategory = [...byCategory.entries()]
          .map(([category, v]) => ({ category, sum: Math.round(v.sum * 100) / 100, documents: v.count }))
          .sort((x, y) => y.sum - x.sum);

        return {
          period,
          balances: (accounts?.rows ?? []).map((r) => ({
            organization: nameOf(r.organization),
            account: nameOf(r.account) ?? 'cash desk / default',
            balance: money(r.balance),
          })),
          income: { cash: total(cashins), bank: total(payins), documents: cashins.length + payins.length },
          outcome: { cash: total(cashouts), bank: total(payouts), documents: cashouts.length + payouts.length },
          expensesByCategory,
          truncated: cashouts.length >= max || cashins.length >= max ? 'period too large, sums are partial — narrow the dates' : undefined,
        };
      },
    },

    {
      declaration: {
        name: 'get_purchases',
        description:
          'Purchasing side for a period: supplies (goods received) and purchase orders, with ' +
          'totals and a ranking by supplier. Call this for "how much did we buy", "which ' +
          'suppliers", "поставки за месяц", "заказы поставщикам". For the документы ' +
          'themselves use get_documents with type supply or purchaseorder.',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            limit: { type: 'integer', description: 'Max suppliers in the ranking (default 15, max 50).' },
          },
        },
      },
      run: async (a) => {
        const period = resolve(a);
        const limit = int(a.limit, 15, 50);

        const summarize = (rows: Row[]) => {
          const bySupplier = new Map<string, { sum: number; count: number }>();
          for (const r of rows) {
            const key = nameOf(r.agent) ?? '(без контрагента)';
            const slot = bySupplier.get(key) ?? { sum: 0, count: 0 };
            slot.sum += money(r.sum);
            slot.count += 1;
            bySupplier.set(key, slot);
          }
          return {
            count: rows.length,
            total: Math.round(rows.reduce((s, r) => s + money(r.sum), 0) * 100) / 100,
            bySupplier: [...bySupplier.entries()]
              .map(([supplier, v]) => ({ supplier, sum: Math.round(v.sum * 100) / 100, documents: v.count }))
              .sort((x, y) => y.sum - x.sum)
              .slice(0, limit),
          };
        };

        const [supplies, orders] = await Promise.all([
          fetchDocs('supply', period.from, period.to, 500),
          fetchDocs('purchaseorder', period.from, period.to, 500),
        ]);

        return { period, supplies: summarize(supplies), purchaseOrders: summarize(orders) };
      },
    },

    {
      declaration: {
        name: 'get_debts',
        description:
          'Mutual settlements: which counterparties owe us money and whom we owe, from the ' +
          'all-time balance of every counterparty. Call this for "кто нам должен", "who owes ' +
          'us", "our debts", "дебиторка/кредиторка", "accounts receivable/payable". Balances ' +
          'are all-time, not per-period.',
        parameters: {
          type: 'object' as const,
          properties: {
            limit: { type: 'integer', description: 'Max rows per direction (default 20, max 100).' },
          },
        },
      },
      run: async (a) => {
        const limit = int(a.limit, 20, 100);
        const rows = await ms.fetchAll<Row>('/report/counterparty', {}, { limit: 100, max: 1000 });

        const entry = (r: Row) => ({
          counterparty: nameOf(r.counterparty),
          balance: money(r.balance),
          allTimeSales: money(r.demandsSum),
          lastSale: (str((r as { lastDemandDate?: unknown }).lastDemandDate) ?? '').slice(0, 10) || null,
        });

        const oweUs = rows
          .filter((r) => Number(r.balance) > 0)
          .sort((x, y) => Number(y.balance) - Number(x.balance))
          .slice(0, limit)
          .map(entry);
        const weOwe = rows
          .filter((r) => Number(r.balance) < 0)
          .sort((x, y) => Number(x.balance) - Number(y.balance))
          .slice(0, limit)
          .map(entry);

        const sum = (list: Row[], sign: 1 | -1) =>
          Math.round(
            list.reduce((s, r) => s + (sign * Number(r.balance) > 0 ? money(r.balance) : 0), 0) * 100,
          ) / 100;

        return {
          convention: 'positive balance = the counterparty owes us; negative = we owe them',
          totalOwedToUs: sum(rows, 1),
          totalWeOwe: sum(rows, -1),
          oweUs,
          weOwe,
        };
      },
    },

    {
      declaration: {
        name: 'search_counterparties',
        description:
          'Find counterparties by name, phone, email or tax id and get each one\'s history: ' +
          'all-time sales, average cheque, returns, current balance, profit, first and last ' +
          'sale. Call this whenever a question names a customer or supplier ("как дела с ' +
          '<название>", "сколько купил <клиент>"). Names are mostly Russian/Uzbek.',
        parameters: {
          type: 'object' as const,
          properties: {
            query: { type: 'string', description: 'Substring of name, phone, email or tax id.' },
            limit: { type: 'integer', description: 'Max matches (default 5, max 15).' },
          },
          required: ['query'],
        },
      },
      run: async (a) => {
        const query = str(a.query);
        if (!query) return { error: 'query is required' };
        const limit = int(a.limit, 5, 15);

        const found = await ms.request<{ meta?: { size?: number }; rows?: Row[] }>('/entity/counterparty', {
          search: query,
          limit,
        });
        const rows = found?.rows ?? [];
        if (!rows.length) return { matches: 0, note: 'Nothing matched. Try a shorter fragment or another spelling.' };

        const detailed = [];
        for (const r of rows) {
          const id = idOf(r);
          const rep = id ? await ms.request<Row>(`/report/counterparty/${id}`).catch(() => null) : null;
          detailed.push({
            id,
            name: r.name,
            phone: str((r as { phone?: unknown }).phone),
            email: str((r as { email?: unknown }).email),
            inn: str((r as { inn?: unknown }).inn),
            allTimeSales: rep ? money(rep.demandsSum) : undefined,
            salesCount: rep ? Number(rep.demandsCount) || 0 : undefined,
            averageCheque: rep ? money(rep.averageReceipt) : undefined,
            returnsSum: rep ? money(rep.returnsSum) : undefined,
            balance: rep ? money(rep.balance) : undefined,
            profit: rep ? money(rep.profit) : undefined,
            firstSale: rep ? (str(rep.firstDemandDate) ?? '').slice(0, 10) || null : undefined,
            lastSale: rep ? (str(rep.lastDemandDate) ?? '').slice(0, 10) || null : undefined,
          });
        }
        return { matches: found?.meta?.size ?? detailed.length, counterparties: detailed };
      },
    },

    {
      declaration: {
        name: 'get_turnover',
        description:
          'Stock turnover for a period: per product, the opening stock, receipts, issues and ' +
          'closing stock (quantity and value). Call this for "what moved through the ' +
          'warehouse", "оборачиваемость", "сколько пришло и ушло", or to see receipts vs ' +
          'sales for products. Ranked by issue quantity.',
        parameters: {
          type: 'object' as const,
          properties: {
            from: DATE_FROM,
            to: DATE_TO,
            search: { type: 'string', description: 'Optional product name/article filter, applied after fetching.' },
            limit: { type: 'integer', description: 'Max products (default 20, max 100).' },
          },
        },
      },
      run: async (a) => {
        const period = resolve(a);
        const limit = int(a.limit, 20, 100);
        const search = str(a.search)?.toLowerCase();

        const rows = await ms.fetchAll<Row>(
          '/report/turnover/all',
          {
            momentFrom: MoySkladService.moment(period.from),
            momentTo: MoySkladService.moment(period.to, true),
          },
          { limit: 1000, max: 5000 },
        );

        const zone = (v: unknown) => {
          const z = (v ?? {}) as { quantity?: unknown; sum?: unknown };
          return { quantity: Number(z.quantity) || 0, sum: money(z.sum) };
        };

        let mapped = rows.map((r) => {
          const assortment = r.assortment as Row | undefined;
          return {
            name: nameOf(assortment),
            article: (assortment as { article?: string } | undefined)?.article,
            opening: zone(r.onPeriodStart),
            received: zone(r.income),
            issued: zone(r.outcome),
            closing: zone(r.onPeriodEnd),
          };
        });
        if (search) {
          mapped = mapped.filter(
            (m) =>
              (m.name ?? '').toLowerCase().includes(search) || (m.article ?? '').toLowerCase().includes(search),
          );
        }
        mapped.sort((x, y) => y.issued.quantity - x.issued.quantity);

        const totals = mapped.reduce(
          (t, m) => ({
            receivedSum: t.receivedSum + m.received.sum,
            issuedSum: t.issuedSum + m.issued.sum,
          }),
          { receivedSum: 0, issuedSum: 0 },
        );

        return {
          period,
          productsWithMovement: mapped.filter((m) => m.received.quantity || m.issued.quantity).length,
          totals: {
            receivedSum: Math.round(totals.receivedSum * 100) / 100,
            issuedSum: Math.round(totals.issuedSum * 100) / 100,
          },
          rows: mapped.slice(0, limit),
        };
      },
    },
  ];
}
