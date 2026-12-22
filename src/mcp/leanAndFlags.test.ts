import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, MCP_TOOLS, normalizeToolArgs } from './mcpTools';
import { defaultBodyChars, isLeanClient, LEAN_TOOL_NAMES, leanTools } from './leanMode';
import { isLeanCall, mcpInstructionsFor, MCP_INSTRUCTIONS } from './useMcpServer';
import { permissionDenial } from './agentControl';

const ctx = (): any => ({
  workspace: 'Barramento B2B - Dev',
  collections: [],
  environments: [{ id: 'e', name: '5by5', values: [] }],
  activeEnvironmentName: '5by5',
  tabs: [],
  activeTabId: null,
  consoleLogs: [],
  addCollectionItem: vi.fn(),
  updateCollectionItem: vi.fn(),
  applyEnvironmentChanges: vi.fn(),
});

describe('sim/não mandados como texto', () => {
  it('"dryRun": "true" simula (antes: era tratado como criação de verdade)', async () => {
    const out: any = await executeMcpTool('create_flow_from_recipe', { id: 'b2b-reserva-paga', answers: { route: 'VCP → SDU', pax: '1' }, dryRun: 'true' }, ctx());
    expect(out.dryRun).toBe(true);
  });

  it('"false" vira false, 1/0 e caixa diferente também; outro texto é recusado dizendo o que mandar', () => {
    expect(normalizeToolArgs('get_oauth2_token', { requestId: 'r', forceNew: 'false' }).forceNew).toBe(false);
    expect(normalizeToolArgs('run_collection', { folderId: 'f', stopOnFailure: 'FALSE', isolated: 'True', retries: '2' })).toEqual({ folderId: 'f', stopOnFailure: false, isolated: true, retries: '2' });
    expect(normalizeToolArgs('run_collection', { folderId: 'f', stopOnFailure: 1 }).stopOnFailure).toBe(true);
    expect(() => normalizeToolArgs('create_flow_from_recipe', { id: 'x', dryRun: 'sim' })).toThrow(/dryRun must be true or false \(got "sim"\). Example: \{"dryRun": true\}/);
    // Sem nada a converter: o mesmo objeto.
    const same = { folderId: 'x', stopOnFailure: true };
    expect(normalizeToolArgs('run_collection', same)).toBe(same);
  });

  it('simulação com edição desligada passa, mesmo com "true" em texto', () => {
    const off = { editTree: false, runRequests: true } as any;
    expect(permissionDenial('create_flow_from_recipe', off, normalizeToolArgs('create_flow_from_recipe', { id: 'x', dryRun: 'true' }))).toBeNull();
  });
});

describe('modo enxuto (Azul EngAI)', () => {
  it('lista reduzida, só ferramentas que existem, e bem menor que a completa', () => {
    const lean = leanTools(MCP_TOOLS);
    expect(lean.map(t => t.name)).toEqual([...LEAN_TOOL_NAMES]);
    const size = (list: typeof MCP_TOOLS) => JSON.stringify(list.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))).length;
    expect(size(lean)).toBeLessThan(size(MCP_TOOLS) * 0.7);
  });

  it('reconhece o cliente pela marca que o DevFlow grava na config dele', () => {
    expect(isLeanClient('azul-engai')).toBe(true);
    expect(isLeanClient(undefined, 'Azul EngAI')).toBe(true);
    expect(isLeanClient(undefined, 'Claude Code')).toBe(false);
  });

  it('reconhece pelo header OU pelo user agent, igual ao painel de conexões (antes: regex próprio, mais estrito, divergia)', () => {
    expect(isLeanCall({ clientTag: 'azul-engai' } as any)).toBe(true);
    // Sem o cabeçalho (config antiga), mas com "EngAI" no user agent sem o
    // prefixo "azul" — o painel de conexões (friendlyClientName) já reconhecia,
    // o regex antigo daqui não.
    expect(isLeanCall({ userAgent: 'EngAI/1.0' } as any)).toBe(true);
    expect(isLeanCall({ userAgent: 'claude-code/2.1.3' } as any)).toBe(false);
    expect(isLeanCall(undefined)).toBe(false);
  });

  it('instruções certas pro Azul (antes: "abra uma sessão nova do Claude Code")', () => {
    const azul = mcpInstructionsFor(true);
    expect(azul).not.toMatch(/NEW Claude Code session/);
    expect(azul).toMatch(/restart Azul EngAI/);
    expect(azul).toMatch(/reduced tool list/);
    expect(mcpInstructionsFor(false)).toBe(MCP_INSTRUCTIONS);
  });

  it('corpo padrão menor no get_last_run', () => {
    expect([defaultBodyChars(true, false), defaultBodyChars(true, true)]).toEqual([1_000, 4_000]);
    expect([defaultBodyChars(false, false), defaultBodyChars(false, true)]).toEqual([3_000, 20_000]);
  });
});
