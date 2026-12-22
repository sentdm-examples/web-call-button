import { randomInt } from 'node:crypto';
import { type APIRequestContext, expect, type PlaywrightWorkerArgs } from '@playwright/test';
import { authFile, BASE_URL, PASSPHRASE, type UserId } from './env';

type Playwright = PlaywrightWorkerArgs['playwright'];

// The app limits sign ins to 10 a minute for one address and user. Every sign in of the suite comes from an address of its own, so that
// tests running together do not use up each other's attempts. The app reads the first x-forwarded-for entry as the address.
export const freshAddress = () => `10.${randomInt(1, 250)}.${randomInt(0, 250)}.${randomInt(1, 250)}`;

export interface Answer<T = unknown> {
  status: number;
  body: T;
  text: string;
  headers: Record<string, string>;
}

// The JSON API of the app as one signed in person, or as nobody.
export class AppApi {
  constructor(readonly request: APIRequestContext) {}

  static async anonymous(playwright: Playwright, headers: Record<string, string> = {}): Promise<AppApi> {
    return new AppApi(await playwright.request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: headers }));
  }

  static async fromFile(playwright: Playwright, user: UserId): Promise<AppApi> {
    return new AppApi(await playwright.request.newContext({ baseURL: BASE_URL, storageState: authFile(user) }));
  }

  static async signIn(playwright: Playwright, user: UserId, passphrase = PASSPHRASE): Promise<AppApi> {
    const api = await AppApi.anonymous(playwright, { 'x-forwarded-for': freshAddress() });
    const answer = await api.send('POST', '/api/session', { userId: user, passphrase });
    expect(answer.status, `signing in as ${user}`).toBe(200);
    return api;
  }

  async send<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'DELETE', path: string, data?: unknown, headers: Record<string, string> = {}): Promise<Answer<T>> {
    const response = await this.request.fetch(path, { method, ...(method === 'GET' || data === undefined ? {} : { data }), headers, maxRedirects: 0, failOnStatusCode: false });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text === '' ? null : JSON.parse(text);
    } catch {
      // Not JSON, as the token route answers: keep the text.
    }
    return { status: response.status(), body: body as T, text, headers: response.headers() };
  }

  get = <T = Record<string, unknown>>(path: string) => this.send<T>('GET', path);
  post = <T = Record<string, unknown>>(path: string, data: unknown = {}, headers?: Record<string, string>) => this.send<T>('POST', path, data, headers);
  delete = <T = Record<string, unknown>>(path: string, headers?: Record<string, string>) => this.send<T>('DELETE', path, undefined, headers);

  // The text of the voice token the server mints for this person. A customer names the department, an agent gets their own.
  async voiceToken(department?: string): Promise<string> {
    const answer = await this.post('/api/voice-token', department ? { department } : {});
    expect(answer.status, `the voice token for ${department ?? 'an agent'}: ${answer.text}`).toBe(200);
    return answer.text;
  }

  dispose = () => this.request.dispose();
}
