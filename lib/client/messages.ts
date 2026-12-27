// What a person reads when a call ends or fails. The SDK's errors carry a stable code, which says more than the sentence does.

export function describeEnd(state: 'completed' | 'failed' | 'busy' | 'noAnswer', error?: { code?: string }): string {
  switch (state) {
    case 'completed':
      return 'The call ended.';
    case 'busy':
      return 'Nobody is free to take the call right now. Try again in a few minutes.';
    case 'noAnswer':
      return 'Nobody picked up. Try again in a few minutes.';
    case 'failed':
      return error?.code === 'NETWORK' ? 'The connection was lost, so the call ended.' : 'The call could not be connected. Try again.';
  }
}

export const SESSION_ENDED = 'Your sign in has ended. Reload the page to sign in again.';

// `signedOut` is true when the sign in has ended (see `sessionEnded` in api.ts): the SDK hides why a token could not be fetched.
export function describeError(error: unknown, signedOut = false): string {
  if (signedOut) return SESSION_ENDED;
  const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : '';
  switch (code) {
    case 'MEDIA_PERMISSION_DENIED':
      return 'The browser has no access to the microphone. Allow it in the address bar and press the button again.';
    case 'CALL_IN_PROGRESS':
      return 'A call is already in progress.';
    case 'NETWORK':
      return 'The call service could not be reached. Check the connection and try again.';
    case 'TOKEN_INVALID':
      return 'The call service refused this session. Reload the page and try again.';
    case 'REGISTER_TIMEOUT':
      return 'The call service did not answer in time. Check the connection and try again.';
    case 'NOT_REGISTERED':
      return 'The phone is not ready yet. Press the button again.';
    default:
      return error instanceof Error && error.message ? error.message : 'The call could not be started.';
  }
}

export const formatDuration = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
