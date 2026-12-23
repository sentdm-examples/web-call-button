import SentDm from '@sentdm/sentdm';

// The only file that imports the Sent SDK. The token endpoint talks to Sent through the `TokenMinter` interface, so a test can
// replace it. The key never leaves the server.

export interface MintedToken {
  token: string;
  identity: string;
  number: string;
  expiresAt: string;
}

export interface TokenMinter {
  mint(input: { identity: string; number: string; ttlSeconds: number }): Promise<MintedToken>;
}

export class MintError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'MintError';
    this.status = status;
    this.code = code;
  }
}

export function createTokenMinter(options: { apiKey: string; profileId: string | null; sandbox: boolean; baseURL?: string }): TokenMinter {
  const client = new SentDm({ apiKey: options.apiKey, maxRetries: 1, timeout: 10_000, ...(options.baseURL ? { baseURL: options.baseURL } : {}) });
  return {
    async mint({ identity, number, ttlSeconds }) {
      try {
        const response = await client.voice.tokens.create({
          identity,
          number,
          ttl: ttlSeconds,
          ...(options.sandbox ? { sandbox: true } : {}),
          ...(options.profileId ? { 'x-profile-id': options.profileId } : {}),
        });
        const data = response.data;
        if (!data?.token) throw new MintError('Sent answered without a voice token.');
        return { token: data.token, identity: data.identity ?? identity, number: data.number ?? number, expiresAt: data.expires_at ?? '' };
      } catch (err) {
        if (err instanceof MintError) throw err;
        if (err instanceof SentDm.APIError) {
          const body = (err.error ?? {}) as { error?: { code?: string; message?: string } };
          throw new MintError(body.error?.message ?? err.message, typeof err.status === 'number' ? err.status : undefined, body.error?.code);
        }
        throw new MintError('Sent could not be reached.');
      }
    },
  };
}

// What the setup script reads and changes on a voice number. It never leaves `number` out of a create request, because that would
// buy a new number.
export interface NumberState {
  number: string;
  status: string;
  callbackUrl: string | null;
  routesTo: string;
}

export interface NumberAdmin {
  read(number: string): Promise<NumberState>;
  // Turns voice on for a number the account holds. The response carries the callback secret, shown once.
  enable(number: string, callbackUrl: string): Promise<NumberState & { callbackSecret: string | null }>;
  setCallback(number: string, callbackUrl: string): Promise<NumberState>;
  test(number: string): Promise<{ outcome: string; detail: string }>;
}

const stateOf = (n: { number?: string; status?: string; callback_url?: string | null; routes_to?: string }, fallback: string): NumberState => ({
  number: n.number ?? fallback,
  status: n.status ?? 'UNKNOWN',
  callbackUrl: n.callback_url ?? null,
  routesTo: n.routes_to ?? 'none',
});

export function createNumberAdmin(options: { apiKey: string; profileId: string | null; baseURL?: string }): NumberAdmin {
  const client = new SentDm({ apiKey: options.apiKey, maxRetries: 1, timeout: 20_000, ...(options.baseURL ? { baseURL: options.baseURL } : {}) });
  const scope = options.profileId ? { 'x-profile-id': options.profileId } : {};
  const wrap = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (err instanceof SentDm.APIError) {
        const body = (err.error ?? {}) as { error?: { code?: string; message?: string } };
        throw new MintError(body.error?.message ?? err.message, typeof err.status === 'number' ? err.status : undefined, body.error?.code);
      }
      throw err;
    }
  };
  return {
    read: (number) => wrap(async () => stateOf((await client.channels.voice.retrieve(number, scope)).data ?? {}, number)),
    enable: (number, callbackUrl) =>
      wrap(async () => {
        const data = (await client.channels.voice.create({ number, callback_url: callbackUrl, ...scope })).data ?? {};
        return { ...stateOf(data, number), callbackSecret: data.callback_secret ?? null };
      }),
    setCallback: (number, callbackUrl) => wrap(async () => stateOf((await client.channels.voice.update(number, { callback_url: callbackUrl, ...scope })).data ?? {}, number)),
    test: (number) =>
      wrap(async () => {
        const result = (await client.channels.voice.test(number, { ...scope })).data ?? {};
        return { outcome: result.outcome ?? 'unknown', detail: result.error?.message ?? '' };
      }),
  };
}
