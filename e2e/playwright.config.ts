import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, MOCK_PORT } from './support/env';

// The suite drives the offline demo (npm run demo:production): the app built with VOICE_MODE=mock and the mock of Sent, on fixed ports. In the browser the
// SDK is a simulation (lib/sim/voice-client.ts) that opens the microphone for real and talks to the mock. No account, no key, no real call and no phone.
//
// Chrome runs everything, with Chrome's fake microphone: the permission is granted and the browser opens a generated tone, so a simulated call really
// asks for, uses and releases a microphone track. Firefox and WebKit run a smoke subset only (E2E_GROUP=engines).
//
// Projects:
//   chromium    Desktop Chrome. Tests that share nothing, so they run in parallel. None of them places a call or changes who is online.
//   phone       Chrome at 390 by 844 with touch. Runs after chromium, because its call tests use the same departments.
//   exclusive   The tests that change what every other test sees: they put agents online, set the behavior of the simulated phones, reset the
//               mock and place calls. One worker, one test at a time, after the projects above.
//   firefox, webkit, webkit-iphone   the smoke subset, only with E2E_GROUP=engines.

const slow = Number(process.env.E2E_SLOW ?? 0);
// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// E2E_GROUP=engines runs only the smoke subset on Firefox, WebKit and WebKit with an iPhone 13 profile (npx playwright install firefox webkit).
// It is not part of the default. CI runs the default group and the engines group as two jobs, each with an app of its own.
const GROUP = process.env.E2E_GROUP ?? 'all';
const ci = Boolean(process.env.CI);

const fakeMicrophone = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
const FIREFOX_MICROPHONE = { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true };
const chrome = { slowMo: slow, args: fakeMicrophone };
const microphone = { permissions: ['microphone'] };

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: true,
  forbidOnly: ci,
  // Only the Chrome group retries, once on CI. The Firefox, WebKit and smoke groups do not: a test that fails there fails the job, so a flake cannot hide.
  retries: ci && GROUP === 'all' ? 1 : 0,
  workers: ci ? 3 : undefined,
  reporter: ci ? [['github'], ['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]] : [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000 * factor,
    navigationTimeout: 30_000 * factor,
  },
  // E2E_NO_SERVER=1 runs against a demo that is already up on the fixed ports, to save the build while writing tests.
  webServer: process.env.E2E_NO_SERVER
    ? undefined
    : {
        command: 'npm run demo:production',
        cwd: '..',
        env: { DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) },
        wait: { stdout: /The demo is running\./ },
        timeout: 5 * 60_000,
        reuseExistingServer: false,
        stdout: 'pipe',
        stderr: 'pipe',
        gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    ...(GROUP === 'engines'
      ? [
          // Firefox gets its fake microphone from preferences. WebKit has none, so its smoke tests stop before a call is placed (see engines.smoke.spec.ts).
          // WebKit with an iPhone 13 profile approximates Safari on iOS. It is not a real iPhone.
          { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { slowMo: slow, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } } }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit', use: { ...devices['Desktop Safari'], launchOptions: { slowMo: slow } }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit-iphone', use: { ...devices['iPhone 13'], launchOptions: { slowMo: slow } }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
        ]
      : GROUP === 'firefox'
        ? [
            // The whole suite on Firefox, with its fake microphone from the preferences. Firefox cannot emulate a phone, so the phone specs stay on Chrome and WebKit.
            { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { slowMo: slow, firefoxUserPrefs: FIREFOX_MICROPHONE } }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/, /\.smoke\.spec\.ts/], dependencies: ['setup'] },
            { name: 'firefox-exclusive', use: { ...devices['Desktop Firefox'], launchOptions: { slowMo: slow, firefoxUserPrefs: FIREFOX_MICROPHONE } }, testMatch: /\.exclusive\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: ['firefox'] },
          ]
        : GROUP === 'webkit'
          ? [
              // The whole suite on WebKit and the phone specs on WebKit with an iPhone 13 profile. WebKit has no fake microphone: support/test.ts gives the page a generated stream.
              { name: 'webkit', use: { ...devices['Desktop Safari'], launchOptions: { slowMo: slow } }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/, /\.smoke\.spec\.ts/], dependencies: ['setup'] },
              { name: 'webkit-iphone', use: { ...devices['iPhone 13'], launchOptions: { slowMo: slow } }, testMatch: /\.phone\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: ['webkit'] },
              { name: 'webkit-exclusive', use: { ...devices['Desktop Safari'], launchOptions: { slowMo: slow } }, testMatch: /\.exclusive\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: ['webkit-iphone'] },
            ]
          : [
              { name: 'chromium', use: { ...devices['Desktop Chrome'], ...microphone, launchOptions: chrome }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/, /\.smoke\.spec\.ts/], dependencies: ['setup'] },
              { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, ...microphone, launchOptions: chrome }, testMatch: /\.phone\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: ['chromium'] },
              { name: 'exclusive', use: { ...devices['Desktop Chrome'], ...microphone, launchOptions: chrome }, testMatch: /\.exclusive\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: ['phone'] },
            ]),
  ],
});
