import { describe, expect, it } from 'vitest';
import { ApiResponse } from '@/app/types/DataResponse';
import { responseText } from './responseText';

const text = (body: string) => responseText(new ApiResponse({ status: 200, body, headers: {}, is_binary: false } as never));

describe('responseText — o que a tela, o Copy e o Download mostram', () => {
  it('texto, HTML e XML saem como vieram', () => {
    expect(text('<a>\n"oi"</a>')).toBe('<a>\n"oi"</a>');
  });
  it('vazio, false, 0 e null não viram {}', () => {
    expect(['', 'false', '0', 'null'].map(text)).toEqual(['', 'false', '0', 'null']);
  });
  it('JSON sai formatado, sem arredondar número', () => {
    expect(text('{"id":98765432109876543210,"v":99.90}')).toBe('{\n  "id": 98765432109876543210,\n  "v": 99.90\n}');
  });
  it('resposta antiga, sem o texto original', () => {
    expect(responseText({ parsedBody: { a: 1 } })).toBe('{\n  "a": 1\n}');
    expect(responseText({ parsedBody: 'oi' })).toBe('oi');
    expect(responseText({ parsedBody: false })).toBe('false');
    expect(responseText({ parsedBody: undefined })).toBe('');
  });
});
