import { cookies } from 'next/headers';
import type { AppUser } from './config';
import { getRuntime } from './runtime';

// The signed in user of a server rendered page, or null.
export async function currentUser(): Promise<AppUser | null> {
  const { app } = getRuntime();
  const jar = await cookies();
  const request = new Request('http://localhost/', { headers: { cookie: jar.toString() } });
  return app.readSession(request);
}
