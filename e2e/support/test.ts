import { type APIRequestContext, type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { AppApi, freshAddress } from './api';
import { AGENTS, authFile, BASE_URL, MOCK_URL, type UserId } from './env';

export interface Session {
  user: UserId | null;
  context: BrowserContext;
  page: Page;
  // The same cookies as the page, for calls to the app's API.
  request: APIRequestContext;
}

// What a page may do without failing the test: nothing. A console error, an uncaught error, a request of the app or of the mock that fails, and an
// answer of 400 or more all count. A test that causes one on purpose says so with `allow`, naming the entry it expects.
export interface Problems {
  allow(pattern: RegExp): void;
  list(): string[];
  // Stops recording. The contexts are closed after this, and closing cancels the requests that are still open.
  seal(): void;
}

function watch(page: Page, found: string[], sealed: () => boolean) {
  const record = (entry: string) => {
    if (!sealed()) found.push(entry);
  };
  page.on('console', (message) => {
    // The browser also logs every 4xx answer of a fetch as an error. The response listener below decides which answers matter.
    if (message.type() === 'error' && !/^Failed to load resource/.test(message.text())) record(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => record(`uncaught error: ${error.message}`));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== BASE_URL && url.origin !== MOCK_URL) return;
    if (response.status() >= 400) record(`HTTP ${response.status()} ${response.request().method()} ${url.pathname}`);
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    // A navigation or a stream that the page itself cancels is not a failure.
    if ((url.origin === BASE_URL || url.origin === MOCK_URL) && !/ERR_ABORTED|NS_ERROR_ABORT|cancelled|aborted/i.test(request.failure()?.errorText ?? '')) record(`request failed ${url.pathname}: ${request.failure()?.errorText}`);
  });
}

// WebKit has no fake microphone. The whole WebKit suite (E2E_GROUP=webkit) gives the page a generated stream so that calls can be placed. The smoke subset does
// not: there WebKit is the browser that refuses the microphone, and a test checks the message.
const generatedMicrophone = (browserName: string): boolean => browserName === 'webkit' && process.env.E2E_GROUP === 'webkit';

// Records every stream the page gets from getUserMedia, so a test can look at the fake microphone track the simulated call really opened.
// It passes the call through to the browser unchanged.
declare global {
  interface Window {
    __streams: MediaStream[];
    __statusLog: string[];
  }
}

const RECORD_STREAMS = (synthetic: boolean) => {
  window.__streams = [];
  if (synthetic) {
    // WebKit has no fake microphone: the page gets a stream from an oscillator, so a simulated call can open and release a real audio track.
    const generate = async () => {
      const context = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      const oscillator = context.createOscillator();
      const destination = context.createMediaStreamDestination();
      oscillator.connect(destination);
      oscillator.start();
      return destination.stream;
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: generate, enumerateDevices: async () => [], addEventListener() {}, removeEventListener() {} }, configurable: true });
  }
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const original = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints) => {
    const stream = await original(constraints);
    window.__streams.push(stream);
    return stream;
  };
};

interface Fixtures {
  problems: Problems;
  // A browser signed in as one of the demo users, from the sessions the setup project saved.
  as: (user: UserId) => Promise<Session>;
  // A browser that is signed out, watched like the others.
  fresh: () => Promise<Session>;
  // The API as nobody.
  anon: AppApi;
}

export const test = base.extend<Fixtures>({
  problems: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first argument, and this one needs none
    async ({}, use) => {
      const allowed: RegExp[] = [];
      const found: string[] = [];
      let sealed = false;
      const problems: Problems & { found: string[]; isSealed: () => boolean } = {
        allow: (pattern) => void allowed.push(pattern),
        list: () => found.filter((entry) => !allowed.some((pattern) => pattern.test(entry))),
        seal: () => void (sealed = true),
        found,
        isSealed: () => sealed,
      };
      await use(problems);
      expect(problems.list(), 'console errors, uncaught errors, failed requests and error answers the pages produced').toEqual([]);
    },
    { auto: true },
  ],

  as: async ({ browser, browserName, playwright, problems, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, permissions, colorScheme }, use) => {
    const opened: Session[] = [];
    const { found, isSealed } = problems as unknown as { found: string[]; isSealed: () => boolean };
    await use(async (user) => {
      const context = await browser.newContext({ baseURL: BASE_URL, storageState: authFile(user), viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme, ...(permissions ? { permissions } : {}) });
      await context.addInitScript(RECORD_STREAMS, generatedMicrophone(browserName));
      context.on('page', (created) => watch(created, found, isSealed));
      const page = await context.newPage();
      const session = { user, context, page, request: context.request };
      opened.push(session);
      return session;
    });
    problems.seal();
    // A closed tab runs no React cleanup, so an agent who is still online is taken offline here and stays out of the next test. The browsers are closed first:
    // a page that is still open can send a heartbeat after the agent was taken offline and put the agent back for up to 25 seconds.
    for (const session of opened) await session.context.close();
    for (const session of opened) {
      if (!session.user || !(AGENTS as readonly string[]).includes(session.user)) continue;
      const api = await AppApi.fromFile(playwright, session.user);
      await api.delete('/api/presence').catch(() => undefined);
      await api.dispose();
    }
  },

  fresh: async ({ browser, browserName, problems, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, permissions, colorScheme }, use) => {
    const contexts: BrowserContext[] = [];
    const { found, isSealed } = problems as unknown as { found: string[]; isSealed: () => boolean };
    await use(async () => {
      const context = await browser.newContext({ baseURL: BASE_URL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme, ...(permissions ? { permissions } : {}) });
      await context.addInitScript(RECORD_STREAMS, generatedMicrophone(browserName));
      // Sign ins from this browser come from an address of their own, so that the sign in limit of one test does not reach another.
      await context.route('**/api/session', (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': freshAddress() } }));
      contexts.push(context);
      context.on('page', (created) => watch(created, found, isSealed));
      const page = await context.newPage();
      return { user: null, context, page, request: context.request };
    });
    problems.seal();
    for (const context of contexts) await context.close();
  },

  anon: async ({ playwright }, use) => {
    const api = await AppApi.anonymous(playwright);
    await use(api);
    await api.dispose();
  },
});

export { expect };
