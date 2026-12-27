'use client';

import { useActiveCall, useSentVoice } from '@sentdm/voice-client-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRoute, sessionEnded } from '../lib/client/api';
import { describeEnd, describeError, formatDuration } from '../lib/client/messages';
import { ensureMicrophone } from '../lib/client/microphone';
import { DEFAULT_REGISTER_TIMEOUT_MS, registerProgress, registerWithin, SLOW_AFTER_MS } from '../lib/client/register';
import { Pill } from './Pill';
import { RollButton } from './Roll';

export interface CallButtonProps {
  // The department id, as in DEPARTMENTS.
  department: string;
  // The name on the button, "Call <label>". Defaults to the department id.
  label?: string;
  // Called with true while a call is being set up or is live.
  onBusy?: (busy: boolean) => void;
  // Starts registering with Sent before the button is pressed. The button also does it at the first pointer or focus on it.
  warm?: boolean;
  // How long to wait for the browser to register with Sent, in milliseconds.
  timeoutMs?: number;
}

// The call button. Put it inside a `SentVoiceProvider` whose token provider asks your server for a token for this department. It asks the app whom to dial
// (POST /api/route), places the call, and shows ringing, connected, mute and hang up, and a sentence when something goes wrong.
export function CallButton({ department, label: given, onBusy = () => undefined, warm: warmed = false, timeoutMs = DEFAULT_REGISTER_TIMEOUT_MS }: CallButtonProps) {
  const label = given ?? department;
  const [touched, setTouched] = useState(false);
  const warm = warmed || touched;
  const { client, state, register } = useSentVoice();
  const { call, state: callState, isMuted, mute, hangup, duration } = useActiveCall();
  const [starting, setStarting] = useState(false);
  const callRef = useRef<HTMLButtonElement>(null);
  const hangupRef = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  const [notice, setNotice] = useState('');
  const [secure, setSecure] = useState(true);
  useEffect(() => setSecure(window.isSecureContext), []);

  // Registers once. A second caller joins the registration that is running, so the early start and the button press never register twice.
  const [waited, setWaited] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const ensureRegistered = useCallback(async () => {
    if (!client || client.state === 'registered') return;
    const started = Date.now();
    setWaited(0);
    const ticker = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 1000);
    try {
      await registerWithin(register, timeoutMs);
    } finally {
      clearInterval(ticker);
      setWaited(null);
    }
  }, [client, register, timeoutMs]);

  // The first touch of the card is a user gesture, which Firefox and Safari need before they show the notification prompt that registering asks for.
  // A short pause first, so that a person who is only looking through the departments does not start a registration for each one.
  useEffect(() => {
    if (!warm || !client || client.state !== 'unregistered') return;
    const timer = setTimeout(() => ensureRegistered().catch(() => undefined), 600);
    return () => clearTimeout(timer);
  }, [warm, client, ensureRegistered]);

  async function place() {
    if (!client) return;
    pressed.current = true;
    setNotice('');
    setFailed(false);
    setStarting(true);
    try {
      await ensureRegistered();
      // The app says whom to dial: an agent who is up, or the team address when nobody is. Sent rings the user that is dialed.
      // The microphone first: choosing an agent counts as a ring, and a call that cannot start must not use up that agent's turn.
      await ensureMicrophone();
      const { to } = await fetchRoute(department);
      const placed = await client.connect({ to });
      placed.on('disconnected', ({ state: endState, error }) => setNotice(describeEnd(endState, error)));
    } catch (err) {
      setNotice(describeError(err, sessionEnded()));
      setFailed(true);
    } finally {
      setStarting(false);
    }
  }

  const live = call !== null;

  // The department cannot change while a call is being set up or is live: the provider is keyed by department, so a change would drop the call.
  useEffect(() => {
    onBusy(starting || live);
  }, [starting, live, onBusy]);

  // The button that was pressed is replaced by others, which would drop keyboard focus to the top of the page. Focus follows the call: to Hang up when
  // the call starts, and back to the call button when it ends or could not start.
  useEffect(() => {
    if (!pressed.current) return;
    if (live) hangupRef.current?.focus();
    else if (!starting) {
      callRef.current?.focus();
      pressed.current = false;
    }
  }, [live, starting]);

  let status = '';
  if (starting && !live) status = waited !== null && waited * 1000 >= SLOW_AFTER_MS ? registerProgress(waited, 'Connecting to the call service') : 'Getting ready to call.';
  else if (live && (callState === 'initiated' || callState === 'ringing' || callState === 'answered')) status = `Calling ${label}. Waiting for someone to pick up.`;
  else if (live && callState === 'connected') status = `Connected to ${label}. ${formatDuration(duration)}`;
  else if (live && callState === 'reconnecting') status = 'The connection dropped. Trying to bring it back.';
  else status = notice;
  const tone = live && callState === 'connected' ? 'good' : live ? 'info' : notice ? 'warn' : '';

  return (
    <div className="stack" data-voice-state={state} onPointerEnter={() => setTouched(true)} onFocusCapture={() => setTouched(true)}>
      {!secure ? (
        <div className="error-note" role="alert">
          <strong>This page is not secure</strong>
          <span>The browser hides the microphone. Open it over https, or from localhost.</span>
        </div>
      ) : null}
      {live ? (
        <div className="live">
          <div className="live-head">
            <Pill text={callState === 'connected' ? 'Connected' : 'Calling'} tone={tone} />
            <span className="muted">{label}</span>
            {callState === 'connected' ? <span className="timer">{formatDuration(duration)}</span> : null}
          </div>
          <div className="call-actions">
            <button type="button" className="btn btn-ghost" aria-pressed={isMuted} onClick={() => mute()}>
              {isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button ref={hangupRef} type="button" className="btn btn-danger-solid" onClick={() => void hangup()}>
              Hang up
            </button>
          </div>
        </div>
      ) : (
        <div className="call-actions">
          <RollButton ref={callRef} className="btn-primary btn-lg" text={`Call ${label}`} onClick={() => void place()} disabled={starting || !client} />
        </div>
      )}
      <p role="status" aria-live="polite" className="status-line" data-testid="call-status">
        {status}
      </p>
      {failed && !live && !starting ? <div><RollButton text="Try again" className="btn-ghost" onClick={() => void place()} /></div> : null}
      {!live && !starting && waited !== null && waited * 1000 >= SLOW_AFTER_MS ? <p className="muted" data-testid="voice-state">{registerProgress(waited, 'Connecting to the call service in the background')}</p> : null}
      {!live && !starting && waited === null && state === 'registered' ? <p className="muted" data-testid="voice-state">Ready to call.</p> : null}
    </div>
  );
}
