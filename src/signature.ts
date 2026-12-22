import { createHmac, timingSafeEqual } from 'node:crypto';

export const REPLAY_WINDOW_SECONDS = 300;
const MAX_CANDIDATES = 10;

export interface SignatureHeaders {
  signedId: string;
  timestamp: string;
  signature: string;
}

const read = (headers: Headers, name: string) => headers.get(name)?.trim() ?? '';

// The headers of a question Sent posts to a voice number's callback URL.
export function callbackHeaders(headers: Headers): SignatureHeaders | null {
  const found = { signedId: read(headers, 'x-webhook-id'), timestamp: read(headers, 'x-webhook-timestamp'), signature: read(headers, 'x-webhook-signature') };
  return found.signedId && found.timestamp && found.signature ? found : null;
}

const keyOf = (secret: string): Buffer => Buffer.from(secret.replace(/^whsec_/, ''), 'base64');

// HMAC-SHA256 over `{id}.{timestamp}.{raw body}` with the base64 decoded secret, as `v1,{base64}`.
export function signPayload(rawBody: Buffer | string, signedId: string, timestamp: string, secret: string): string {
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return `v1,${createHmac('sha256', keyOf(secret)).update(`${signedId}.${timestamp}.`).update(body).digest('base64')}`;
}

// True when one of the space separated `v1,` signatures matches and the timestamp is within five minutes of the clock.
// The body is hashed as the bytes that arrived, never re-serialized.
export function verifySignature(rawBody: Buffer, headers: SignatureHeaders, secret: string, nowSeconds = Date.now() / 1000): boolean {
  if (secret === '' || !headers.signedId || !headers.timestamp || !headers.signature) return false;
  if (!/^\d{1,12}$/.test(headers.timestamp)) return false;
  if (Math.abs(nowSeconds - Number(headers.timestamp)) > REPLAY_WINDOW_SECONDS) return false;
  const expected = Buffer.from(signPayload(rawBody, headers.signedId, headers.timestamp, secret));
  let matched = false;
  for (const candidate of headers.signature.trim().split(/\s+/).slice(0, MAX_CANDIDATES)) {
    const received = Buffer.from(candidate);
    if (received.length === expected.length && timingSafeEqual(received, expected)) matched = true;
  }
  return matched;
}
