import { describe, expect, it } from 'vitest';
import { findTestInScripts, testsInScript } from './testLocation';

const post = [
  'pm.environment.set("x", 1);',
  '',
  'pm.test("Pagamento CF bloqueado", function () {',
  '  pm.expect(pm.response.code).to.equal(404);',
  '});',
  "pm.test('Mensagem de crédito não habilitado para a organização', () => {});",
  'pm.test(`Status code is 404`, function () {});',
  'pm.test("Error code is CreditPayment.NotEnabled", function () {});',
  'pm.test("Status code is 404", function () {});',
  'pm.test("code " + x, function () {});',
  'pm . test ( "com \\"aspas\\" e \u00e9" , function () {});',
].join('\n');

describe('do resultado da aba Tests até a linha do pm.test', () => {
  it('lê os nomes literais com aspas simples, duplas, crase e escapes', () => {
    expect(testsInScript(post).map(t => [t.name, t.line])).toEqual([
      ['Pagamento CF bloqueado', 3],
      ['Mensagem de crédito não habilitado para a organização', 6],
      ['Status code is 404', 7],
      ['Error code is CreditPayment.NotEnabled', 8],
      ['Status code is 404', 9],
      ['com "aspas" e é', 11],
    ]);
  });

  it('acha a linha no Post-response; nome repetido usa a ordem', () => {
    expect(findTestInScripts({ postResponse: post }, 'Pagamento CF bloqueado')).toEqual({ phase: 'postResponse', line: 3 });
    expect(findTestInScripts({ postResponse: post }, 'Status code is 404', 0)).toEqual({ phase: 'postResponse', line: 7 });
    expect(findTestInScripts({ postResponse: post }, 'Status code is 404', 1)).toEqual({ phase: 'postResponse', line: 9 });
  });

  it('Pre-request também, e conta antes do Post-response (roda primeiro)', () => {
    const pre = 'pm.test("Status code is 404", () => {});';
    expect(findTestInScripts({ preRequest: pre, postResponse: post }, 'Status code is 404', 0)).toEqual({ phase: 'preRequest', line: 1 });
    expect(findTestInScripts({ preRequest: pre, postResponse: post }, 'Status code is 404', 1)).toEqual({ phase: 'postResponse', line: 7 });
  });

  it('nome montado em tempo de execução ou inexistente: null', () => {
    expect(findTestInScripts({ postResponse: post }, 'code 42')).toBeNull();
    expect(findTestInScripts(undefined, 'x')).toBeNull();
  });
});
