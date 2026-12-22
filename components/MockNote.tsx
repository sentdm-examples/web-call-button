import type { ReactNode } from 'react';

// The footer line of the offline build. It sits below the first screen, so the pages read as the product and not as a test.
export function mockNote(mode: 'live' | 'mock', users: string[] = []): ReactNode {
  if (mode !== 'mock') return null;
  return (
    <>
      <span>Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.</span>
      {users.length > 0 ? <span> Users: {users.join(', ')}. The passphrase is printed in the terminal that started the app.</span> : null}
    </>
  );
}
