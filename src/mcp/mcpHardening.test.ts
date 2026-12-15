import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { answerPrompt, createRunGuard, currentPrompt, looksLikeTestAddress, resetApprovals, type ApprovalAnswer } from './agentApprovals';
import { loadPermissions, savePermissions } from './agentControl';
import { scrubText } from './mcpCallLog';
import { executeMcpTool, looksLikeProduction } from './mcpTools';
import { createSecretRedactor, isHiddenVariable, isSecretVariable } from './redactSecrets';
import { restoreMaskedText } from './treeEdit';

const local = new Map<string, string>();
beforeEach(() => {
  local.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  });
  resetApprovals();
  invoke.mockReset().mockResolvedValue({ status: 200, body: '{}', headers: {} });
});

async function answerNext(answer: ApprovalAnswer) {
  await vi.waitFor(() => expect(currentPrompt()).not.toBeNull());
  const prompt = currentPrompt()!;
  answerPrompt(prompt.id, answer);
  return prompt;
}

const ctx = (environment: string, askRun = false): any => ({
  workspace: 'w',
  collections: [{ id: 'r', name: 'Order', type: 'request', method: 'GET', request: { url: 'https://api-tst.example/x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '' } }],
  environments: [{ id: 'e', name: environment, values: [] }],
  activeEnvironmentName: environment,
  tabs: [],
  activeTabId: null,
  consoleLogs: [],
  applyEnvironmentChanges: vi.fn(async () => {}),
  guard: createRunGuard({ client: 'c', tool: 'run_request', askRun }),
});

describe('produção', () => {
  it('reconhece mais nomes, sem pegar "product" e "pre-prod"', () => {
    for (const name of ['prod', 'PRD', 'envprod', 'PROD2', 'live', 'b2b live', 'Produção']) expect(looksLikeProduction(name), name).toBe(true);
    for (const name of ['produtos', 'product', 'preprod', 'nonprod', 'delivery', 'env-tst', '5by5']) expect(looksLikeProduction(name), name).toBe(false);
  });

  it('quem confirma é o usuário: confirmProduction do agente não basta', async () => {
    const run = executeMcpTool('run_request', { requestId: 'r', confirmProduction: true }, ctx('B2B - PROD'));
    const refused = expect(run).rejects.toThrow(/NOT_APPROVED.*Order.*B2B - PROD/);
    expect(await answerNext('deny')).toMatchObject({ kind: 'run', production: true, environment: 'B2B - PROD', request: 'Order' });
    await refused;
    expect(invoke).not.toHaveBeenCalled();
  });

  it('endereço sem cara de teste é avisado como possível produção', () => {
    for (const url of ['https://general-api-tst.azul.corp', 'http://localhost:3000', 'http://127.0.0.1:1', 'https://hml.example']) expect(looksLikeTestAddress(url), url).toBe(true);
    for (const url of ['https://general-api.voeazul.com.br', 'https://contest.example', 'https://latest.example']) expect(looksLikeTestAddress(url), url).toBe(false);
  });
});

describe('perguntar antes de cada execução', () => {
  it('ligado: pergunta também em teste; desligado: não', async () => {
    const asked: any = executeMcpTool('run_request', { requestId: 'r' }, ctx('env-tst', true));
    expect(await answerNext('once')).toMatchObject({ kind: 'run', production: false });
    expect((await answerNext('always')).kind).toBe('origin');
    expect((await asked).httpStatus).toBe(200);
    await executeMcpTool('run_request', { requestId: 'r' }, ctx('env-tst'));
    expect(currentPrompt()).toBeNull();
  });

  it('o Azul EngAI começa perguntando; o que já estava desligado continua pros dois', () => {
    expect(loadPermissions()).toMatchObject({ others: { edit: true, run: true, askRun: false }, azul: { edit: true, run: true, askRun: true } });
    local.set('devflow_mcp_permissions', '{"edit":true,"run":false}');
    expect(loadPermissions()).toMatchObject({ others: { run: false }, azul: { run: false } });
    const mine = { others: { edit: true, run: true, askRun: true }, azul: { edit: false, run: false, askRun: false } };
    savePermissions(mine);
    expect(loadPermissions()).toMatchObject(mine);
  });
});

describe('máscara', () => {
  it('variáveis: senha, credencial e cartão por mais nomes', () => {
    for (const key of ['userPwd', 'passwd', 'credential', 'bearer', 'userPin', 'PIN_CODE', 'cardNumber', 'securityCode']) {
      expect(createSecretRedactor([{ [key]: 'FAKE-1234' }])('x FAKE-1234'), key).toBe(`x {{${key}}}`);
    }
    for (const key of ['shipping', 'spinner', 'opinion', 'bookingId']) expect(isSecretVariable(key, 'FAKE-1234'), key).toBe(false);
  });

  it('valor curto de senha ou cartão some da variável, sem trocar "123" em todo texto', () => {
    expect(isHiddenVariable('cvv', '123')).toBe(true);
    expect(isHiddenVariable('pin', '0000')).toBe(true);
    expect(isHiddenVariable('cvv', '{{cvv}}')).toBe(false);
    expect(isHiddenVariable('useAuth', 'true')).toBe(false);
    expect(createSecretRedactor([{ cvv: '123' }])('pedido 1234')).toBe('pedido 1234');
  });

  it('body JSON: pelo fim do nome, texto com aspas escapadas e número', () => {
    const body = { userPassword: 'a"b', newPassword: 'x', pwd: 'x', creditCardNumber: '4111', cvv: 123, securityCode: '1', bearerToken: 'x', pin: 1 };
    expect(JSON.parse(scrubText(JSON.stringify(body)))).toEqual(Object.fromEntries(Object.keys(body).map(k => [k, '•••'])));
    const visible = JSON.stringify({ tokenType: 'Bearer', passwordPolicy: 'strong', journeyKey: 'K1', shipping: 1, password: '{{senha}}', cvvRequired: 1 });
    expect(scrubText(visible)).toBe(visible);
  });

  it('o mascarado volta pro valor certo: número, aspas e campos repetidos', () => {
    const real = '{"cvv": 123, "p": [{"password": "a\\"1", "n": 1}, {"password": "b", "n": 2}]}';
    const masked = scrubText(real);
    expect(restoreMaskedText(masked.replace('"n": 2', '"n": 9'), real)).toBe(real.replace('"n": 2', '"n": 9'));
    // Um campo a menos, com valores diferentes: não dá pra saber qual — fica mascarado e é recusado.
    expect(restoreMaskedText('{"password": "•••"}', real)).toBe('{"password": "•••"}');
  });
});
