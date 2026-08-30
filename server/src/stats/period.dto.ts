import { BadRequestException } from '@nestjs/common';
import type { Interval, Period } from './stats.service';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Parse and validate ?from=&to= query params, defaulting to the last 30 days.
 * Bad dates are rejected loudly rather than silently coerced — a wrong window
 * produces plausible-looking but wrong numbers, which is worse than an error.
 */
export function parsePeriod(from?: string, to?: string): Period {
  const today = new Date();
  const resolvedTo = to ?? iso(today);
  const resolvedFrom = from ?? iso(new Date(today.getTime() - 29 * 864e5));

  for (const [label, value] of [
    ['from', resolvedFrom],
    ['to', resolvedTo],
  ] as const) {
    if (!DATE_RE.test(value)) {
      throw new BadRequestException(`Invalid "${label}" date: expected YYYY-MM-DD, got "${value}"`);
    }
    if (Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) {
      throw new BadRequestException(`Invalid "${label}" date: "${value}" is not a real date`);
    }
  }

  if (resolvedFrom > resolvedTo) {
    throw new BadRequestException(`"from" (${resolvedFrom}) must not be after "to" (${resolvedTo})`);
  }

  return { from: resolvedFrom, to: resolvedTo };
}

export function parseInterval(value?: string): Interval {
  const allowed: Interval[] = ['hour', 'day', 'month'];
  if (!value) return 'day';
  if (!allowed.includes(value as Interval)) {
    throw new BadRequestException(`Invalid interval "${value}": expected one of ${allowed.join(', ')}`);
  }
  return value as Interval;
}

export function parseLimit(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1000) {
    throw new BadRequestException(`Invalid limit "${value}": expected an integer between 1 and 1000`);
  }
  return n;
}
