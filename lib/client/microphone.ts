// Asks the browser for the microphone and lets it go again. The call button does this before it asks the app whom to dial, because the choice of an agent
// counts as a ring: a person who refuses the microphone, or has none, must not use up the turn of an agent who was never called. `client.connect` opens the
// microphone itself, and the browser answers that second request from the permission just given.
//
// The name of the error of a browser that cannot give the microphone differs by engine, so any failure of the request stops the call here, with the code the
// SDK gives for it: `connect` would fail on the same microphone.

export class MicrophoneError extends Error {
  readonly code = 'MEDIA_PERMISSION_DENIED';
  constructor() {
    super('The browser has no access to the microphone.');
    this.name = 'MicrophoneError';
  }
}

export async function ensureMicrophone(devices: Pick<MediaDevices, 'getUserMedia'> | undefined = globalThis.navigator?.mediaDevices): Promise<void> {
  if (!devices?.getUserMedia) return;
  let stream: MediaStream;
  try {
    stream = await devices.getUserMedia({ audio: true });
  } catch {
    throw new MicrophoneError();
  }
  for (const track of stream.getTracks()) track.stop();
}
