import { type Config, loadConfig } from './config';
import { type App, createApp } from './handlers';
import { Presence } from './presence';
import { PostgresState } from './postgres-state';
import { MemoryState } from './state';
import { createTokenMinter } from './sent';

// One app per server process, built from the environment on first use. A route reads it through `getApp()`.
interface Runtime {
  app: App;
  config: Config;
}

const globalRuntime = globalThis as typeof globalThis & { __webCallButton?: Runtime };

export function getRuntime(): Runtime {
  if (!globalRuntime.__webCallButton) {
    const config = loadConfig(process.env);
    const minter = createTokenMinter({
      apiKey: config.apiKey,
      profileId: config.profileId,
      sandbox: config.sandbox,
      // The SDK reads SENT_BASE_URL itself. In mock mode the token endpoint talks to the offline stand in.
      ...(process.env.SENT_BASE_URL ? { baseURL: process.env.SENT_BASE_URL } : {}),
    });
    // Postgres when DATABASE_URL is set, which several instances and Vercel need. Otherwise the memory of this process.
    const state = config.databaseUrl ? PostgresState.connect(config.databaseUrl, config.presenceTtlSeconds, config.databasePoolMax) : new MemoryState(new Presence(config.presenceTtlSeconds));
    const app = createApp({ config, minter, state, now: () => Date.now() });
    globalRuntime.__webCallButton = { app, config };
  }
  return globalRuntime.__webCallButton;
}

export const getApp = (): App => getRuntime().app;
