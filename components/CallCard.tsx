'use client';

import { SentVoiceProvider } from '@sentdm/voice-client-react';
import { useCallback, useEffect, useState } from 'react';
import { type Department, fetchDepartments, fetchVoiceToken } from '../lib/client/api';
import { CallButton } from './CallButton';
import { Section } from './Layout';
import { Pill } from './Pill';

// The call card of the demo page. The customer picks a department and presses the button. The page asks its own server for a voice token bound to
// that department's number, registers the browser with Sent through the SDK, and places a call to the department's team address.
// Sent asks the callback what to do, and the callback rings an agent who is online, else the department's fallback phone.
export function CallCard({ departments: initial, voiceBaseUrl, registerTimeoutMs }: { departments: Department[]; voiceBaseUrl: string | null; registerTimeoutMs: number }) {
  const [departments, setDepartments] = useState(initial);
  const [department, setDepartment] = useState(initial[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  // Registering can take half a minute (see lib/client/register.ts), so it starts at the first touch of the card, which is a user gesture, and is
  // usually done when the button is pressed.
  const [warm, setWarm] = useState(false);

  // Who is online changes while the page is open.
  useEffect(() => {
    const timer = setInterval(() => void fetchDepartments().then(setDepartments, () => undefined), 5000);
    return () => clearInterval(timer);
  }, []);

  const chosen = departments.find((d) => d.id === department);
  const tokenProvider = useCallback(() => fetchVoiceToken(department), [department]);

  return (
    <Section id="call" title="Talk to a person" hint="Pick who you need. The call starts in this page, so you need a microphone and no phone number.">
      <div className="stack" onPointerDownCapture={() => setWarm(true)} onKeyDownCapture={() => setWarm(true)}>
        <fieldset disabled={busy}>
          <legend>Who do you need?</legend>
          <div className="options">
            {departments.map((d) => (
              <label key={d.id} className="option">
                <input type="radio" name="department" value={d.id} checked={d.id === department} onChange={() => setDepartment(d.id)} />
                <strong>{d.label}</strong>
                <span className="sub">{d.online > 0 ? `${d.online} online now` : d.fallback ? 'Rings the team phone' : 'Closed right now'}</span>
                <Pill text={d.online > 0 ? 'Agent online' : d.fallback ? 'Phone' : 'Closed'} tone={d.online > 0 ? 'good' : d.fallback ? 'info' : 'warn'} />
              </label>
            ))}
          </div>
        </fieldset>
        {/* A new client per department: the provider reads its options once, and the token binds the browser to one number. */}
        <SentVoiceProvider key={department} tokenProvider={tokenProvider} autoRegister={false} {...(voiceBaseUrl ? { baseURL: voiceBaseUrl } : {})}>
          <CallButton department={department} label={chosen?.label ?? ''} onBusy={setBusy} warm={warm} timeoutMs={registerTimeoutMs} />
        </SentVoiceProvider>
      </div>
    </Section>
  );
}
