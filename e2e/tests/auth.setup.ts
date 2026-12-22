import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { AppApi } from '../support/api';
import { authFile, USERS } from '../support/env';
import { test as setup } from '../support/test';

// One signed in session for each demo user, made through the sign in API and saved for the other projects.
for (const user of USERS) {
  setup(`sign in as ${user}`, async ({ playwright }) => {
    mkdirSync(dirname(authFile(user)), { recursive: true });
    const api = await AppApi.signIn(playwright, user);
    await api.request.storageState({ path: authFile(user) });
    await api.dispose();
  });
}
