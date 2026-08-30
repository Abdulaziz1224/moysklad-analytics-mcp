import type { MoySkladService, Query } from '../moysklad/moysklad.service';
import type { ToolDef } from '../assistant/tools';

/**
 * Raw read-only access to the MoySklad JSON API, for the data the curated
 * analytics tools do not cover — counterparties, purchase documents, price
 * types, projects, contracts, and every other collection the token can see.
 *
 * Read-only is structural, not a convention: MoySkladService.request has no
 * method parameter and always issues GET, so nothing reachable through this
 * tool can create, change or delete anything.
 */

/** entity/... or report/... segments: lowercase names, UUIDs, nothing else. */
const PATH_RE = /^(entity|report)\/[a-z][a-z0-9]*(\/[a-z0-9][a-z0-9-]*)*$/;

/** Query parameters forwarded verbatim; anything else is dropped, not guessed at. */
const ALLOWED_PARAMS = new Set([
  'filter',
  'search',
  'expand',
  'order',
  'limit',
  'offset',
  'momentFrom',
  'momentTo',
  'groupBy',
]);

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 25;
/** Hard ceiling on the serialized result, so one call cannot flood a context window. */
const MAX_CHARS = 60_000;

/**
 * MoySklad wraps every reference in a meta object of five-plus URLs. Keeping
 * only href and type cuts a typical row by more than half while preserving the
 * id (it is the tail of href) for follow-up calls.
 */
function slim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slim);
  if (value === null || typeof value !== 'object') return value;

  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'meta' && v && typeof v === 'object') {
      const m = v as Record<string, unknown>;
      out.meta = { href: m.href, type: m.type, ...(m.size !== undefined ? { size: m.size } : {}) };
    } else {
      out[k] = slim(v);
    }
  }
  return out;
}

export function buildRawTool(ms: MoySkladService): ToolDef {
  return {
    declaration: {
      name: 'moysklad_api',
      description:
        'Raw read-only GET against any MoySklad JSON API 1.2 collection. Call this only when ' +
        'no other tool covers the data — e.g. counterparties (entity/counterparty), customer ' +
        'orders (entity/customerorder), supplies (entity/supply), purchase orders ' +
        '(entity/purchaseorder), invoices (entity/invoiceout), cash flow (report/money/byaccount), ' +
        'stock by store (report/stock/bystore), or a single object by id ' +
        '(entity/product/<uuid>). Results are paginated; meta objects are trimmed to href+type, ' +
        'and the object id is the last segment of meta.href. Money fields are in hundredths ' +
        '(kopecks/tiyin) on raw endpoints — divide by 100 before quoting, unlike the curated tools.',
      parameters: {
        type: 'object' as const,
        properties: {
          path: {
            type: 'string',
            description:
              'API path after /api/remap/1.2/, e.g. "entity/counterparty" or ' +
              '"report/stock/bystore". Only entity/... and report/... paths are accepted.',
          },
          params: {
            type: 'object',
            description:
              'Optional query parameters: filter (e.g. "name~=дорожка"), search, expand, ' +
              'order (e.g. "moment,desc"), limit, offset, momentFrom/momentTo (reports), groupBy.',
          },
        },
        required: ['path'],
      },
    },

    run: async (a) => {
      const path = typeof a.path === 'string' ? a.path.replace(/^\/+/, '').replace(/\/+$/, '') : '';
      if (!PATH_RE.test(path)) {
        return {
          error:
            `Path "${path}" is not allowed. Use entity/<name>[/<id>] or report/<name>[...], ` +
            'lowercase, no query string in the path itself.',
        };
      }

      const raw = (a.params && typeof a.params === 'object' ? a.params : {}) as Record<string, unknown>;
      const params: Query = {};
      const dropped: string[] = [];
      for (const [k, v] of Object.entries(raw)) {
        if (!ALLOWED_PARAMS.has(k)) {
          dropped.push(k);
          continue;
        }
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') params[k] = v;
      }

      const limit = Math.min(Number(params.limit) > 0 ? Math.floor(Number(params.limit)) : DEFAULT_LIMIT, MAX_LIMIT);
      params.limit = limit;

      const result = slim(await ms.request(`/${path}`, params));

      const text = JSON.stringify(result);
      if (text.length > MAX_CHARS) {
        const collection = result as { rows?: unknown[] } | null;
        const rows = collection?.rows;
        if (!collection || !Array.isArray(rows) || rows.length < 2) {
          return {
            error:
              `Result is ${text.length} characters — too large to return. Narrow it with ` +
              'filter/search, a smaller limit, or expand fewer references.',
          };
        }
        let keep = rows.length;
        while (keep > 1 && JSON.stringify({ ...collection, rows: rows.slice(0, keep) }).length > MAX_CHARS) {
          keep = Math.floor(keep / 2);
        }
        return {
          truncated: true,
          returnedRows: keep,
          fetchedRows: rows.length,
          note: 'Result was too large; rows were cut. Narrow with filter/search or paginate with offset.',
          result: { ...collection, rows: rows.slice(0, keep) },
          ...(dropped.length ? { droppedParams: dropped } : {}),
        };
      }

      return dropped.length ? { result, droppedParams: dropped } : { result };
    },
  };
}
