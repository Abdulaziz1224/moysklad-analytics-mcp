import { Logger } from '@nestjs/common';
import { timingSafeEqual, createHash } from 'node:crypto';

/**
 * HTTP Basic auth over the whole app.
 *
 * This dashboard exposes the account's full financial picture — revenue, cost
 * prices, per-product margins, and every customer with what they spend. On a
 * public host an unguarded URL is not "obscure": Caddy obtains a real
 * certificate, and certificate transparency logs publish the hostname within
 * minutes of issuance, so the address is effectively announced.
 *
 * Credentials come from DASHBOARD_USER / DASHBOARD_PASSWORD. When NODE_ENV is
 * production and they are absent, the process refuses to start rather than
 * serving the data open — a deployment that silently loses its only access
 * control is worse than one that fails loudly.
 */

interface Req {
  headers: Record<string, string | string[] | undefined>;
  path: string;
}

interface Res {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Compare via fixed-length digests so the check does not leak length or content by timing. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export interface BasicAuthConfig {
  user: string;
  password: string;
  /** Paths served without credentials (health checks). */
  publicPaths?: string[];
}

export function createBasicAuth({ user, password, publicPaths = [] }: BasicAuthConfig) {
  const expected = `${user}:${password}`;

  return (req: Req, res: Res, next: () => void): void => {
    if (publicPaths.includes(req.path)) return next();

    const header = req.headers.authorization;
    const value = Array.isArray(header) ? header[0] : header;

    if (value?.startsWith('Basic ')) {
      let decoded = '';
      try {
        decoded = Buffer.from(value.slice(6), 'base64').toString('utf8');
      } catch {
        decoded = '';
      }
      if (decoded && safeEqual(decoded, expected)) return next();
    }

    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="MoySklad Analytics", charset="UTF-8"');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Unauthorized');
  };
}

/**
 * Resolve credentials, refusing to run unguarded in production.
 * Returns null when auth is intentionally off (development only).
 */
export function resolveAuthConfig(logger: Logger): BasicAuthConfig | null {
  const user = process.env.DASHBOARD_USER?.trim();
  const password = process.env.DASHBOARD_PASSWORD?.trim();
  const isProduction = process.env.NODE_ENV === 'production';

  if (user && password) {
    if (password.length < 12) {
      throw new Error(
        `DASHBOARD_PASSWORD is ${password.length} characters. Use at least 12 — this single ` +
          'credential guards the whole account\'s financials. Generate one with: openssl rand -base64 24',
      );
    }
    return { user, password, publicPaths: ['/api/health'] };
  }

  if (isProduction) {
    throw new Error(
      'Refusing to start: DASHBOARD_USER and DASHBOARD_PASSWORD are required when NODE_ENV=production. ' +
        'This dashboard exposes revenue, cost prices, margins and the full customer list; serving it ' +
        'without authentication on a public host publishes them. Generate a password with: openssl rand -base64 24',
    );
  }

  logger.warn('No DASHBOARD_USER/DASHBOARD_PASSWORD set — running without auth (development only)');
  return null;
}

/**
 * Bearer-token guard for the MCP endpoint, mounted before Basic auth.
 *
 * MCP clients authenticate with an Authorization header they are configured
 * with once, so the endpoint gets its own token rather than the dashboard's
 * interactive credentials — revoking an AI integration must not force a
 * dashboard password change, and vice versa.
 *
 * This middleware fully owns MCP_PATH: it either ends the request (401) or
 * admits it, so Basic auth lists the path as public and never re-checks it.
 */
export const MCP_PATH = '/api/mcp';

export function createMcpAuth(
  token: string,
  opts: {
    /** Extra acceptor — OAuth access tokens issued by this server. */
    alsoAccept?: (value: string) => boolean;
  } = {},
) {
  return (req: Req, res: Res, next: () => void): void => {
    // Express also routes /api/mcp/ and /API/MCP here, so compare the path the way it does.
    if (req.path.toLowerCase().replace(/\/+$/, '') !== MCP_PATH) return next();

    const header = req.headers.authorization;
    const value = Array.isArray(header) ? header[0] : header;

    if (value?.startsWith('Bearer ')) {
      const bearer = value.slice(7).trim();
      if (safeEqual(bearer, token) || opts.alsoAccept?.(bearer)) return next();
    }

    // RFC 9728: the metadata pointer is how an MCP client learns, from this
    // very 401, where to register and start the OAuth flow.
    const hostHeader = req.headers.host;
    const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = String(Array.isArray(protoHeader) ? protoHeader[0] : (protoHeader ?? 'http')).split(',')[0];
    const metadata = `${proto}://${host ?? 'localhost'}/.well-known/oauth-protected-resource${MCP_PATH}`;

    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', `Bearer realm="MoySklad MCP", resource_metadata="${metadata}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end('Unauthorized: use "Authorization: Bearer <MCP_TOKEN>" or the OAuth flow this endpoint advertises');
  };
}

/**
 * Resolve the MCP token. Absent means the endpoint stays disabled (guarded by
 * whatever auth the rest of the app has) — MCP is opt-in, unlike the
 * dashboard, so a missing token is a configuration, not a failure.
 */
export function resolveMcpToken(logger: Logger): string | null {
  const token = process.env.MCP_TOKEN?.trim();
  if (!token) return null;

  if (token.length < 24) {
    throw new Error(
      `MCP_TOKEN is ${token.length} characters. Use at least 24 — it grants an external AI ` +
        "read access to the account's full financials. Generate one with: openssl rand -hex 32",
    );
  }

  logger.log(`MCP endpoint enabled at ${MCP_PATH} (Bearer token auth)`);
  return token;
}
