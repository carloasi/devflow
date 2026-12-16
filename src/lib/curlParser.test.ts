import { describe, expect, it } from 'vitest';
import { parseCurl } from './curlParser';
import { generateSnippet } from './codeSnippets';

const header = (cmd: string, key: string) =>
  parseCurl(cmd).headers.find(h => h.key.toLowerCase() === key.toLowerCase())?.value;

describe('parseCurl: opções', () => {
  it('o valor de uma opção não vira a URL', () => {
    for (const cmd of [
      'curl --max-time 30 https://x/y',
      'curl -o out.json https://x/y',
      'curl --connect-timeout 5 --retry 3 https://x/y',
      'curl --proxy http://proxy:8080 https://x/y',
      'curl -sSLo out.json https://x/y',
      'curl --url https://x/y',
      '$ curl https://x/y | jq .',
      'curl.exe https://x/y',
    ]) expect(parseCurl(cmd).url, cmd).toBe('https://x/y');
  });

  it('a senha pode ter ":"', () => {
    expect(parseCurl('curl -u joao:a:b https://x').auth).toEqual({ type: 'basic', username: 'joao', password: 'a:b' });
    expect(parseCurl('curl -u joao https://x').auth).toEqual({ type: 'basic', username: 'joao', password: '' });
  });

  it('método: o -X vale mais que o implícito do -d, em qualquer ordem', () => {
    expect(parseCurl(`curl -X GET https://x -d '{"a":1}'`).method).toBe('GET');
    expect(parseCurl(`curl -d '{"a":1}' -X GET https://x`).method).toBe('GET');
    expect(parseCurl(`curl https://x -d '{"a":1}'`).method).toBe('POST');
    expect(parseCurl('curl -XPUT https://x').method).toBe('PUT');
    expect(parseCurl('curl -sXDELETE https://x').method).toBe('DELETE');
    expect(parseCurl('curl -I https://x').method).toBe('HEAD');
  });

  it('valor colado na opção curta', () => {
    expect(header(`curl -H'Accept: text/xml' https://x`, 'accept')).toBe('text/xml');
    expect(parseCurl(`curl -d'{"a":1}' https://x`).body).toBe('{"a":1}');
  });

  it('--json manda o body com os headers de JSON', () => {
    const r = parseCurl(`curl https://x --json '{"a":1}'`);
    expect(r).toMatchObject({ method: 'POST', body: '{"a":1}', bodyType: 'json' });
    expect(r.headers.map(h => `${h.key}: ${h.value}`)).toEqual(['Content-Type: application/json', 'Accept: application/json']);
  });

  it('--data-urlencode codifica o valor e mantém {{variáveis}}', () => {
    const cmd = `curl https://x --data-urlencode 'q=a b&c' --data-urlencode 'n={{nome}}'`;
    expect(parseCurl(cmd).body).toBe('q=a%20b%26c&n={{nome}}');
    expect(header(cmd, 'content-type')).toBe('application/x-www-form-urlencoded');
  });

  it('-G põe os dados na query', () => {
    const r = parseCurl(`curl -G 'https://x/s?p=1' -d a=1 --data-urlencode 'q=a b'`);
    expect(r).toMatchObject({ method: 'GET', url: 'https://x/s?p=1&a=1&q=a%20b', body: null, bodyType: 'none' });
  });

  it('body vazio não engole a opção seguinte', () => {
    expect(parseCurl(`curl -X POST -d '' https://x/y`)).toMatchObject({ method: 'POST', url: 'https://x/y' });
    expect(parseCurl(`curl -d '' https://x/y`).method).toBe('POST');
  });

  it('avisa do que não dá pra importar, em vez de sumir com ele', () => {
    const form = parseCurl(`curl https://x -F 'a=b' -F 'f=@doc.pdf'`);
    expect(form.method).toBe('POST');
    expect(form.warnings).toHaveLength(1);
    expect(form.warnings[0]).toMatch(/form/i);

    const file = parseCurl('curl https://x -d @body.json');
    expect(file.body).toBeNull();
    expect(file.warnings[0]).toContain('body.json');

    expect(parseCurl(`curl https://x --data-raw '@eu'`)).toMatchObject({ body: '@eu', warnings: [] });
    expect(parseCurl('curl -b cookies.txt https://x').headers).toEqual([]);
    expect(parseCurl('curl -b a=1 https://x').headers[0]).toMatchObject({ key: 'Cookie', value: 'a=1' });
    expect(parseCurl('curl --max-time 30 https://x/y').warnings).toEqual([]);
  });
});

