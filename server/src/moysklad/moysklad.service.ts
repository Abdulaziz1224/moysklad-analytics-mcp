import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RateLimiter } from './rate-limiter';
import type { ApiErrorItem, Collection, Meta } from './moysklad.types';

/**
 * Low-level MoySklad JSON API 1.2 client.
 *
 * Host note: moysklad.uz accounts live on api.moysklad.ru — the .uz site is a
 * localized front-end whose login points at online.moysklad.ru. There is no
 * api.moysklad.uz.
 *
 * The API returns a bare nginx 415 to clients that do not advertise gzip, so
 * the header is always sent; undici decompresses transparently.
 */

const DEFAULT_BASE = 'https://api.moysklad.ru/api/remap/1.2';

export class MoySkladError extends Error {
  readonly status: number;
  readonly code?: number;
  readonly moreInfo?: string;
  readonly path: string;
  readonly errors?: ApiErrorItem[];

  constructor(status: number, errors: ApiErrorItem[] | undefined, path: string) {
    const first = errors?.[0];
    super(first?.error ?? `MoySklad request failed (HTTP ${status})`);
    this.name = 'MoySkladError';
    this.status = status;
    this.code = first?.code;
    this.moreInfo = first?.moreInfo;
    this.path = path;
    this.errors = errors;
  }
}

export type QueryValue = string | number | boolean | undefined | null | Array<string | number>;
export type Query = Record<string, QueryValue>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class MoySkladService implements OnModuleInit {
  private readonly logger = new Logger(MoySkladService.name);
  private readonly limiter = new RateLimiter();
  private readonly base: string;
  private readonly token: string;

  constructor(config: ConfigService) {
    this.base = config.get<string>('MOYSKLAD_BASE') ?? DEFAULT_BASE;
    this.token = (config.get<string>('MOYSKLAD_TOKEN') ?? '').trim();
  }

  onModuleInit(): void {
    if (!this.token) {
      this.logger.error(
        'MOYSKLAD_TOKEN is not set — every API call will fail. Add it to moysklad-stats/.env',
      );
    }
  }

  get hasToken(): boolean {
    return this.token.length > 0;
  }

  /** MoySklad expects `YYYY-MM-DD HH:MM:SS` (UTC) for moment parameters. */
  static moment(date: string | Date, endOfDay = false): string {
    if (typeof date === 'string' && date.includes(':')) return date;
    const d = typeof date === 'string' ? new Date(`${date}T00:00:00Z`) : date;
    if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${String(date)}`);
    const p = (n: number) => String(n).padStart(2, '0');
    const time = endOfDay
      ? '23:59:59'
      : `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${time}`;
  }

  private buildQuery(params: Query): string {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) {
        for (const v of value) qs.append(key, String(v));
      } else {
        qs.append(key, String(value));
      }
    }
    const s = qs.toString();
    return s ? `?${s}` : '';
  }

  /** Single request, rate-limited, retrying 429 and 5xx with backoff. */
  async request<T = unknown>(path: string, params: Query = {}, retries = 4): Promise<T> {
    if (!this.token) {
      throw new Error('MOYSKLAD_TOKEN is not set. Add it to moysklad-stats/.env');
    }

    const url = `${this.base}${path}${this.buildQuery(params)}`;

    for (let attempt = 0; ; attempt++) {
      await this.limiter.acquire();
      let res: Response;
      try {
        res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${this.token}`,
            'Accept-Encoding': 'gzip',
            Accept: 'application/json;charset=utf-8',
          },
        });
      } catch (err) {
        this.limiter.release();
        if (attempt >= retries) throw err;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      this.limiter.release();

      if (res.status === 429 || res.status >= 500) {
        if (attempt >= retries) {
          throw new MoySkladError(res.status, this.safeErrors(await res.text().catch(() => '')), path);
        }
        const retryAfter =
          Number(res.headers.get('X-RateLimit-Retry-After')) ||
          Number(res.headers.get('Retry-After')) * 1000 ||
          500 * 2 ** attempt;
        this.logger.warn(`${res.status} on ${path}; retrying in ${retryAfter}ms`);
        await sleep(Math.min(retryAfter, 15_000));
        continue;
      }

      const text = await res.text();
      if (!res.ok) throw new MoySkladError(res.status, this.safeErrors(text), path);
      if (!text) return null as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new Error(`Non-JSON response from ${path}: ${text.slice(0, 200)}`);
      }
    }
  }

  /** Follow offset pagination to the end of a collection. */
  async fetchAll<T = unknown>(
    path: string,
    params: Query = {},
    opts: { limit?: number; max?: number } = {},
  ): Promise<T[]> {
    const limit = opts.limit ?? 1000;
    const max = opts.max ?? Infinity;
    const rows: T[] = [];
    let offset = 0;

    for (;;) {
      const page = await this.request<Collection<T>>(path, { ...params, limit, offset });
      const batch = page?.rows ?? [];
      rows.push(...batch);
      offset += batch.length;

      if (batch.length === 0) break;
      if (rows.length >= max) break;
      const size = page?.meta?.size;
      if (typeof size === 'number' && offset >= size) break;
      if (batch.length < limit) break;
    }

    return rows.length > max ? rows.slice(0, max) : rows;
  }

  /** Cheap row count via meta.size without pulling the collection. */
  async count(path: string, params: Query = {}): Promise<number> {
    const r = await this.request<Collection<unknown>>(path, { ...params, limit: 1 });
    return r?.meta?.size ?? r?.rows?.length ?? 0;
  }

  private safeErrors(text: string): ApiErrorItem[] {
    try {
      return (JSON.parse(text) as { errors?: ApiErrorItem[] }).errors ?? [{ error: text.slice(0, 300) }];
    } catch {
      return [{ error: String(text).slice(0, 300) }];
    }
  }
}

export type { Meta };
