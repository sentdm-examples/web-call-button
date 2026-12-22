'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { signOut } from '../lib/client/api';
import { RollButton } from './Roll';

interface ShellProps {
  business: string;
  tag?: string;
  // A quiet line in the footer, below the first screen. The offline demo uses it to say what it runs on.
  note?: ReactNode;
  user?: { name: string; role: string } | undefined;
  children: ReactNode;
}

export function Shell({ business, tag, note, user, children }: ShellProps) {
  const router = useRouter();
  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="logo" aria-hidden="true">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
              </svg>
            </span>
            <a href="/">{business}</a>
            {tag && <span className="tag">{tag}</span>}
          </div>
          {user ? (
            <div className="top-actions">
              <span className="who">
                {user.name}, {user.role}
              </span>
              <RollButton
                text="Sign out"
                className="btn-ghost btn-sm"
                onClick={async () => {
                  await signOut();
                  router.replace('/sign-in');
                  router.refresh();
                }}
              />
            </div>
          ) : null}
        </div>
      </header>
      <main id="main" className="frame">
        {children}
      </main>
      {note ? <footer className="page-foot">{note}</footer> : null}
    </div>
  );
}
