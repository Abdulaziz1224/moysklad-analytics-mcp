/**
 * Account discovery. Run this first — it validates the token and prints what the
 * account actually contains, so the dashboard is built against the real data
 * shape (currency, stores, whether variants and sales channels are used, how
 * much history exists, and which reports the token's user may read).
 *
 *   pnpm --dir server probe
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { MoySkladService, MoySkladError } from './moysklad/moysklad.service';

const line = (s = '') => console.log(s);
const head = (s: string) => {
  line();
  line(`── ${s} ${'─'.repeat(Math.max(0, 58 - s.length))}`);
};

async function main(): Promise<void> {
  Logger.overrideLogger(['error']);
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const ms = app.get(MoySkladService);

  if (!ms.hasToken) {
    line('MOYSKLAD_TOKEN is not set. Add it to moysklad-stats/.env and re-run.');
    await app.close();
    process.exit(1);
  }

  const safe = async <T>(label: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      const detail =
        err instanceof MoySkladError
          ? `HTTP ${err.status} code=${err.code ?? '—'} ${err.message}`
          : (err as Error).message;
      line(`  ! ${label}: ${detail}`);
      return null;
    }
  };

  const to = new Date();
  const from = new Date(to.getTime() - 90 * 864e5);
  const period = {
    momentFrom: MoySkladService.moment(from),
    momentTo: MoySkladService.moment(to, true),
  };

  head('Identity');
  const ctx = await safe('context', () =>
    ms.request<{ name: string; email?: string; meta?: { href?: string } }>('/context/employee'),
  );
  if (ctx) {
    line(`  user    : ${ctx.name} <${ctx.email ?? '—'}>`);
    line(`  account : ${ctx.meta?.href?.match(/accounts\/([\w-]+)/)?.[1] ?? '—'}`);
  }

  const orgs = await safe('organizations', () =>
    ms.fetchAll<{ name: string; legalTitle?: string }>('/entity/organization'),
  );
  if (orgs) for (const o of orgs) line(`  org     : ${o.name}`);

  head('Reference data volume');
  for (const [label, path] of [
    ['products    ', '/entity/product'],
    ['variants    ', '/entity/variant'],
    ['bundles     ', '/entity/bundle'],
    ['services    ', '/entity/service'],
    ['counterparty', '/entity/counterparty'],
    ['stores      ', '/entity/store'],
    ['prod.groups ', '/entity/productfolder'],
    ['employees   ', '/entity/employee'],
    ['saleschannel', '/entity/saleschannel'],
  ] as const) {
    const n = await safe(label, () => ms.count(path));
    if (n !== null) line(`  ${label}: ${n}`);
  }

  head('Stores');
  const stores = await safe('stores', () => ms.fetchAll<{ name: string; archived?: boolean }>('/entity/store'));
  if (stores) for (const s of stores) line(`  • ${s.name}${s.archived ? ' [archived]' : ''}`);

  head('Currency');
  const currencies = await safe('currencies', () =>
    ms.fetchAll<{ name: string; isoCode?: string; rate?: number; default?: boolean }>('/entity/currency'),
  );
  if (currencies) {
    for (const c of currencies) {
      line(`  • ${c.name} (${c.isoCode ?? '—'}) rate=${c.rate ?? '—'}${c.default ? '   <= DEFAULT' : ''}`);
    }
  }

  head('Document volume (all time)');
  for (const [label, path] of [
    ['customerorder', '/entity/customerorder'],
    ['demand       ', '/entity/demand'],
    ['retaildemand ', '/entity/retaildemand'],
    ['invoiceout   ', '/entity/invoiceout'],
    ['salesreturn  ', '/entity/salesreturn'],
    ['supply       ', '/entity/supply'],
    ['purchaseorder', '/entity/purchaseorder'],
    ['paymentin    ', '/entity/paymentin'],
  ] as const) {
    const n = await safe(label, () => ms.count(path));
    if (n !== null) line(`  ${label}: ${n}`);
  }

  head('Sales history range');
  for (const [label, order] of [
    ['earliest demand', 'moment,asc'],
    ['latest demand  ', 'moment,desc'],
  ] as const) {
    const r = await safe(label, () =>
      ms.request<{ rows: Array<{ moment: string; name: string }> }>('/entity/demand', { limit: 1, order }),
    );
    if (r?.rows?.length) line(`  ${label}: ${r.rows[0].moment}  (${r.rows[0].name})`);
    else if (r) line(`  ${label}: none`);
  }

  head('Report reachability (last 90 days)');
  const samples: Record<string, unknown> = {};
  const checks: Array<[string, () => Promise<unknown>]> = [
    ['stock/all          ', () => ms.request('/report/stock/all', { limit: 1 })],
    ['stock/bystore      ', () => ms.request('/report/stock/bystore', { limit: 1 })],
    ['profit/byproduct   ', () => ms.request('/report/profit/byproduct', { ...period, limit: 1 })],
    ['profit/byvariant   ', () => ms.request('/report/profit/byvariant', { ...period, limit: 1 })],
    ['profit/bycounterp. ', () => ms.request('/report/profit/bycounterparty', { ...period, limit: 1 })],
    ['profit/bysaleschan ', () => ms.request('/report/profit/bysaleschannel', { ...period, limit: 1 })],
    ['profit/byemployee  ', () => ms.request('/report/profit/byemployee', { ...period, limit: 1 })],
    ['sales/plotseries   ', () => ms.request('/report/sales/plotseries', { ...period, interval: 'day' })],
    ['orders/plotseries  ', () => ms.request('/report/orders/plotseries', { ...period, interval: 'day' })],
    ['money/plotseries   ', () => ms.request('/report/money/plotseries', { ...period, interval: 'day' })],
    ['money/byaccount    ', () => ms.request('/report/money/byaccount')],
    ['counterparty       ', () => ms.request('/report/counterparty', { ...period, limit: 1 })],
    ['turnover/all       ', () => ms.request('/report/turnover/all', { ...period, limit: 1 })],
    ['dashboard/month    ', () => ms.request('/report/dashboard/month')],
  ];

  for (const [label, fn] of checks) {
    const r = (await safe(label, fn)) as
      | { meta?: { size?: number }; rows?: unknown[]; series?: unknown[] }
      | null;
    if (r === null) continue;
    const n = r?.meta?.size ?? r?.rows?.length ?? r?.series?.length ?? '—';
    line(`  ok  ${label} rows/size=${n}`);
    samples[label.trim()] = r;
  }

  head('Row shapes (keys of first row)');
  for (const [label, r] of Object.entries(samples)) {
    const c = r as { rows?: unknown[]; series?: unknown[] };
    const row = c?.rows?.[0] ?? c?.series?.[0] ?? r;
    if (!row || typeof row !== 'object') continue;
    line(`  ${label}:`);
    line(`     ${Object.keys(row as object).join(', ')}`);
  }

  head('Sample payloads');
  const pick = (k: string) => samples[k] as { rows?: unknown[]; series?: unknown[] } | undefined;
  line(
    JSON.stringify(
      {
        profitByProduct: pick('profit/byproduct')?.rows?.[0],
        stockAll: pick('stock/all')?.rows?.[0],
        counterparty: pick('counterparty')?.rows?.[0],
        salesSeriesFirst2: pick('sales/plotseries')?.series?.slice(0, 2),
        moneySeriesFirst2: pick('money/plotseries')?.series?.slice(0, 2),
        dashboardMonth: samples['dashboard/month'],
      },
      null,
      2,
    ),
  );

  line();
  line('Probe complete.');
  await app.close();
}

void main().catch((err: Error) => {
  console.error('Probe failed:', err.message);
  process.exit(1);
});
