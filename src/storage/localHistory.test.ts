import { beforeEach, describe, expect, it, vi } from 'vitest';

// O "disco" do arquivo cifrado; `broken` = o app não conseguiu abri-lo/gravar.
const disk = vi.hoisted(() => ({ data: new Map<string, unknown>(), broken: false, failSave: false }));
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    private check() { if (disk.broken) throw new Error('no store'); }
    async get(k: string) { this.check(); return disk.data.get(k); }
    async set(k: string, v: unknown) { this.check(); disk.data.set(k, structuredClone(v)); }
    async delete(k: string) { this.check(); return disk.data.delete(k); }
    async keys() { this.check(); return [...disk.data.keys()]; }
    async entries() { this.check(); return [...disk.data.entries()]; }
    async save() { this.check(); if (disk.failSave) throw new Error('disk full'); }
  },
}));

const local = new Map<string, string>();
const entry = (savedAt: number, parsedBody: unknown = 'x') => ({ savedAt, status: 200, headers: {}, parsedBody, isBinary: false });
const response = (parsedBody: unknown) => ({ status: 200, headers: {}, parsedBody, isBinary: false });
const RESPONSES = 'devflow_response_history_';
const VARIABLES = 'devflow_variable_value_history';

/** Como abrir o app de novo: módulos novos, mesmo disco. */
async function open() {
  vi.resetModules();
  return { responses: await import('./responseHistoryStore'), variables: await import('./variableHistoryStore'), secure: await import('./secureLocal'), drafts: await import('./tabDraftsStore') };
}

