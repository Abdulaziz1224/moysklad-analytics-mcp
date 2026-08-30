import type { IncomingMessage, ServerResponse } from 'node:http';
import { safeEqual } from '../common/auth.middleware';
import {
  ACCESS_TTL,
  CODE_TTL,
  REFRESH_TTL,
  nowSeconds,
  pkceChallenge,
  randomId,
  sign,
  verify,
} from './tokens';

/**
 * OAuth 2.1 authorization server for the MCP endpoint, so the claude.ai /
 * ChatGPT mobile and web apps can connect with a normal "log in and approve"
 * flow instead of a pasted header (their connector UIs cannot send custom
 * headers at all).
 *
 * Implements what the MCP auth spec requires of a remote server:
 *   - RFC 9728 protected-resource metadata  (/.well-known/oauth-protected-resource)
 *   - RFC 8414 AS metadata                  (/.well-known/oauth-authorization-server)
 *   - RFC 7591 dynamic client registration  (POST /oauth/register)
 *   - authorization code + PKCE S256        (GET/POST /oauth/authorize, POST /oauth/token)
 *   - refresh tokens
 *
 * Written as one plain Express-style middleware with manual path matching:
 * these routes must live at the domain root (outside Nest's /api prefix),
 * must run before Basic auth and before the SPA fallback, and Express 5
 * wildcard patterns are exactly the trap main.ts already documents. Bodies
 * are read manually because Nest's body parser registers after bootstrap
 * middleware and never sees these requests.
 *
 * Everything is stateless (see tokens.ts) except single-use enforcement on
 * authorization codes. Login checks the dashboard credentials — one identity
 * for the human, however they arrive.
 */

interface Req extends IncomingMessage {
  path: string;
  method: string;
  query?: Record<string, unknown>;
  protocol?: string;
  headers: IncomingMessage['headers'];
}
type Res = ServerResponse;

export interface OAuthConfig {
  /** HMAC key for every issued artifact — MCP_TOKEN. */
  secret: string;
  /** Login credentials; null means the dashboard runs credential-less (dev). */
  user: string | null;
  password: string | null;
  /** Canonical public origin, e.g. https://stats.example.com. Derived per request when absent. */
  publicUrl?: string;
  /** Path of the protected resource. */
  resourcePath: string;
}

const AUTHORIZE = '/oauth/authorize';
const TOKEN = '/oauth/token';
const REGISTER = '/oauth/register';
const PRM = '/.well-known/oauth-protected-resource';
const ASM = '/.well-known/oauth-authorization-server';

/** Single-use codes: jti -> expiry (ms). Purged lazily; codes live 10 minutes. */
const usedCodes = new Map<string, number>();
function markUsed(jti: string, expMs: number): boolean {
  if (usedCodes.size > 500) {
    const now = Date.now();
    for (const [k, v] of usedCodes) if (v < now) usedCodes.delete(k);
  }
  if (usedCodes.has(jti)) return false;
  usedCodes.set(jti, expMs);
  return true;
}

/** Global failed-login throttle. Per-IP is pointless behind the proxy (every client is one IP). */
const failures: number[] = [];
function throttled(): boolean {
  const cutoff = Date.now() - 60_000;
  while (failures.length && failures[0] < cutoff) failures.shift();
  return failures.length >= 20;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function readBody(req: Req): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 100_000) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const type = String(req.headers['content-type'] ?? '');
  if (type.includes('application/json')) {
    const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = Array.isArray(v) ? JSON.stringify(v) : String(v ?? '');
    }
    // redirect_uris must survive as an array; keep the raw value too.
    (out as Record<string, unknown>).__json = parsed;
    return out;
  }
  return Object.fromEntries(new URLSearchParams(text));
}

function sendJson(res: Res, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function sendHtml(res: Res, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(html);
}

/** CORS for browser-based clients (MCP inspector); server-side clients ignore it. */
function cors(res: Res): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, MCP-Protocol-Version');
}

