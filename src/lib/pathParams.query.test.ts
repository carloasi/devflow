import { describe, expect, it } from 'vitest';
import { buildRequestUrl } from '@/components/helper/buildFinalUrl';
import { pathEnd, splitUrlTokens } from './pathParams';

const p = (key: string, value: string) => ({ key, value, enabled: true });

describe(':nome só no caminho', () => {
  it('na query não é trocado no envio', () => {
    expect(buildRequestUrl('http://h/:id?next=/:id', [p('id', '7')])).toBe('http://h/7?next=%2F%3Aid');
  });

  it('na query não vira token; {{variável}} na query continua token', () => {
    expect(splitUrlTokens('http://h/:id?next=/:id&t={{tok}}')).toEqual(['http://h', '/:id', '?next=/:id&t=', '{{tok}}', '']);
  });

  it('depois do "#" também não', () => {
    expect(splitUrlTokens('http://h/a#/:id')).toEqual(['http://h/a#/:id']);
  });

  it('"?" dentro de {{...}} não acaba o caminho', () => {
    expect(pathEnd('{{a?b}}/:id?x=1')).toBe(11);
  });
});
