// Calls to the app's own routes from the browser. Every route answers JSON, except the token route, which answers the token as text.

export interface Department {
  id: string;
  label: string;
  online: number;
  fallback: boolean;
}

export interface ActivityEntry {
  at: number;
  callId: string;
  department: string;
  direction: 'inbound' | 'outbound';
  outcome: 'agent' | 'fallback' | 'rejected';
  detail: string;
}

async function failure(response: Response): Promise<Error> {
  const body: unknown = await response.json().catch(() => ({}));
  const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string' ? body.error : `The request failed (${response.status}).`;
  return new Error(message);
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function signIn(userId: string, passphrase: string): Promise<void> {
  const response = await post('/api/session', { userId, passphrase });
  if (!response.ok) throw await failure(response);
}

export async function signOut(): Promise<void> {
  await fetch('/api/session', { method: 'DELETE', cache: 'no-store' });
}

export async function fetchDepartments(): Promise<Department[]> {
  const response = await fetch('/api/departments', { cache: 'no-store' });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { departments: Department[] }).departments;
}

// The SDK calls this for every token: at register and again before each one expires. It has to return the token as Sent minted it.
export async function fetchVoiceToken(department?: string): Promise<string> {
  const response = await post('/api/voice-token', department ? { department } : {});
  if (!response.ok) throw await failure(response);
  return response.text();
}

// Who to dial for a department: the identity of an agent who is up, or the team address when nobody is. Sent rings the user that is dialed.
export async function fetchRoute(department: string): Promise<{ to: string; agent: boolean }> {
  const response = await post('/api/route', { department });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as { to: string; agent: boolean };
}

export async function sendHeartbeat(): Promise<void> {
  const response = await post('/api/presence', {});
  if (!response.ok) throw await failure(response);
}

export async function sendOffline(): Promise<void> {
  await fetch('/api/presence', { method: 'DELETE', cache: 'no-store', keepalive: true });
}

export async function fetchActivity(): Promise<ActivityEntry[]> {
  const response = await fetch('/api/activity', { cache: 'no-store' });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { entries: ActivityEntry[] }).entries;
}
