import { AppApi } from './api';
import { AGENTS } from './env';
import { mock } from './mock';
import { test as base } from './test';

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
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect } from './test';
