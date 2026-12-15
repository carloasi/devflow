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
      masked: false,
    });
  });

  it('variável de dentro inexistente continua "not defined"', () => {
    expect(variableStatus('a', vars({ a: '{{x}}://h' }))).toEqual({
      ok: false,
      text: '{{x}}://h — {{x}} not defined',
      masked: false,
    });
  });

  it('variável secret: masked true, mesmo resolvendo', () => {
    const values: EnvironmentValue[] = [
      { key: 'token', value: 'abc123', type: 'secret', enabled: true },
    ] as EnvironmentValue[];
    const status = variableStatus('token', values);
    expect(status.masked).toBe(true);
    expect(status.ok).toBe(true);
  });

  it('variável sem type (default) não é mascarada', () => {
    const status = variableStatus('a', vars({ a: '1' }));
    expect(status.masked).toBe(false);
  });

  it('a entrada desabilitada secret não mascara (quem vale é a habilitada)', () => {
    const values: EnvironmentValue[] = [
      { key: 'token', value: 'abc', type: 'default', enabled: true },
      { key: 'token', value: 'xyz', type: 'secret', enabled: false },
    ] as EnvironmentValue[];
    expect(variableStatus('token', values).masked).toBe(false);
  });
});

describe('buildRequestUrl — espaço nas pontas', () => {
  it('não vai pro valor do último query param', () => {
    expect(buildRequestUrl('  http://h/a?x=1 \n')).toBe('http://h/a?x=1');
  });
});
