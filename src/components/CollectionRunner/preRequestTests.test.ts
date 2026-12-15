import { beforeEach, describe, expect, it, vi } from 'vitest';

// Sandbox de script e HTTP de mentira: o Pre-request roda 1 teste (que falha),
// o Post-response roda 2.
const invoke = vi.fn(async (cmd: string, args: any) => {
  if (cmd === 'execute_script_backend') {
    const isPre = args.context.response === null;
    return {
      env: args.context.env,
      tests: isPre
        ? [{ name: 'Localizador do crédito disponível', passed: false, message: 'expected "" to match' }]
        : [
            { name: 'Pagamento CF bloqueado', passed: true, message: '' },
            { name: 'Notification Name.NoMatches', passed: false, message: 'x' },
          ],
      logs: [],
      setVariables: [],
      ...(args.script.includes('throw') ? { scriptError: 'boom' } : {}),
    };
  }
  if (cmd === 'make_http_request') return { status: 400, body: '{"notifications":[]}', headers: {} };
  // Outras chamadas (ex. de módulos na importação): irrelevantes aqui.
  return undefined;
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (cmd: string, args: any) => invoke(cmd, args) }));

import { runCollectionRequest } from './runCollectionRequest';
import type { CollectionItem } from '@/app/types/CollectionItem';

const item = (pre: string) =>
  ({
    id: 'r', name: '17 - Payments', type: 'request', method: 'POST',
    request: {
      url: 'http://x/pay', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '{}', bodyType: 'raw',
      auth: { type: 'noauth' }, scripts: { preRequest: pre, postResponse: 'pm.test("x", () => {})' },
    },
  }) as unknown as CollectionItem;

beforeEach(() => invoke.mockClear());

describe('testes do Pre-request no Runner', () => {
  it('entram no resultado, antes dos do Post-response', async () => {
    const out = await runCollectionRequest(item('pm.test("a", () => {})'), {});
    expect(out.tests.map(t => [t.name, t.passed, t.phase])).toEqual([
      ['Localizador do crédito disponível', false, 'pre-request'],
      ['Pagamento CF bloqueado', true, 'post-response'],
      ['Notification Name.NoMatches', false, 'post-response'],
    ]);
  });

  it('Pre-request que lança aborta o passo, mas os testes que rodaram aparecem', async () => {
    const out = await runCollectionRequest(item('throw new Error("x")'), {});
    expect(out.status).toBe('error');
    expect(out.tests.map(t => t.name)).toEqual(['Localizador do crédito disponível']);
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'make_http_request')).toBe(false);
  });
});
