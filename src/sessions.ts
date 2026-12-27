import { createHmac, timingSafeEqual } from 'node:crypto';

// The signed in user is a cookie: base64url(JSON) + "." + HMAC-SHA256. This is the stand in for the session of the app that hosts
// the button. A real app replaces `readSession` in src/handlers.ts with its own, and keeps the rest.

export const SESSION_COOKIE = 'wcb_session';
export const SESSION_SECONDS = 8 * 3600;

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url');
const mac = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest();

export function signSession(userId: string, secret: string, nowMs: number): string {
  const payload = b64(JSON.stringify({ u: userId, exp: Math.floor(nowMs / 1000) + SESSION_SECONDS }));
  return `${payload}.${b64(mac(payload, secret))}`;
}

export function verifySession(value: string | undefined, secret: string, nowMs: number): string | null {
  if (!value) return null;
  const [payload, signature, ...rest] = value.split('.');
  if (!payload || !signature || rest.length > 0) return null;
  const expected = mac(payload, secret);
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; exp?: unknown };
    if (typeof data.u !== 'string' || typeof data.exp !== 'number' || data.exp * 1000 < nowMs) return null;
    return data.u;
  } catch {
    return null;
  }
}

export function readCookie(header: string | null, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) {
      // A cookie that is not valid percent encoding is no session. It must not fail the request.
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function sessionCookie(value: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
}

export const clearedSessionCookie = (secure: boolean): string => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
