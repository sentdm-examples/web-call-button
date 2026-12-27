// A stand in for @sentdm/voice-client that talks to the offline mock of Sent (scripts/mock-sent.ts) instead of the calling network.
// next.config.ts swaps it in for the package only when the app is built with VOICE_MODE=mock, which is what `npm run demo` and the
// browser tests do. The app imports the package as usual and never knows the difference.
//
// What is real here: the Call and CallInvite classes (taken from the package, so their states and events behave as published), the
// error classes, the token provider loop, and the microphone: connect() and accept() open it with getUserMedia, so a refused or missing
// microphone fails the way it does in production. What is simulated: the registration, the signalling and the audio path. Nothing
// leaves the machine, no sound crosses a network, and no phone rings.
import { MediaPermissionError, NetworkError, NotRegisteredError, SentVoiceError, TokenInvalidError, TypedEmitter } from '@sentdm/voice-client-core';
import { Call, type CallState } from '../../node_modules/@sentdm/voice-client/call.mjs';
import { CallInvite } from '../../node_modules/@sentdm/voice-client/invite.mjs';

type Address = { kind: 'user'; identity: string } | { kind: 'number'; number: string } | { kind: 'conference'; name: string };
type ClientState = 'unregistered' | 'registering' | 'registered' | 'offline' | 'destroyed';

interface Options {
  tokenProvider: () => Promise<string>;
  baseURL?: string | undefined;
  registerRetries?: number | undefined;
  audio?: { inputDeviceId?: string | undefined; outputDeviceId?: string | undefined } | undefined;
}

interface Events {
  registering: () => void;
  registered: () => void;
  unregistered: () => void;
  incomingCall: (invite: CallInvite) => void;
  activeCallChanged: (call: Call | null) => void;
  offline: (reason: SentVoiceError) => void;
  tokenWillExpire: (info: { expiresAt: number }) => void;
  error: (error: SentVoiceError) => void;
}

class Audio extends TypedEmitter<{ deviceChanged: () => void }> {
  constructor() {
    super();
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.emit('deviceChanged'));
  }
  private async list(kind: MediaDeviceKind): Promise<MediaDeviceInfo[]> {
    return ((await navigator.mediaDevices?.enumerateDevices?.()) ?? []).filter((d) => d.kind === kind);
  }
  inputDevices = () => this.list('audioinput');
  outputDevices = () => this.list('audiooutput');
  async setInputDevice(_deviceId: string): Promise<void> {}
  async setOutputDevice(_deviceId: string): Promise<void> {}
}

interface Leg {
  call: Call;
  push: (state: Exclude<CallState, 'initiated'>, error?: SentVoiceError) => void;
  stream: MediaStream | null;
  muted: boolean;
}

const ADDRESS = /^(\+[1-9]\d{6,14}|[A-Za-z0-9_-]{1,200})$/;

async function engine<T>(base: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch {
    throw new NetworkError({ message: 'Could not reach the mock of Sent.' });
  }
  return { status: response.status, body: (await response.json().catch(() => ({}))) as T };
}

export class SentVoice extends TypedEmitter<Events> {
  static readonly version = '0.3.0-mock';
  readonly audio = new Audio();
  readonly #options: Options;
  readonly #base: string;
  #state: ClientState = 'unregistered';
  #identity: string | undefined;
  #number: string | undefined;
  #instance: string | undefined;
  #source: EventSource | undefined;
  #refresh: ReturnType<typeof setTimeout> | undefined;
  readonly #legs = new Map<string, Leg>();
  #active: Call | null = null;

  constructor(options: Options) {
    super();
    this.#options = options;
    // The offline mock of Sent. A host app sets NEXT_PUBLIC_MOCK_VOICE_URL at build time, the demo passes `baseURL`.
    this.#base = options.baseURL ?? process.env.NEXT_PUBLIC_MOCK_VOICE_URL ?? 'http://127.0.0.1:4010';
  }

  get state(): ClientState {
    return this.#state;
  }
  get identity(): string | undefined {
    return this.#identity;
  }
  get number(): string | undefined {
    return this.#number;
  }
  get calls(): Call[] {
    return [...this.#legs.values()].map((leg) => leg.call);
  }
  get activeCall(): Call | null {
    return this.#active;
  }
  get isBusy(): boolean {
    return this.#active !== null;
  }

  #setState(state: ClientState) {
    this.#state = state;
  }

