// ─────────────────────────────────────────────────────────────────────────
// "expected "…organization." to equal "…organization. Contact your manager.""
// — a mensagem de uma asserção de igualdade, desmontada em o que veio e o
// que se esperava, com o trecho que difere separado (prefixo e sufixo
// comuns de fora). Comparar duas frases longas a olho é onde se perde tempo.
//
// Mesmo formato que acceptTestExpectation lê (ver __makeAssertion em
// pm-bootstrap.js): "expected X to equal Y" / "to deeply equal Y".
// ─────────────────────────────────────────────────────────────────────────

const FAILURE = /^expected ([\s\S]+) to (?:deeply equal|equal|eql) ([\s\S]+)$/;

function readable(literal: string): string {
  try {
    const value = JSON.parse(literal);
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return literal;
  }
}

export interface EqualityFailure {
  actual: string;
  expected: string;
}

export function parseEqualityFailure(message: string | undefined | null): EqualityFailure | null {
  const match = FAILURE.exec(String(message ?? '').trim());
  if (!match) return null;
  const actual = readable(match[1]);
  const expected = readable(match[2]);
  return actual === expected ? null : { actual, expected };
}

export interface StringDiff {
  prefix: string;
  actual: string;
  expected: string;
  suffix: string;
}

/** Prefixo e sufixo em comum; o miolo é o que muda. */
export function diffStrings(actual: string, expected: string): StringDiff {
  let start = 0;
  const max = Math.min(actual.length, expected.length);
  while (start < max && actual[start] === expected[start]) start++;
  let end = 0;
  while (
    end < max - start &&
    actual[actual.length - 1 - end] === expected[expected.length - 1 - end]
  ) {
    end++;
  }
  return {
    prefix: actual.slice(0, start),
    actual: actual.slice(start, actual.length - end),
    expected: expected.slice(start, expected.length - end),
    suffix: actual.slice(actual.length - end),
  };
}