beforeEach(() => {
  disk.data.clear();
  disk.broken = disk.failSave = false;
  local.clear();
  vi.stubGlobal('localStorage', {
    get length() { return local.size; },
    key: (i: number) => [...local.keys()][i] ?? null,
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('histórico de respostas', () => {
  it('traz o do localStorage, tira de lá e continua na próxima abertura', async () => {
    local.set(`${RESPONSES}r1`, JSON.stringify([entry(2), entry(1)]));
    local.set(`${RESPONSES}ruim`, '{quebrado');
    local.set('devflow_theme', 'dark');
    let { responses } = await open();
    await responses.loadResponseHistory();
    expect([...local.keys()]).toEqual(['devflow_theme']);
    ({ responses } = await open());
    await responses.loadResponseHistory();
    expect(responses.getResponseHistory('r1').map(e => e.savedAt)).toEqual([2, 1]);
  });

  it.each(['broken', 'failSave'] as const)('arquivo com problema (%s): mostra o antigo e não o apaga', async problem => {
    local.set(`${RESPONSES}r1`, JSON.stringify([entry(1)]));
    disk[problem] = true;
    const { responses } = await open();
    await responses.loadResponseHistory();
    expect(responses.getResponseHistory('r1')).toHaveLength(1);
    expect(local.has(`${RESPONSES}r1`)).toBe(true);
  });

  it('resposta que chega antes de o arquivo abrir não apaga as anteriores; guarda 5', async () => {
    disk.data.set('response:r1', [5, 4, 3, 2, 1].map(n => entry(n)));
    const { responses } = await open();
    responses.pushResponseHistory('r1', response('nova'));
    expect(responses.getResponseHistory('r1')[0].parsedBody).toBe('nova');
    await vi.waitFor(() => {
      const saved = disk.data.get('response:r1') as { savedAt: number; parsedBody: unknown }[];
      expect(saved.map(e => e.parsedBody)).toEqual(['nova', 'x', 'x', 'x', 'x']);
      expect(saved.slice(1).map(e => e.savedAt)).toEqual([5, 4, 3, 2]);
    });
  });

  it('acima do orçamento, a request mais antiga sai também do arquivo', async () => {
    const big = 'a'.repeat(120_000);
    for (let i = 1; i <= 6; i++) disk.data.set(`response:r${i}`, [entry(i, big)]);
    const { responses } = await open();
    await responses.loadResponseHistory();
    responses.pushResponseHistory('novo', response(big));
    await vi.waitFor(() => expect(disk.data.has('response:novo')).toBe(true));
    await vi.waitFor(() => expect(disk.data.has('response:r1')).toBe(false));
    expect(disk.data.has('response:r6')).toBe(true);
  });

  it('"Clear all history" limpa as respostas e deixa as variáveis', async () => {
    disk.data.set('response:r1', [entry(1)]);
    disk.data.set('variables', { token: ['a'] });
    const { responses } = await open();
    await responses.clearAllResponseHistory();
    expect(responses.getResponseHistory('r1')).toEqual([]);
    expect([...disk.data.keys()]).toEqual(['variables']);
  });
});

describe('histórico de variáveis', () => {
  it('traz o do localStorage, tira de lá e continua na próxima abertura', async () => {
    local.set(VARIABLES, JSON.stringify({ token: ['b', '', 'a'] }));
    expect(await (await open()).variables.loadVariableHistory()).toEqual({ token: ['b', 'a'] });
    expect(local.size).toBe(0);
    expect(await (await open()).variables.loadVariableHistory()).toEqual({ token: ['b', 'a'] });
  });

  it('versão antiga usada depois: junta, com o do arquivo na frente e no máximo 5', async () => {
    disk.data.set('variables', { token: ['4', '3', '2', '1'], só: ['x'] });
    local.set(VARIABLES, JSON.stringify({ token: ['6', '5', '4'], outra: ['y'] }));
    expect(await (await open()).variables.loadVariableHistory()).toEqual({ token: ['4', '3', '2', '1', '6'], só: ['x'], outra: ['y'] });
  });

  it.each(['broken', 'failSave'] as const)('arquivo com problema (%s): usa o antigo e não o apaga', async problem => {
    local.set(VARIABLES, JSON.stringify({ token: ['a'] }));
    disk[problem] = true;
    expect(await (await open()).variables.loadVariableHistory()).toEqual({ token: ['a'] });
    expect(local.has(VARIABLES)).toBe(true);
  });
});

describe('secureLocal (rascunhos, clipboard da árvore, conversas do Claude)', () => {
  const DRAFTS = 'devflow_tab_drafts';

  it('traz o rascunho do localStorage, tira de lá; usado, não volta', async () => {
    local.set(DRAFTS, JSON.stringify({ r1: { id: 'r1', urlInput: 'editada' } }));
    let { secure, drafts } = await open();
    await secure.openSecureLocal();
    expect(local.size).toBe(0);
    ({ secure, drafts } = await open());
    await secure.openSecureLocal();
    expect(drafts.getTabDraft('r1')?.urlInput).toBe('editada');
    drafts.removeTabDraft('r1');
    await vi.waitFor(() => expect(disk.data.get('local:' + DRAFTS)).toBe('{}'));
  });

  it.each(['broken', 'failSave'] as const)('arquivo com problema (%s): lê o antigo e não o apaga', async problem => {
    local.set(DRAFTS, JSON.stringify({ r1: { id: 'r1' } }));
    disk[problem] = true;
    const { secure, drafts } = await open();
    await secure.openSecureLocal();
    expect(drafts.getTabDraft('r1')).not.toBeNull();
    expect(local.has(DRAFTS)).toBe(true);
  });

  it('o que muda enquanto o arquivo abre vale: gravado fica, apagado não volta', async () => {
    disk.data.set('local:devflow_tree_clipboard', 'velho');
    disk.data.set('local:devflow_tree_clipboard_cut', 'velho');
    local.set('devflow_tree_clipboard_cut', 'mais velho');
    const { secure } = await open();
    secure.secureLocal.setItem('devflow_tree_clipboard', 'novo');
    secure.secureLocal.removeItem('devflow_tree_clipboard_cut');
    await secure.openSecureLocal();
    expect(secure.secureLocal.getItem('devflow_tree_clipboard')).toBe('novo');
    expect(secure.secureLocal.getItem('devflow_tree_clipboard_cut')).toBeNull();
    await vi.waitFor(() => expect([...disk.data]).toEqual([['local:devflow_tree_clipboard', 'novo']]));
    expect(local.size).toBe(0);
  });
});
