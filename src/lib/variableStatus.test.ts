import { describe, expect, it } from 'vitest';
import type { EnvironmentValue } from '@/app/types/Environment';
import { buildRequestUrl } from '@/components/helper/buildFinalUrl';
import { variableStatus } from './variableStatus';

const vars = (pairs: Record<string, string>) =>
  Object.entries(pairs).map(([key, value]) => ({ key, value, enabled: true })) as EnvironmentValue[];

describe('variableStatus', () => {
  it('referência circular não é "not defined"', () => {
    expect(variableStatus('a', vars({ a: '{{b}}', b: '{{a}}' }))).toEqual({
      ok: false,
      text: 'Circular reference: {{b}} never resolves',
    });
  });

  it('variável de dentro inexistente continua "not defined"', () => {
    expect(variableStatus('a', vars({ a: '{{x}}://h' }))).toEqual({ ok: false, text: '{{x}}://h — {{x}} not defined' });
  });
});

describe('buildRequestUrl — espaço nas pontas', () => {
  it('não vai pro valor do último query param', () => {
    expect(buildRequestUrl('  http://h/a?x=1 \n')).toBe('http://h/a?x=1');
  });
});
