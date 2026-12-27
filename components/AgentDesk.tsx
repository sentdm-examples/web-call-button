'use client';

import { SentVoiceProvider, useActiveCall, useIncomingCall, useSentVoice } from '@sentdm/voice-client-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ActivityEntry, fetchActivity, fetchVoiceToken, sendHeartbeat, sendOffline, sessionEnded } from '../lib/client/api';
import { describeEnd, describeError, formatDuration, SESSION_ENDED } from '../lib/client/messages';
import { DEFAULT_REGISTER_TIMEOUT_MS, registerProgress, registerWithin, SLOW_AFTER_MS } from '../lib/client/register';
import { Section } from './Layout';
import { Pill } from './Pill';
import { RollButton } from './Roll';

const HEARTBEAT_MS = 8000;

// An agent's desk. "Go online" registers the browser with Sent under the agent's identity, bound to the department's number, and
// starts telling the server that the agent is there. The callback rings an agent who is online before it rings the fallback phone.
export function AgentDesk({ department, label, voiceBaseUrl = null, registerTimeoutMs = DEFAULT_REGISTER_TIMEOUT_MS }: { department: string; label: string; voiceBaseUrl?: string | null; registerTimeoutMs?: number }) {
  const tokenProvider = useCallback(() => fetchVoiceToken(), []);
  return (
    <SentVoiceProvider tokenProvider={tokenProvider} autoRegister={false} {...(voiceBaseUrl ? { baseURL: voiceBaseUrl } : {})}>
      <Desk department={department} label={label} timeoutMs={registerTimeoutMs} />
    </SentVoiceProvider>
  );
}

function Desk({ department, label, timeoutMs }: { department: string; label: string; timeoutMs: number }) {
  const { state, register, unregister } = useSentVoice();
  const invite = useIncomingCall();
  const { call, state: callState, isMuted, mute, hangup, duration } = useActiveCall();
  const [notice, setNotice] = useState('');
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [working, setWorking] = useState(false);
  const [waited, setWaited] = useState<number | null>(null);
  const online = state === 'registered';
  const onlineRef = useRef<HTMLButtonElement>(null);
  const offlineRef = useRef<HTMLButtonElement>(null);
  const hangupRef = useRef<HTMLButtonElement>(null);
  const acted = useRef(false);

  // A registration that finished after the timeout still counts: the desk is online, so the old error goes.
  useEffect(() => {
    if (online) setNotice('');
  }, [online]);

  // While registered, the server hears from this desk every few seconds. It forgets an agent after 25 seconds of silence.
  useEffect(() => {
    if (!online) return;
    // A heartbeat that fails because the sign in ended says so: the server forgets this desk after 25 seconds, and calls go to the fallback phone.
    const beat = () =>
      void sendHeartbeat().catch(() => {
        if (sessionEnded()) setNotice(SESSION_ENDED);
      });
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [online]);

  useEffect(() => {
    const load = () => void fetchActivity().then(setActivity, () => undefined);
    load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, []);

  // Leaving the page, by navigation or by closing the tab, tells the server at once, so the next call does not ring a desk that is gone.
  useEffect(() => {
    const leave = () => void sendOffline();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);

  // The button that was pressed is replaced by another one, which would drop keyboard focus to the top of the page. After the agent acts, focus goes
  // to the button that now does the next thing: Hang up during a call, else Go offline when online, else Go online.
  useEffect(() => {
    if (!acted.current || working) return;
    if (call) hangupRef.current?.focus();
    else if (online) offlineRef.current?.focus();
    else onlineRef.current?.focus();
  }, [online, call, working]);

  async function goOnline() {
    acted.current = true;
    setWorking(true);
    setNotice('');
    const started = Date.now();
    setWaited(0);
    const ticker = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 1000);
    try {
      await registerWithin(register, timeoutMs);
    } catch (err) {
      setNotice(describeError(err, sessionEnded()));
    } finally {
      clearInterval(ticker);
      setWaited(null);
      setWorking(false);
    }
  }

  async function goOffline() {
    acted.current = true;
    setWorking(true);
    // The server is told first: the SDK's unregister() waits for a push call that can take as long as registering, and a call in that time would ring a desk that is gone.
    await sendOffline();
    await unregister();
    setWorking(false);
  }

  async function answer() {
    if (!invite) return;
    acted.current = true;
    setNotice('');
    try {
      const accepted = await invite.accept();
      accepted.on('disconnected', ({ state: endState, error }) => setNotice(describeEnd(endState, error)));
    } catch (err) {
      setNotice(describeError(err, sessionEnded()));
    }
  }

  return (
    <>
      <Section id="desk" title={`${label} desk`} hint="Go online to take calls in this browser. With nobody online, calls to this department ring the fallback phone.">
        <div className="stack">
          <div className="call-actions">
            <Pill text={online ? 'Online' : 'Offline'} tone={online ? 'good' : ''} />
            <p className="muted" data-testid="desk-state" role="status">
              {online ? 'You are online. Calls to this department ring here first.' : 'You are offline. Calls to this department go to the fallback phone.'}
            </p>
          </div>
          {online ? (
            <div>
              <RollButton ref={offlineRef} text="Go offline" className="btn-ghost" onClick={() => void goOffline()} disabled={working || call !== null} />
            </div>
          ) : (
            <div>
              <RollButton ref={onlineRef} text="Go online" className="btn-primary" onClick={() => void goOnline()} disabled={working} />
            </div>
          )}
          {invite && !call ? (
            <div className="incoming" role="alert">
              <strong>Incoming call for {label}</strong>
              <div className="call-actions">
                <button type="button" className="btn btn-primary" onClick={() => void answer()}>
                  Answer
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void invite.reject()}>
                  Decline
                </button>
              </div>
            </div>
          ) : null}
          {call ? (
            <div className="live">
              <div className="live-head">
                <Pill text={callState === 'connected' ? 'On a call' : 'Connecting'} tone={callState === 'connected' ? 'good' : 'info'} />
                <span data-testid="desk-call" role="status" className="timer">
                  {callState === 'connected' ? `On a call. ${formatDuration(duration)}` : 'Connecting the call.'}
                </span>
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
          ) : null}
          <p role="status" className="status-line" data-testid="desk-notice">
            {waited !== null && waited * 1000 >= SLOW_AFTER_MS ? registerProgress(waited, 'Going online') : notice}
          </p>
        </div>
      </Section>
      <Section id="activity" title="How the last calls were routed" hint="Newest first. The list holds no phone number and no name.">
        {activity.length === 0 ? (
          <div className="empty">
            <strong>No calls yet</strong>
            <span>No call has reached {department} yet.</span>
          </div>
        ) : (
          <ul className="routes" data-testid="activity">
            {activity.slice(0, 8).map((entry) => (
              <li key={entry.callId} className="route">
                <Pill text={entry.outcome === 'agent' ? 'Agent' : entry.outcome === 'fallback' ? 'Fallback phone' : 'Turned away'} tone={entry.outcome === 'agent' ? 'good' : entry.outcome === 'fallback' ? 'info' : 'warn'} />
                <span>{entry.detail}</span>
                <span className="when">{new Date(entry.at).toLocaleTimeString('en-US', { hour12: false })}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
