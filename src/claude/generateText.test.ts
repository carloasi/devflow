import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  // (comando, argumentos) tipados pra o teste ler mock.calls[i][0].
  invoke: vi.fn(async (...call: [string, unknown?]): Promise<unknown> => {
    void call;
    return 'ok';
  }),
  secret: { resolve: null as null | ((v: string) => void) },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }));
vi.mock('./binaryPath', () => ({ claudeBinaryPath: () => undefined }));
vi.mock('./useClaudeAuth', () => ({ CLAUDE_API_KEY_SECRET: 'k', readClaudeAuthMode: () => 'apiKey', readClaudeIsolated: () => false }));
// Ler a chave no cofre leva um tempo: o teste decide quando ela chega.
vi.mock('@/lib/secureStorage', () => ({ getSecret: () => new Promise<string>(r => { h.secret.resolve = r; }) }));

import { cancelGeneration, generateWithClaude, isClaudeMissing, unwrapMarkdown } from './generateText';
import { buildDocsPrompt, buildFolderDocsPrompt } from '@/lib/docsPrompt';

beforeEach(() => h.invoke.mockClear());

describe('Write with AI — geração', () => {
  it('Cancel antes de a geração chegar no Rust (lendo a chave) não deixa o Claude rodar', async () => {
    const running = generateWithClaude('PERGUNTA', 'run-1');
    cancelGeneration('run-1');
    h.secret.resolve!('sk-test');
    await expect(running).rejects.toBe('Cancelled');
    expect(h.invoke.mock.calls.map(c => c[0])).toEqual(['claude_generate_cancel']);
  });

  it('sem cancelamento, gera normalmente (e um run cancelado antes não afeta o próximo)', async () => {
    const running = generateWithClaude('PERGUNTA', 'run-2');
    h.secret.resolve!('sk-test');
    await expect(running).resolves.toBe('ok');
    expect(h.invoke).toHaveBeenCalledWith('claude_generate', expect.objectContaining({ runId: 'run-2', apiKey: 'sk-test' }));
  });

  it('"Claude Code não encontrado" só quando o programa não inicia', () => {
    expect(isClaudeMissing('Could not start the claude CLI: program not found')).toBe(true);
    expect(isClaudeMissing('API Error: 404 model claude-x not found')).toBe(false);
    expect(isClaudeMissing('Not Found')).toBe(false);
  });

  it('tira a cerca ```markdown mesmo com uma frase antes ou depois', () => {
    expect(unwrapMarkdown('Aqui está a documentação:\n\n```markdown\n## Para que serve\nCria.\n```')).toBe('## Para que serve\nCria.');
    expect(unwrapMarkdown('```md\n## T\n```\n\nQuer que eu ajuste algo?')).toBe('## T');
    // Bloco json dentro da doc fica.
    expect(unwrapMarkdown('Segue:\n```markdown\n## Body\n```json\n{"a":1}\n```\n```')).toBe('## Body\n```json\n{"a":1}\n```');
    // Doc de verdade com um exemplo de markdown no meio não é "desembrulhada".
    const doc = '## Formato\n\nO campo aceita markdown.\n\nExemplo:\n```markdown\n**x**\n```';
    expect(unwrapMarkdown(doc)).toBe(doc);
  });

  it('a URL vai pra pergunta sem a chave escrita na query string', () => {
    const prompt = buildDocsPrompt({
      name: 'Order', method: 'GET', url: 'https://api.x.com/orders?subscription-key=abc123&page=1',
      headerNames: [], language: 'pt-BR',
    });
    expect(prompt).not.toContain('abc123');
    expect(prompt).toContain('page=1');
    const folder = buildFolderDocsPrompt({
      name: 'Flow', language: 'en',
      steps: [{ name: 'Token', method: 'POST', url: '{{base}}/token?client_secret=s3cr3t', summary: '' }],
    });
    expect(folder).not.toContain('s3cr3t');
  });

  it('a doc atual também vai sem segredo colado nela (request e pasta)', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    const prompt = buildDocsPrompt({
      name: 'Order', method: 'GET', url: '/x', headerNames: [], language: 'pt-BR',
      current: `Exemplo: Authorization: Bearer ${jwt}`,
    });
    expect(prompt).not.toContain(jwt);
    expect(prompt).toContain('Exemplo: Authorization: Bearer');
    const folder = buildFolderDocsPrompt({ name: 'Flow', language: 'en', steps: [], current: `token ${jwt}` });
    expect(folder).not.toContain(jwt);
  });
});
