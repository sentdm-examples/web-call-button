'use client';

import { type HTMLInputTypeAttribute, useId, useState } from 'react';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  error?: string | undefined;
  hint?: string;
  type?: HTMLInputTypeAttribute;
  autoComplete?: string;
  reveal?: boolean;
}

export function TextField({ label, value, onChange, name, error, hint, type = 'text', autoComplete, reveal = false }: Props) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const input = (
    <input
      id={id}
      name={name}
      type={reveal && shown ? 'text' : type}
      value={value}
      autoComplete={autoComplete}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      spellCheck={false}
      autoCapitalize="off"
      required
      onChange={(event) => onChange(event.target.value)}
    />
  );
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {reveal ? (
        <span className="password-field">
          {input}
          <button type="button" className="reveal" aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => setShown((v) => !v)}>
            {shown ? 'Hide' : 'Show'}
          </button>
        </span>
      ) : (
        input
      )}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
