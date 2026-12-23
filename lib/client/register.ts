// Registering the browser with Sent can take a long time. In a real run on 2026-12-22 the SDK needed 36 seconds in an automated Chrome window: the token
// exchange and the first requests to Sent's calling network took 3 seconds, and the rest went to the push subscription that the SDK sets up for incoming
// calls. The page therefore does not hang on a silent "getting ready": it registers early, shows how long it has waited, and gives up with a sentence.

export const DEFAULT_REGISTER_TIMEOUT_MS = 60_000;
// After this many milliseconds the page says that registering is slow, so a person knows the page has not frozen.
export const SLOW_AFTER_MS = 4000;

export class RegisterTimeoutError extends Error {
  readonly code = 'REGISTER_TIMEOUT';
  constructor(readonly seconds: number) {
    super(`The call service did not answer within ${seconds} seconds.`);
    this.name = 'RegisterTimeoutError';
  }
}

// Runs `register` and rejects with a RegisterTimeoutError when it has not finished after `ms`. The registration itself is not cancelled: the SDK
// goes on, and a second call to `register()` joins it.
export function registerWithin(register: () => Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RegisterTimeoutError(Math.round(ms / 1000))), ms);
    register().then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function registerProgress(seconds: number, what: string): string {
  return `${what}. This is taking longer than usual, ${seconds} seconds so far. Sent's call service can need half a minute the first time.`;
}
