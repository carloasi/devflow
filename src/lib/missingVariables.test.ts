import { describe, it, expect } from 'vitest';
import type { CollectionItem, RequestDetails } from '@/app/types/CollectionItem';
import { checkMissingVariables, scriptOnlyReads, scriptVariables, variablesSetBefore } from './missingVariables';

let n = 0;
const req = (name: string, details: Partial<RequestDetails> = {}): CollectionItem => ({
  id: `r${++n}`,
  name,
  type: 'request',
  method: 'POST',
  request: {
    url: '',
    urlexport: { raw: '', host: [], path: [] },
    headers: [],
    ...details,
  },
});
const scripts = (preRequest = '', postResponse = '') => ({ scripts: { preRequest, postResponse } });

describe('scriptVariables', () => {
  it('lê get/set de todos os escopos pm e do postman antigo', () => {
    const code = `
      const a = pm.environment.get("a");
      pm.variables.get('b'); pm.collectionVariables.get(\`c\`); pm.globals.get("d");
      postman.getEnvironmentVariable("e");
      pm.environment.set("token", x);
      postman.setGlobalVariable('legacy', 1);
      pm.variables.replaceIn("{{f}}");
    `;
    const { reads, writes } = scriptVariables(code);
    expect(reads.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(writes.sort()).toEqual(['legacy', 'token']);
  });

  it('ignora comentários e nomes montados em tempo de execução', () => {
    const code = `
      // pm.environment.get("velho")
      /* pm.environment.get("bloco") */
      pm.environment.get(\`\${prefix}Token\`);
      const url = "https://x.com"; pm.environment.get("real");
    `;
    expect(scriptVariables(code).reads).toEqual(['real']);
  });
});

describe('checkMissingVariables', () => {
  it('aponta o que falta no body, url, headers e scripts, com o lugar', () => {
    const r = req('Create', {
      url: '{{baseUrl}}/orders',
      body: '{"pnr":"{{recordLocator}}"}',
      headers: [
        { key: 'X-Key', value: '{{apiKey}}', enabled: true },
        { key: 'X-Off', value: '{{disabledHeader}}', enabled: false },
      ],
      ...scripts('pm.environment.get("channel")'),
    });
    const report = checkMissingVariables([r], { baseUrl: 'https://api' });
    expect(report.missingKeys).toEqual(['apiKey', 'channel', 'recordLocator']);
    const where = Object.fromEntries(report.requests[0].problems.map(p => [p.key, p.where]));
    expect(where).toEqual({ apiKey: ['headers'], channel: ['preRequest'], recordLocator: ['body'] });
  });

  it('variável gravada por script de passo anterior não falta', () => {
    const login = req('Login', scripts('', 'pm.environment.set("token", pm.response.json().t)'));
    const use = req('Use', { headers: [{ key: 'Authorization', value: 'Bearer {{token}}', enabled: true }] });
    expect(checkMissingVariables([login, use], {}).missingCount).toBe(0);
  });

  it('gravada só por passo POSTERIOR falta, e diz quem grava', () => {
    const use = req('Use', { body: '{{token}}' });
    const login = req('Login', scripts('', 'pm.environment.set("token", "x")'));
    const report = checkMissingVariables([use, login], {});
    expect(report.requests[0].problems[0]).toMatchObject({ key: 'token', kind: 'missing', setLaterBy: ['Login'] });
  });

  it('o pre-request do próprio passo vale para o body', () => {
    const r = req('Signed', { body: '{{sig}}', ...scripts('pm.variables.set("sig", "abc")') });
    expect(checkMissingVariables([r], {}).missingCount).toBe(0);
  });

  it('o post-response do próprio passo não vale para o body', () => {
    const r = req('Self', { body: '{{id}}', ...scripts('', 'pm.environment.set("id", 1)') });
    const p = checkMissingVariables([r], {}).requests[0].problems[0];
    expect(p).toMatchObject({ key: 'id', kind: 'missing' });
    expect(p.setLaterBy).toEqual(['Self (post-response)']);
  });

  it('separa vazia de inexistente e ignora dinâmicas e colunas de dados', () => {
    const r = req('R', { body: '{{empty}} {{$guid}} {{cpf}} {{nope}}' });
    const report = checkMissingVariables([r], { empty: '' }, { extraAvailable: ['cpf'] });
    expect(report.requests[0].problems.map(p => [p.key, p.kind])).toEqual([
      ['nope', 'missing'],
      ['empty', 'empty'],
    ]);
    expect(report.emptyCount).toBe(1);
  });

  it('auth: só confere os campos do tipo escolhido', () => {
    const none = req('None', { auth: { type: 'none', token: '{{oldToken}}' } });
    const bearer = req('Bearer', { auth: { type: 'bearer', token: '{{token}}' } });
    const report = checkMissingVariables([none, bearer], {});
    expect(report.missingKeys).toEqual(['token']);
    expect(report.requests[0].problems[0].where).toEqual(['auth']);
  });

  it('gRPC: target, mensagem e metadata', () => {
    const g: CollectionItem = {
      id: 'g', name: 'Grpc', type: 'request', protocol: 'grpc',
      grpc: {
        target: '{{host}}', useTls: false, method: 'a.B/C', message: '{"id":"{{id}}"}',
        metadata: [{ key: 'auth', value: '{{tok}}', enabled: true }], schemaSource: 'reflection',
      },
    };
    expect(checkMissingVariables([g], { host: 'h' }).missingKeys).toEqual(['id', 'tok']);
  });
});

describe('variablesSetBefore (checklist do Runner)', () => {
  it('o que um passo anterior grava, com o nome dele; o Pre-request vale pro próprio passo', () => {
    const login = req('Login', scripts('', 'pm.environment.set("token", pm.response.json().t)'));
    const order = req('Order', scripts('pm.environment.set("stamp", Date.now())', 'pm.environment.set("orderId", 1)'));
    const pay = req('Pay');
    const map = variablesSetBefore([login, order, pay]);
    expect(map.get(login.id)).toEqual({});
    expect(map.get(order.id)).toEqual({ token: 'Login', stamp: 'Order (Pre-request)' });
    expect(map.get(pay.id)).toEqual({ token: 'Login', stamp: 'Order', orderId: 'Order' });
  });
});

describe('as variáveis do checklist seguem a regra do Check variables', () => {
  const names = async (details: Partial<RequestDetails>) => {
    const { collectVariableNames } = await import('@/components/CollectionRunner/runCollectionRequest');
    return collectVariableNames(req('A', details).request!, 'GET');
  };
  it('só a auth em uso, o nome do header da API key e nomes com espaço', async () => {
    expect(await names({ auth: { type: 'none', token: '{{oldToken}}' } as any })).toEqual([]);
    expect(await names({ auth: { type: 'apikey', key: '{{header}}', value: '{{k}}' } as any })).toEqual(['header', 'k']);
    expect(await names({ url: 'http://x/{{order id}}?g={{$guid}}' })).toEqual(['order id']);
    // Variável só de script não é campo da request.
    expect(await names(scripts('pm.environment.get("x")'))).toEqual([]);
  });
  it('scriptOnlyReads: o que só o script lê, sem o que ele mesmo grava', () => {
    const item = req('A', { url: '{{base}}', ...scripts('pm.environment.get("orderId"); pm.environment.get("base"); pm.environment.set("n", pm.environment.get("n"))') });
    expect(scriptOnlyReads(item)).toEqual(['orderId']);
  });
});
