import { describe, expect, it } from 'vitest';
import { compactJsonText, prettyJsonText } from './prettyJson';

describe('prettyJsonText', () => {
  it('mesmo formato do JSON.stringify(v, null, 2)', () => {
    const value = { a: [1, { b: 'x', c: [] }], d: {}, e: null, f: true, g: 'ç "q" \ / ,:{}[]' };
    expect(prettyJsonText(JSON.stringify(value))).toBe(JSON.stringify(value, null, 2));
  });

  it('número grande, decimal e chave repetida ficam como vieram', () => {
    expect(prettyJsonText('{"bookingId":98765432109876543210,"total":99.90,"dup":1,"dup":2}')).toBe(
      '{\n  "bookingId": 98765432109876543210,\n  "total": 99.90,\n  "dup": 1,\n  "dup": 2\n}'
    );
  });

  it('o que não é JSON (cortado, HTML, texto) volta como veio', () => {
    expect(prettyJsonText('{"a":1,"b":')).toBe('{"a":1,"b":');
    expect(prettyJsonText('<html>erro</html>')).toBe('<html>erro</html>');
  });
});

describe('compactJsonText', () => {
  it('tira o espaço fora das strings, sem arredondar número grande nem decimal', () => {
    expect(compactJsonText('{\n  "bookingId": 98765432109876543210,\n  "total": 99.90,\n  "s": "a b"\n}')).toBe(
      '{"bookingId":98765432109876543210,"total":99.90,"s":"a b"}'
    );
  });

  it('o que não é JSON volta como veio', () => {
    expect(compactJsonText('{"a":1,"b":')).toBe('{"a":1,"b":');
  });
});
