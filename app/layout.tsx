import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import './globals.css';

const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%23000'/%3E%3Cpath d='M9 8h4l2 5-2.5 1.5a11 11 0 0 0 5 5L19 17l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 7 10a2 2 0 0 1 2-2z' stroke='%23fdfcfc' stroke-width='2' fill='none' stroke-linejoin='round'/%3E%3C/svg%3E";

export const metadata: Metadata = {
  title: { default: 'Web call button on Sent', template: '%s | Web call button on Sent' },
  description: 'Call a department from the browser. A voice token comes from the server and the callback routes the call to an agent or a fallback phone.',
  icons: { icon: ICON },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  preload('/fonts/inter-latin-wght-normal.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
