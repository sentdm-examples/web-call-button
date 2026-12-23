import { ConfigError } from './config';
import type { App } from './handlers';
import { getApp } from './runtime';

type Pick = (app: App) => (req: Request) => Response | Promise<Response>;

// Wraps a handler of `createApp` as a route handler. A missing or wrong setting answers 500 with the sentence that names it,
// and any other failure answers 500 without details.
export const handle =
  (pick: Pick) =>
  async (req: Request): Promise<Response> => {
    try {
      return await pick(getApp())(req);
    } catch (err) {
      if (err instanceof ConfigError) return Response.json({ error: err.message }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
      console.error('Request failed', err instanceof Error ? err.message : err);
      return Response.json({ error: 'Something went wrong.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
  };

type Verb = 'GET' | 'POST' | 'DELETE';

// The JSON routes of the app, by the first segment after /api/. One catch all route file serves them all, so a host app adds a single file.
const API: Record<string, Partial<Record<Verb, Pick>>> = {
  session: { GET: (app) => (req) => app.me(req), POST: (app) => (req) => app.signIn(req), DELETE: (app) => (req) => app.signOut(req) },
  'voice-token': { POST: (app) => (req) => app.voiceToken(req) },
  route: { POST: (app) => (req) => app.route(req) },
  departments: { GET: (app) => (req) => app.departments(req) },
  presence: { POST: (app) => (req) => app.heartbeat(req), DELETE: (app) => (req) => app.heartbeat(req) },
  activity: { GET: (app) => (req) => app.activity(req) },
};

export const API_ROUTES = Object.keys(API);

const notFound = () => Response.json({ error: 'Not found.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });

// The handlers for `app/api/[...path]/route.ts`: `export const { GET, POST, DELETE } = apiRoute();`
export function apiRoute(): Record<Verb, (req: Request) => Promise<Response>> {
  const run = (verb: Verb) => async (req: Request): Promise<Response> => {
    const name = new URL(req.url).pathname.replace(/^\/api\//, '').split('/')[0] ?? '';
    const pick = Object.hasOwn(API, name) ? API[name]?.[verb] : undefined;
    return pick ? handle(pick)(req) : notFound();
  };
  return { GET: run('GET'), POST: run('POST'), DELETE: run('DELETE') };
}

// The handler for `app/voice/callback/route.ts`: `export const { POST } = callbackRoute();`
export const callbackRoute = (): { POST: (req: Request) => Promise<Response> } => ({ POST: handle((app) => (req) => app.callback(req)) });