export function createOAuth(cfg: OAuthConfig) {
  const base = (req: Req): string => {
    if (cfg.publicUrl) return cfg.publicUrl.replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'http').split(',')[0];
    return `${proto}://${String(req.headers.host ?? 'localhost')}`;
  };

  const loginPage = (
    fields: Record<string, string>,
    clientName: string,
    error?: string,
  ): string => {
    const hidden = Object.entries(fields)
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
      .join('\n      ');
    return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MoySklad Analytics — вход</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f1115;color:#e6e8ee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
  .card{background:#181b22;border:1px solid #262b36;border-radius:12px;padding:32px;width:min(360px,90vw)}
  h1{font-size:18px;margin:0 0 4px}
  p{color:#9aa3b2;font-size:14px;margin:0 0 20px}
  label{display:block;font-size:13px;color:#9aa3b2;margin:12px 0 4px}
  input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #313848;background:#0f1115;color:#e6e8ee;font-size:15px}
  button{width:100%;margin-top:20px;padding:11px;border:0;border-radius:8px;background:#3b82f6;color:#fff;font-size:15px;cursor:pointer}
  .err{background:#3a1d24;border:1px solid #7f2f3f;color:#ffb4c0;border-radius:8px;padding:10px;font-size:13px;margin-bottom:8px}
</style></head><body>
  <form class="card" method="post" action="${AUTHORIZE}">
    <h1>MoySklad Analytics</h1>
    <p><b>${escapeHtml(clientName)}</b> запрашивает доступ к данным MoySklad (только чтение).</p>
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
    ${hidden}
    <label>Логин</label>
    <input type="text" name="username" autocomplete="username" autofocus required>
    <label>Пароль</label>
    <input type="password" name="password" autocomplete="current-password" required>
    <button type="submit">Войти и разрешить</button>
  </form>
</body></html>`;
  };

  /** Validate the authorize-request params against the signed client registration. */
  const checkAuthorizeParams = (
    q: Record<string, string>,
  ): { error: string } | { clientName: string } => {
    const client = verify(String(q.client_id ?? ''), cfg.secret);
    if (!client || client.t !== 'client') return { error: 'unknown client_id — register first (POST /oauth/register)' };
    const uris = Array.isArray(client.ru) ? (client.ru as string[]) : [];
    if (!q.redirect_uri || !uris.includes(q.redirect_uri)) return { error: 'redirect_uri is not registered for this client' };
    if (q.response_type !== 'code') return { error: 'response_type must be "code"' };
    if (!q.code_challenge || (q.code_challenge_method ?? 'S256') !== 'S256') {
      return { error: 'PKCE with S256 is required' };
    }
    return { clientName: typeof client.name === 'string' && client.name ? client.name : 'AI client' };
  };

  return async (req: Req, res: Res, next: () => void): Promise<void> => {
    const p = req.path;
    const isOAuthPath =
      p === AUTHORIZE || p === TOKEN || p === REGISTER || p.startsWith(PRM) || p.startsWith(ASM);
    if (!isOAuthPath) return next();

    cors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      // ── discovery ──────────────────────────────────────────────
      if (p.startsWith(PRM) && req.method === 'GET') {
        return sendJson(res, 200, {
          resource: `${base(req)}${cfg.resourcePath}`,
          authorization_servers: [base(req)],
          bearer_methods_supported: ['header'],
        });
      }
      if (p.startsWith(ASM) && req.method === 'GET') {
        const b = base(req);
        return sendJson(res, 200, {
          issuer: b,
          authorization_endpoint: `${b}${AUTHORIZE}`,
          token_endpoint: `${b}${TOKEN}`,
          registration_endpoint: `${b}${REGISTER}`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          scopes_supported: ['moysklad:read'],
        });
      }

      // ── dynamic client registration ────────────────────────────
      if (p === REGISTER && req.method === 'POST') {
        const body = await readBody(req);
        const json = (body as Record<string, unknown>).__json as Record<string, unknown> | undefined;
        const uris = Array.isArray(json?.redirect_uris) ? (json.redirect_uris as unknown[]).map(String) : [];
        const valid = uris.filter(
          (u) => /^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(u),
        );
        if (!valid.length) {
          return sendJson(res, 400, {
            error: 'invalid_client_metadata',
            error_description: 'redirect_uris must contain at least one https (or localhost) URL',
          });
        }
        const name = typeof json?.client_name === 'string' ? json.client_name.slice(0, 100) : '';
        const clientId = sign({ t: 'client', ru: valid, name, iat: nowSeconds() }, cfg.secret);
        return sendJson(res, 201, {
          client_id: clientId,
          client_id_issued_at: nowSeconds(),
          redirect_uris: valid,
          client_name: name || undefined,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        });
      }

      // ── authorization endpoint ─────────────────────────────────
      if (p === AUTHORIZE && (req.method === 'GET' || req.method === 'POST')) {
        if (!cfg.user || !cfg.password) {
          return sendHtml(res, 503, '<p>Login is not configured: set DASHBOARD_USER and DASHBOARD_PASSWORD.</p>');
        }

        const params =
          req.method === 'GET'
            ? Object.fromEntries(
                Object.entries((req.query ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
              )
            : await readBody(req);

        const oauthFields: Record<string, string> = {};
        for (const k of ['response_type', 'client_id', 'redirect_uri', 'state', 'scope', 'code_challenge', 'code_challenge_method', 'resource']) {
          if (params[k]) oauthFields[k] = params[k];
        }

        const check = checkAuthorizeParams(oauthFields);
        // Params are broken → tell the human, never redirect anywhere unverified.
        if ('error' in check) return sendHtml(res, 400, `<p>OAuth request invalid: ${escapeHtml(check.error)}</p>`);

        if (req.method === 'GET') return sendHtml(res, 200, loginPage(oauthFields, check.clientName));

        // POST — the login attempt.
        if (throttled()) {
          return sendHtml(res, 429, loginPage(oauthFields, check.clientName, 'Слишком много попыток. Подождите минуту.'));
        }
        const ok =
          safeEqual(params.username ?? '', cfg.user) && safeEqual(params.password ?? '', cfg.password);
        if (!ok) {
          failures.push(Date.now());
          await sleep(400);
          return sendHtml(res, 401, loginPage(oauthFields, check.clientName, 'Неверный логин или пароль.'));
        }

        const code = sign(
          {
            t: 'code',
            jti: randomId(),
            cid: oauthFields.client_id,
            ru: oauthFields.redirect_uri,
            ch: oauthFields.code_challenge,
            sub: cfg.user,
            exp: nowSeconds() + CODE_TTL,
          },
          cfg.secret,
        );
        const target = new URL(oauthFields.redirect_uri);
        target.searchParams.set('code', code);
        if (oauthFields.state) target.searchParams.set('state', oauthFields.state);
        res.statusCode = 302;
        res.setHeader('Location', target.toString());
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return;
      }

      // ── token endpoint ─────────────────────────────────────────
      if (p === TOKEN && req.method === 'POST') {
        const body = await readBody(req);
        const fail = (desc: string) =>
          sendJson(res, 400, { error: 'invalid_grant', error_description: desc });

        if (body.grant_type === 'authorization_code') {
          const code = verify(String(body.code ?? ''), cfg.secret);
          if (!code || code.t !== 'code') return fail('code is invalid or expired');
          if (body.client_id && body.client_id !== code.cid) return fail('client_id mismatch');
          if (body.redirect_uri && body.redirect_uri !== code.ru) return fail('redirect_uri mismatch');
          if (!body.code_verifier || pkceChallenge(body.code_verifier) !== code.ch) {
            return fail('PKCE verification failed');
          }
          if (!markUsed(String(code.jti), Number(code.exp) * 1000)) return fail('code already used');

          const sub = String(code.sub);
          const cid = String(code.cid);
          return sendJson(res, 200, {
            access_token: sign({ t: 'access', sub, cid, exp: nowSeconds() + ACCESS_TTL }, cfg.secret),
            token_type: 'Bearer',
            expires_in: ACCESS_TTL,
            refresh_token: sign({ t: 'refresh', sub, cid, exp: nowSeconds() + REFRESH_TTL }, cfg.secret),
            scope: 'moysklad:read',
          });
        }

        if (body.grant_type === 'refresh_token') {
          const rt = verify(String(body.refresh_token ?? ''), cfg.secret);
          if (!rt || rt.t !== 'refresh') return fail('refresh_token is invalid or expired');
          return sendJson(res, 200, {
            access_token: sign(
              { t: 'access', sub: String(rt.sub), cid: String(rt.cid), exp: nowSeconds() + ACCESS_TTL },
              cfg.secret,
            ),
            token_type: 'Bearer',
            expires_in: ACCESS_TTL,
            refresh_token: String(body.refresh_token),
            scope: 'moysklad:read',
          });
        }

        return sendJson(res, 400, {
          error: 'unsupported_grant_type',
          error_description: 'use authorization_code or refresh_token',
        });
      }

      res.statusCode = 405;
      res.setHeader('Allow', 'GET, POST');
      res.end();
    } catch (err) {
      sendJson(res, 400, {
        error: 'invalid_request',
        error_description: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

/** Is this bearer value an OAuth access token this server issued? */
export function isAccessToken(value: string, secret: string): boolean {
  const payload = verify(value, secret);
  return payload !== null && payload.t === 'access';
}