describe('parseCurl: URL relativa ou com {{variável}}', () => {
  it('{{variável}} no caminho não vira %7B%7B...%7D%7D no nome/preview (new URL() tem host completo aqui)', () => {
    expect(parseCurl('curl https://api.example.com/users/{{id}}?x=1').baseUrl).toBe(
      'https://api.example.com/users/{{id}}'
    );
  });

  it('query param com "=" ou "?" no valor não corta no preview (new URL() falha aqui)', () => {
    const { baseUrl, queryParams } = parseCurl(`curl '{{baseUrl}}/report?filter=a=b&token=dGVzdA=='`);
    expect(baseUrl).toBe('{{baseUrl}}/report');
    expect(queryParams).toEqual([
      { key: 'filter', value: 'a=b', enabled: true },
      { key: 'token', value: 'dGVzdA==', enabled: true },
    ]);
  });
});

describe('parseCurl: aspas', () => {
  it('lê o snippet do próprio DevFlow de volta', () => {
    const body = `{"nome":"José O'Brien","p":"C:\\\\temp","q":"\\"x\\"","v":"$HOME"}`;
    const snippet = generateSnippet({ method: 'GET', url: `https://x/it's`, headers: { 'X-A': `it's` }, body }, 'curl');
    expect(parseCurl(snippet)).toMatchObject({ method: 'GET', url: `https://x/it's`, body });
    expect(header(snippet, 'x-a')).toBe(`it's`);
  });

  it(`$'…' do "Copy as cURL (bash)" do Chrome`, () => {
    const r = parseCurl(String.raw`curl 'https://x' --data-raw $'{"a":"it\'s","b":"l1\\nl2","c":"\u00e9\u0021"}'`);
    expect(r.body).toBe(String.raw`{"a":"it's","b":"l1\nl2","c":"é!"}`);
  });

  it('"Copy as cURL (cmd)" do Chrome', () => {
    const r = parseCurl(
      [
        'curl ^"https://x/y?a=1^&b=2^" ^',
        '  -X ^"PUT^" ^',
        '  -H ^"accept: */*^" ^',
        String.raw`  --data-raw ^"^{^\^"a^\^":^\^"100^%^\^",^\^"n^\^":^\^"l1^\^\nl2^\^"^}^"`,
      ].join('\r\n')
    );
    expect(r).toMatchObject({ method: 'PUT', url: 'https://x/y?a=1&b=2', body: String.raw`{"a":"100%","n":"l1\nl2"}` });
    expect(r.headers[0]).toMatchObject({ key: 'accept', value: '*/*' });
  });

  it('aspas duplas com escape e continuação de linha', () => {
    expect(parseCurl('curl -d "{\\"a\\":\\"\\$x\\"}" \\\n  https://x/y')).toMatchObject({ body: '{"a":"$x"}', url: 'https://x/y' });
    expect(parseCurl('curl -d "{\\"a\\":1}" ^\r\n  https://x/y')).toMatchObject({ body: '{"a":1}', url: 'https://x/y' });
  });

  it('um ^" dentro do body não é o formato do cmd', () => {
    expect(parseCurl(`curl https://x --data-raw '{"re":"^a^"}'`).body).toBe('{"re":"^a^"}');
  });
});
