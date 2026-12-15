import { describe, expect, it } from 'vitest';
import { ApiResponse } from '@/app/types/DataResponse';
import { formattedJsonBody } from './responseText';

describe('body da resposta como o servidor mandou', () => {
  it('o ApiResponse guarda o texto original; a formatação não arredonda número nem tira zero', () => {
    const raw = '{"bookingId":98765432109876543210,"total":99.90,"itens":[]}';
    const response = new ApiResponse({ status: 200, body: raw, headers: {}, is_binary: false });
    expect(response.rawBody).toBe(raw);
    // Antes (JSON.stringify do parsedBody): 98765432109876540000 e 99.9.
    expect(formattedJsonBody(response)).toBe('{\n  "bookingId": 98765432109876543210,\n  "total": 99.90,\n  "itens": []\n}');
  });

  it('resposta restaurada sem o texto original: o formato de antes', () => {
    expect(formattedJsonBody({ parsedBody: { a: 1 } })).toBe('{\n  "a": 1\n}');
  });

  it('texto que não é JSON (e binário): fica com quem chama', () => {
    expect(formattedJsonBody(new ApiResponse({ status: 500, body: '<html>erro</html>', headers: {}, is_binary: false }))).toBeUndefined();
    const binary = new ApiResponse({ status: 200, body: 'QUJD', headers: {}, is_binary: true });
    expect(binary.rawBody).toBeUndefined();
    expect(formattedJsonBody(binary)).toBeUndefined();
  });
});
