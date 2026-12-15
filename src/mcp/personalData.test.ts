import { describe, expect, it, vi } from 'vitest';
import { createPersonalMask, hasPersonalMask, hidePersonalData } from './personalData';
import { DEFAULT_PERMISSIONS, loadPermissions } from './agentControl';
import { scriptSyntaxError } from './flowValidation';

const text = (input: string) => createPersonalMask().text(input);

describe('dados pessoais nas respostas', () => {
  it('campos de um JSON em texto, com o mesmo número pro mesmo valor, e o JSON continua válido', () => {
    const body = JSON.stringify({
      passenger: { firstName: 'Ana', lastName: "D'Ávila \"Neta\"", dateOfBirth: '1990-01-02', email: 'ana@x.com', phoneNumber: 11999998888, cpf: 52998224725 },
      contactEmail: 'ANA@x.com',
      other: 'bob@x.com',
    });
    const out = JSON.parse(text(body));
    expect(out).toEqual({
      passenger: {
        firstName: '•••(name 1)', lastName: '•••(name 2)', dateOfBirth: '•••(birth date 1)',
        email: '•••(email 1)', phoneNumber: '•••(phone 1)', cpf: '•••(document 1)',
      },
      contactEmail: '•••(email 1)',
      other: '•••(email 2)',
    });
    expect(JSON.stringify(out)).not.toMatch(/Ana|Ávila|Neta/);
  });

  it('JSON dentro de JSON', () => {
    const out = text(JSON.stringify({ payload: JSON.stringify({ lastName: 'Silva', ok: 1 }) }));
    expect(JSON.parse(JSON.parse(out).payload)).toEqual({ lastName: '•••(name 1)', ok: 1 });
    const twice = JSON.stringify({ p: JSON.stringify({ q: JSON.stringify({ lastName: 'A "B" \\', ok: 'x' }) }) });
    expect(JSON.parse(JSON.parse(JSON.parse(text(twice)).p).q)).toEqual({ lastName: '•••(name 1)', ok: 'x' });
  });

  it('resposta cortada no meio do valor', () => {
    expect(text('{"a":1,"lastName":"Silv')).toBe('{"a":1,"lastName":"•••(name 1)');
  });

  it('CPF, cartão e e-mail soltos; CPF sem dígito válido e ids ficam', () => {
    expect(text('cliente 529.982.247-25 / 52998224725')).toBe('cliente •••(document 1) / •••(document 1)');
    expect(text('?email=ana%40x.com&c=4111111111111111')).toBe('?email=•••(email 1)&c=•••(card 1)');
    expect(text('{"id": 52998224725}')).toBe('{"id": "•••(document 1)"}');
    for (const keep of ['52998224726', '11111111111', '1733659200000', 'a1b2-52998224725', '4111111111111112', '2024-01-02T10:00:00Z']) expect(text(keep)).toBe(keep);
  });

  it('o que o agente precisa continua: variáveis, nomes comuns, vazios e segredos já mascarados', () => {
    const keep = '{"email":"{{userEmail}}","lastName":"","firstName":null,"name":"Azul","fileName":"a.pdf","cpf":"•••","isEmail":true,"cityName":"Recife"}';
    expect(text(keep)).toBe(keep);
  });

  it('objeto e par {key, value}', () => {
    const value = createPersonalMask().value({ status: 200, ok: true, variablesSet: [{ key: 'passengerEmail', value: 'x-sem-arroba' }, { key: 'orderId', value: '77' }], user: { lastName: 'Silva' } });
    expect(value).toEqual({ status: 200, ok: true, variablesSet: [{ key: 'passengerEmail', value: '•••(email 1)' }, { key: 'orderId', value: '77' }], user: { lastName: '•••(name 1)' } });
  });

  it('diferença entre dois runs: o campo é o fim do "path"', () => {
    const mask = createPersonalMask();
    expect(mask.value([
      { path: 'passengers[code=A].lastName', first: 'Silva', second: 'Souza' },
      { path: 'contact.emails[0]', first: 'sem-arroba', second: '(not there)' },
      { path: 'status', first: 'OK', second: 'PENDING' },
    ])).toEqual([
      { path: 'passengers[code=A].lastName', first: '•••(name 1)', second: '•••(name 2)' },
      { path: 'contact.emails[0]', first: 'sem-arroba', second: '(not there)' },
      { path: 'status', first: 'OK', second: 'PENDING' },
    ]);
  });

  it('do exemplo, só a resposta', () => {
    const out = hidePersonalData('get_example', { request: { body: 'a@x.com' }, response: { text: 'a@x.com' } }, createPersonalMask());
    expect(out).toEqual({ request: { body: 'a@x.com' }, response: { text: '•••(email 1)' } });
    const found = { query: 'a@x.com', matches: [{ field: 'body', snippet: 'a@x.com' }, { field: 'body:savedResponse', snippet: 'a@x.com' }] };
    expect(hidePersonalData('search_requests', found, createPersonalMask())).toEqual({
      query: 'a@x.com', matches: [found.matches[0], { field: 'body:savedResponse', snippet: '•••(email 1)' }],
    });
  });

  it('argumento copiado de uma resposta mascarada é reconhecido', () => {
    expect(hasPersonalMask({ a: [{ b: '•••(birth date 2)' }] })).toBe(true);
    expect(hasPersonalMask({ a: 'x' }) || hasPersonalMask(undefined)).toBe(false);
  });

  it('resposta grande não trava', () => {
    const big = `{"items":[${Array.from({ length: 20_000 }, (_, i) => `{"code":"ABC${i}","description":"uma descrição qualquer ${i}"}`).join(',')}]}`;
    const start = performance.now();
    expect(text(big)).toBe(big);
    text('a'.repeat(200_000));
    text('a.'.repeat(100_000));
    text('"' + '\\'.repeat(20_000));
    // Folga pra máquina carregada: o que este teste pega é regex que trava (minutos), não segundos.
    expect(performance.now() - start).toBeLessThan(20_000);
  }, 30_000);

  it('ligado por padrão, também pra quem já tinha permissões salvas', () => {
    expect(DEFAULT_PERMISSIONS.azul.hidePersonal && DEFAULT_PERMISSIONS.others.hidePersonal).toBe(true);
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ others: { edit: false, run: true, hidePersonal: false }, azul: { edit: true, run: true } }) });
    expect(loadPermissions()).toMatchObject({ others: { edit: false, hidePersonal: false }, azul: { hidePersonal: true } });
    vi.unstubAllGlobals();
  });
});

describe('compatível com a CSP da janela', () => {
  it('a sintaxe do script é conferida sem eval', () => {
    vi.stubGlobal('Function', function () { throw new EvalError('CSP'); });
    expect(scriptSyntaxError('Post-response', 'pm.test("x", () => {')).toMatch(/does not compile/);
    expect(scriptSyntaxError('Post-response', 'if (a) return; const { x = 1, ...y } = pm?.z ?? {};')).toBeNull();
    vi.unstubAllGlobals();
  });
});
