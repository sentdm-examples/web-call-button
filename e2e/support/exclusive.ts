import { AppApi } from './api';
import { AGENTS } from './env';
import { mock } from './mock';
import { expect, test as base } from './test';

// The test of the exclusive project. Before each test, every agent is offline and the mock holds no call, question, number dialed, token count
// or phone behavior, so the test starts from the state the demo has when it opens. The exclusive project runs one test at a time.
export const test = base.extend<{ world: undefined }>({
  world: [
    async ({ playwright }, use) => {
      for (const agent of AGENTS) {
        const api = await AppApi.fromFile(playwright, agent);
        await api.delete('/api/presence');
        await api.dispose();
      }
      await mock.reset();
      // The browsers of the test before this one are closed, but an engine may take a moment to close their event streams, and the mock rings an instance
      // while its stream is open. The test starts when no browser is registered, so a call cannot reach one that is gone.
      await expect.poll(async () => (await mock.state()).instances.filter((instance) => instance.online).length, { timeout: 30_000, message: 'browsers of the test before still registered at the mock' }).toBe(0);
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect } from './test';
