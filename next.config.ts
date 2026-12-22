import type { NextConfig } from 'next';

// VOICE_MODE=mock at build time swaps the browser SDK for lib/sim/voice-client.ts, which talks to the offline mock of Sent.
// A normal build uses the real package.
const mock = process.env.VOICE_MODE === 'mock';

const config: NextConfig = {
  // The Docker image runs the standalone server. The offline demo build is started with `next start`, which does not work with it.
  ...(mock ? {} : { output: 'standalone' as const }),
  // The server render of a client component resolves its imports, and pubnub's Node entry (a dependency of the SDK) pulls in
  // packages that cannot be bundled. Its browser build is what runs on the page.
  turbopack: {
    root: process.cwd(),
    resolveAlias: { pubnub: 'pubnub/dist/web/pubnub.min.js', ...(mock ? { '@sentdm/voice-client': './lib/sim/voice-client.ts' } : {}) },
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // The page places calls from the browser, so the microphone is allowed for this site only. Camera and location stay off.
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
