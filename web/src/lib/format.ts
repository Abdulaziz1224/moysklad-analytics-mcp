let currencyCode = 'UZS';

export function setCurrency(code: string): void {
  currencyCode = code || 'UZS';
}

export function getCurrency(): string {
  return currencyCode;
}

const nf = (opts: Intl.NumberFormatOptions) => new Intl.NumberFormat('ru-RU', opts);

/** Full precision, for table cells. UZS sums are large, so no decimals. */
export function money(v: number | undefined | null): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  return `${nf({ maximumFractionDigits: 0 }).format(v)} ${currencyCode}`;
}

/** Compact, for KPI tiles: 1,2 млн вместо 1 200 000. */
export function moneyShort(v: number | undefined | null): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${nf({ maximumFractionDigits: 2 }).format(v / 1e9)} млрд`;
  if (abs >= 1e6) return `${nf({ maximumFractionDigits: 2 }).format(v / 1e6)} млн`;
  if (abs >= 1e3) return `${nf({ maximumFractionDigits: 1 }).format(v / 1e3)} тыс`;
  return nf({ maximumFractionDigits: 0 }).format(v);
}

export function num(v: number | undefined | null, digits = 0): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return '∞';
  return nf({ maximumFractionDigits: digits }).format(v);
}

export function percent(v: number | undefined | null, digits = 1): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  return `${nf({ maximumFractionDigits: digits }).format(v)}%`;
}

export function signedPercent(v: number | null | undefined, digits = 1): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  const s = nf({ maximumFractionDigits: digits }).format(v);
  return v > 0 ? `+${s}%` : `${s}%`;
}

export function days(v: number | undefined | null): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return '∞';
  return `${nf({ maximumFractionDigits: v < 10 ? 1 : 0 }).format(v)} дн.`;
}

export function date(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Axis labels: short, interval-aware. */
export function axisDate(v: string, interval: 'hour' | 'day' | 'month'): string {
  const d = new Date(v.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return v;
  if (interval === 'hour') return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (interval === 'month') return d.toLocaleDateString('ru-RU', { month: 'short', year: '2-digit' });
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

export const iso = (d: Date): string => d.toISOString().slice(0, 10);
