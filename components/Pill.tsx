export type Tone = '' | 'good' | 'warn' | 'bad' | 'info';

export function Pill({ text, tone = '' }: { text: string; tone?: Tone }) {
  return <span className={`pill ${tone}`.trim()}>{text}</span>;
}
