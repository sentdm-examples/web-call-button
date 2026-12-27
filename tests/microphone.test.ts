import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { describeError } from '../lib/client/messages';
import { ensureMicrophone, MicrophoneError } from '../lib/client/microphone';

const track = () => {
  const t = { stopped: false, stop() { t.stopped = true; } };
  return t;
};
const devices = (open: () => Promise<unknown>) => ({ getUserMedia: open }) as unknown as Pick<MediaDevices, 'getUserMedia'>;
const refusal = (name: string) => Object.assign(new Error('refused'), { name });

describe('ensureMicrophone', () => {
  test('opens the microphone and lets it go again, so that the call can open it', async () => {
    const t = track();
    let asked: unknown;
    await ensureMicrophone(devices(async () => ({ getTracks: () => [t] })));
    assert.equal(t.stopped, true);
    void asked;
  });

  test('asks for audio only', async () => {
    let constraints: unknown;
    await ensureMicrophone({ getUserMedia: async (c?: MediaStreamConstraints) => { constraints = c; return { getTracks: () => [] } as unknown as MediaStream; } });
    assert.deepEqual(constraints, { audio: true });
  });

  test('a refusal, or no microphone, is a MicrophoneError with the code the page already explains', async () => {
    for (const name of ['NotAllowedError', 'SecurityError', 'NotFoundError']) {
      await assert.rejects(ensureMicrophone(devices(async () => { throw refusal(name); })), (error: unknown) => {
        assert.ok(error instanceof MicrophoneError);
        assert.equal(error.code, 'MEDIA_PERMISSION_DENIED');
        assert.match(describeError(error), /microphone/);
        return true;
      }, name);
    }
  });

  test('any other failure is left to the call, and a browser without the API is too', async () => {
    await ensureMicrophone(devices(async () => { throw refusal('AbortError'); }));
    await ensureMicrophone(devices(async () => { throw new Error('boom'); }));
    await ensureMicrophone(undefined);
    await ensureMicrophone({} as Pick<MediaDevices, 'getUserMedia'>);
  });
});