  #registering: Promise<void> | undefined;

  // A second call while the first is running joins it, as the package does.
  async register(): Promise<void> {
    if (this.#state === 'destroyed') throw new NotRegisteredError({ message: 'The client was destroyed.' });
    if (this.#state === 'registered') return;
    if (this.#registering) return this.#registering;
    this.#setState('registering');
    this.emit('registering');
    this.#registering = (async () => {
      try {
        await this.#exchange();
      } catch (err) {
        this.#setState('unregistered');
        this.emit('unregistered');
        throw err;
      } finally {
        this.#registering = undefined;
      }
      this.#setState('registered');
      this.emit('registered');
    })();
    return this.#registering;
  }

  async #exchange(): Promise<void> {
    const retries = this.#options.registerRetries ?? 2;
    let token = '';
    for (let attempt = 0; ; attempt++) {
      try {
        token = await this.#options.tokenProvider();
        break;
      } catch (err) {
        if (attempt >= retries) throw new NetworkError({ message: err instanceof Error ? err.message : 'The token provider failed.' });
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
    const registered = await engine<{ instance?: string; identity?: string; number?: string; expiresAt?: string }>(this.#base, '/engine/register', { token, ...(this.#instance ? { instance: this.#instance } : {}) });
    if (registered.status === 401 || !registered.body.instance) throw new TokenInvalidError({ message: 'Sent refused the token.' });
    this.#instance = registered.body.instance;
    this.#identity = registered.body.identity;
    this.#number = registered.body.number;
    this.#open();
    const expiresAt = Date.parse(registered.body.expiresAt ?? '');
    if (Number.isFinite(expiresAt)) {
      const lifetime = expiresAt - Date.now();
      clearTimeout(this.#refresh);
      this.#refresh = setTimeout(() => void this.#renew(expiresAt), Math.max(1000, lifetime * 0.8));
    }
  }

  async #renew(expiresAt: number) {
    if (this.#state !== 'registered') return;
    this.emit('tokenWillExpire', { expiresAt });
    try {
      await this.#exchange();
    } catch {
      this.emit('error', new NetworkError({ message: 'The token could not be refreshed.' }));
    }
  }

  #open() {
    if (this.#source) return;
    const source = new EventSource(`${this.#base}/engine/events/${this.#instance}`);
    this.#source = source;
    source.addEventListener('invite', (event) => this.#onInvite(JSON.parse((event as MessageEvent<string>).data) as { callId: string; from: Address; to: Address }));
    source.addEventListener('state', (event) => this.#onState(JSON.parse((event as MessageEvent<string>).data) as { callId: string; state: Exclude<CallState, 'initiated'>; error?: string }));
  }

  // The mock can end a call (busy, rejected) in the few milliseconds between creating it and answering the request that placed it, so the state can arrive on the
  // event stream before the call is tracked here. It is kept and applied once the call exists, instead of being dropped, which left the page on "Calling".
  readonly #early = new Map<string, { state: Exclude<CallState, 'initiated'>; error?: SentVoiceError }[]>();

  #onState({ callId, state, error }: { callId: string; state: Exclude<CallState, 'initiated'>; error?: string }) {
    const failure = error ? new SentVoiceError({ code: 'CALL_FAILED', category: 'signaling', retriable: false, message: error }) : undefined;
    const leg = this.#legs.get(callId);
    if (!leg) {
      this.#early.set(callId, [...(this.#early.get(callId) ?? []), { state, ...(failure ? { error: failure } : {}) }]);
      return;
    }
    leg.push(state, failure);
  }

  #track(id: string, direction: 'inbound' | 'outbound', from: Address, to: Address): Leg {
    let push: Leg['push'] = () => {};
    const leg: Leg = { call: undefined as unknown as Call, push: (s, e) => push(s, e), stream: null, muted: false };
    const provider = {
      hangup: async () => void (await engine(this.#base, `/engine/calls/${id}/hangup`, { instance: this.#instance })),
      mute: (muted: boolean) => {
        leg.muted = muted;
        for (const track of leg.stream?.getAudioTracks() ?? []) track.enabled = !muted;
      },
      sendDigits: () => {},
      getStats: async () => ({ jitter: 1, packetLoss: 0, rtt: 20 }),
      onUpdate: (listener: (state: Exclude<CallState, 'initiated'>, error?: SentVoiceError) => void) => {
        push = listener;
      },
      onQualityWarning: () => {},
    };
    leg.call = new Call(id, direction, from, to, provider);
    leg.call.on('disconnected', () => {
      for (const track of leg.stream?.getTracks() ?? []) track.stop();
      this.#legs.delete(id);
      if (this.#active === leg.call) {
        this.#active = null;
        this.emit('activeCallChanged', null);
      }
    });
    this.#legs.set(id, leg);
    if (direction === 'outbound') {
      this.#active = leg.call;
      this.emit('activeCallChanged', leg.call);
    }
    return leg;
  }

  #onInvite({ callId, from, to }: { callId: string; from: Address; to: Address }) {
    const leg = this.#track(callId, 'inbound', from, to);
    const invite = new CallInvite(leg.call, {
      answer: async () => {
        try {
          leg.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          throw new MediaPermissionError({ message: 'Microphone permission was denied.' });
        }
        await engine(this.#base, `/engine/calls/${callId}/answer`, { instance: this.#instance });
      },
      reject: async () => void (await engine(this.#base, `/engine/calls/${callId}/reject`, { instance: this.#instance })),
      // The call becomes the active one when it is answered. While it rings it is an invite only, as in the package.
      accepted: () => {
        this.#active = leg.call;
        this.emit('activeCallChanged', leg.call);
      },
    });
    this.emit('incomingCall', invite);
  }

  async connect({ to }: { to: string }): Promise<Call> {
    if (this.#state !== 'registered' || !this.#instance) throw new NotRegisteredError({ message: 'Register before placing a call.' });
    if (!ADDRESS.test(to)) throw new SentVoiceError({ code: 'INVALID_ADDRESS', category: 'validation', retriable: false, message: 'The address is not a phone number in E.164 form or an identity.' });
    if (this.#active) throw new SentVoiceError({ code: 'CALL_IN_PROGRESS', category: 'validation', retriable: false, message: 'A call is already in progress.' });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new MediaPermissionError({ message: 'Microphone permission was denied.' });
    }
    const placed = await engine<{ callId?: string }>(this.#base, '/engine/calls', { instance: this.#instance, to });
    if (!placed.body.callId) {
      for (const track of stream.getTracks()) track.stop();
      throw new SentVoiceError({ code: 'CALL_FAILED', category: 'signaling', retriable: false, message: 'The call could not be set up.' });
    }
    const target: Address = to.startsWith('+') ? { kind: 'number', number: to } : { kind: 'user', identity: to };
    const leg = this.#track(placed.body.callId, 'outbound', { kind: 'user', identity: this.#identity ?? '' }, target);
    leg.stream = stream;
    const early = this.#early.get(placed.body.callId);
    this.#early.delete(placed.body.callId);
    // After the caller has the call in hand and has attached its listeners.
    if (early) {
      setTimeout(() => {
        for (const entry of early) leg.push(entry.state, entry.error);
      }, 0);
    }
    return leg.call;
  }

  async joinConference(_params: { name: string }): Promise<Call> {
    throw new SentVoiceError({ code: 'CAPABILITY_UNSUPPORTED', category: 'capability', retriable: false, message: 'The mock does not support rooms.' });
  }

  async unregister(): Promise<void> {
    clearTimeout(this.#refresh);
    this.#source?.close();
    this.#source = undefined;
    if (this.#instance) await engine(this.#base, '/engine/unregister', { instance: this.#instance }).catch(() => undefined);
    if (this.#state !== 'destroyed') {
      this.#setState('unregistered');
      this.emit('unregistered');
    }
  }

  async destroy(): Promise<void> {
    for (const leg of [...this.#legs.values()]) await leg.call.hangup().catch(() => undefined);
    await this.unregister();
    this.#instance = undefined;
    this.#setState('destroyed');
  }
}

export default SentVoice;
