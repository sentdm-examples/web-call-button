import { type ButtonHTMLAttributes, type CSSProperties, forwardRef } from 'react';

function Roll({ text }: { text: string }) {
  return (
    <span className="roll" aria-hidden="true">
      {[...text].map((char, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: characters repeat and the list never reorders
        <span key={i} className="c" data-c={char} style={{ '--i': i } as CSSProperties}>
          {char}
        </span>
      ))}
    </span>
  );
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { text: string };

// The button of the other Sent examples: a pill whose label rolls up on hover. The accessible name is the text.
export const RollButton = forwardRef<HTMLButtonElement, ButtonProps>(function RollButton({ text, className = '', type = 'button', ...rest }, ref) {
  return (
    <button {...rest} ref={ref} type={type} className={`btn ${className}`.trim()} aria-label={text}>
      <Roll text={text} />
    </button>
  );
});
