import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

// O runtime dos scripts (o mesmo que o Rust embute com include_str!). O validate_flow
// aceita pm.setNextRequest como salto; no runtime ele não existia — o script quebrava
// com "not a function" no meio do run.
describe('pm-bootstrap: as três formas de setNextRequest', () => {
  it('pm.setNextRequest é apelido do pm.execution.setNextRequest, como o postman.setNextRequest', () => {
    const calls: [string, string][] = [];
    const g = globalThis as any;
    // Os ganchos nativos que o QuickJS injeta: aqui, funções neutras (o teste só usa os saltos).
    const src = readFileSync(join(process.cwd(), 'public/runtime/pm-bootstrap.js'), 'utf8');
    for (const name of new Set(src.match(/__[a-z_]+/g) ?? [])) {
      g[name] = (..._args: unknown[]) => (name.endsWith('_json') ? '{}' : name.includes('status') || name.includes('time') ? 200 : '');
    }
    g.__exec_control = (kind: string, value: string) => calls.push([kind, value]);
    new Function(src)();
    g.pm.execution.setNextRequest('A');
    g.postman.setNextRequest('B');
    g.pm.setNextRequest('C');
    g.pm.setNextRequest(null);
    expect(calls).toEqual([['next', 'A'], ['next', 'B'], ['next', 'C'], ['stop', '']]);
  });
});

describe('pm-bootstrap: corpo grande demais pro sandbox', () => {
  it('só falha o teste que lê o corpo; status segue valendo, e o script pode ter o próprio responseBody', () => {
    const g = globalThis as any;
    const src = readFileSync(join(process.cwd(), 'public/runtime/pm-bootstrap.js'), 'utf8');
    for (const name of new Set(src.match(/__[a-z_]+/g) ?? [])) g[name] = () => (name.endsWith('_json') ? '{}' : '');
    g.__response_status_code = 200;
    g.__response_body = '';
    g.__response_body_error = 'too large';
    const results: unknown[][] = [];
    g.__test_record = (...r: unknown[]) => results.push(r);
    try {
      new Function(src)();
      g.pm.test('status', () => g.pm.response.to.have.status(200));
      g.pm.test('json', () => g.pm.response.json());
      g.pm.test('jsonBody', () => g.pm.response.to.have.jsonBody());
      g.pm.test('legado', () => g.responseBody.length);
      expect(results).toEqual([['status', true, ''], ['json', false, 'too large'], ['jsonBody', false, 'too large'], ['legado', false, 'too large']]);
      g.responseBody = 'meu';
      expect(g.responseBody).toBe('meu');
    } finally {
      delete g.__response_body_error;
      delete g.__response_body;
      delete g.responseBody;
    }
  });
});
