'use client';

import { diffStrings, parseEqualityFailure } from '@/lib/testFailureDiff';

// Mensagem de um teste que falhou. Quando é uma igualdade ("expected A to
// equal B"), mostra "Expected" e "Got" um embaixo do outro, com o trecho que
// difere marcado. Senão, a mensagem como veio.

const CONTEXT = 40;

function clip(text: string, side: 'start' | 'end'): string {
  if (text.length <= CONTEXT) return text;
  return side === 'start' ? `…${text.slice(-CONTEXT)}` : `${text.slice(0, CONTEXT)}…`;
}

export function TestFailureDiff({ message, className = '' }: { message: string; className?: string }) {
  const failure = parseEqualityFailure(message);
  if (!failure) {
    return <pre className={`whitespace-pre-wrap break-words font-mono text-[10.5px] text-red-300/80 ${className}`}>{message}</pre>;
  }
  const d = diffStrings(failure.actual, failure.expected);
  const prefix = clip(d.prefix, 'start');
  const suffix = clip(d.suffix, 'end');
  return (
    <div className={`mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono text-[10.5px] leading-snug ${className}`} title={message}>
      <span className="text-pm-text-muted">Expected</span>
      <span className="break-all text-pm-text-secondary">
        {prefix}
        <mark className="rounded-[2px] bg-[#4ff09d]/20 px-px text-[#4ff09d]">{d.expected || '∅'}</mark>
        {suffix}
      </span>
      <span className="text-pm-text-muted">Got</span>
      <span className="break-all text-pm-text-secondary">
        {prefix}
        <mark className="rounded-[2px] bg-[#ff7b7b]/20 px-px text-[#ff7b7b]">{d.actual || '∅'}</mark>
        {suffix}
      </span>
    </div>
  );
}
