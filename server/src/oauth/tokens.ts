import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Stateless signed blobs for the OAuth flow — authorization codes, access and
 * refresh tokens, and client registrations all travel as
 * `v1.<base64url(json)>.<base64url(hmac-sha256)>`.
 *
 * Stateless because this server has no database: an in-memory store would log
 * every connected AI out at each deploy, and mobile connectors re-prompt badly.
 * The HMAC key is MCP_TOKEN, so rotating the static token also revokes every
 * OAuth grant — one credential to burn when an integration must die.
 *
 * The only state kept anyway is the used-authorization-code set (single-use is
 * a spec MUST); codes live 10 minutes, so losing that set on restart is a
 * 10-minute replay window for an attacker who already captured a code in
 * flight — accepted.
 */

export interface TokenPayload {
  /** code | access | refresh | client */
  t: string;
  /** unix seconds; absent on client registrations, which do not expire */
  exp?: number;
  [key: string]: unknown;
}

const b64u = (buf: Buffer): string => buf.toString('base64url');

const mac = (secret: string, data: string): Buffer =>
  createHmac('sha256', secret).update(data).digest();

export function sign(payload: TokenPayload, secret: string): string {
  const body = b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `v1.${body}.${b64u(mac(secret, body))}`;
}

export function verify(token: string, secret: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  let given: Buffer;
  try {
    given = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  const expected = mac(secret, parts[1]);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as TokenPayload;
  } catch {
    return null;
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null;
  return payload;
}

/** RFC 7636 S256: base64url(sha256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return b64u(createHash('sha256').update(verifier, 'utf8').digest());
}

export const randomId = (): string => b64u(randomBytes(16));

/** Lifetimes, in seconds. */
export const CODE_TTL = 10 * 60;
export const ACCESS_TTL = 30 * 24 * 3600;
export const REFRESH_TTL = 180 * 24 * 3600;

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
