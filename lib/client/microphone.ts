// Asks the browser for the microphone and lets it go again. The call button does this before it asks the app whom to dial, because the choice of an agent
// counts as a ring: a person who refuses the microphone, or has none, must not use up the turn of an agent who was never called. `client.connect` opens the
// microphone itself, and the browser answers that second request from the permission just given.
//
// Only an answer that says the microphone cannot be used stops the call, as the code the SDK gives for it. Any other failure is left to `connect`.

export class MicrophoneError extends Error {
  readonly code = 'MEDIA_PERMISSION_DENIED';
  constructor() {
    super('The browser has no access to the microphone.');
    this.name = 'MicrophoneError';
  }
}

const REFUSED = new Set(['NotAllowedError', 'SecurityError', 'NotFoundError', 'PermissionDeniedError', 'DevicesNotFoundError']);

export async function ensureMicrophone(devices: Pick<MediaDevices, 'getUserMedia'> | undefined = globalThis.navigator?.mediaDevices): Promise<void> {
  if (!devices?.getUserMedia) return;
  let stream: MediaStream;
  try {
    stream = await devices.getUserMedia({ audio: true });
  } catch (error) {
    if (error instanceof Error && REFUSED.has(error.name)) throw new MicrophoneError();
    return;
  }
  for (const track of stream.getTracks()) track.stop();
}
