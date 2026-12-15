import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, MCP_TOOLS } from './mcpTools';
import { LEAN_TOOL_NAMES, leanTools, noteHiddenTools } from './leanMode';
import { mcpInstructionsFor } from './useMcpServer';

describe('modo enxuto: ferramentas fora da lista', () => {
  it('descrições que citam uma ferramenta fora da lista dizem que ela pode ser chamada pelo nome', () => {
    const lean = leanTools(MCP_TOOLS);
    const lastRun = JSON.stringify(lean.find(t => t.name === 'get_last_run'));
    expect(lastRun).toMatch(/get_response \(not in this list — call it by name\)/);
    // A lista completa não muda.
    expect(JSON.stringify(MCP_TOOLS.find(t => t.name === 'get_last_run'))).not.toMatch(/not in this list/);
    // Toda citação de ferramenta escondida nas descrições enxutas vem anotada.
    const hidden = MCP_TOOLS.map(t => t.name).filter(n => !LEAN_TOOL_NAMES.includes(n));
    for (const tool of lean) {
      const text = JSON.stringify(tool);
      for (const name of hidden) {
        const first = text.search(new RegExp(`\b${name}\b`));
        if (first >= 0) expect(text.slice(first, first + name.length + 13), `${tool.name} → ${name}`).toBe(`${name} (not in this`);
      }
    }
  });

  it('erro que manda usar uma ferramenta fora da lista também (antes: "Use get_example …" sem saber que existe)', async () => {
    const ctx = (lean: boolean): any => ({
      mcp: { appVersion: 't', port: 1, token: 'current', previousTokenAcceptedUntil: null, otherInstancePort: null, sessions: 1, recentErrors: [], lean },
      workspace: 'w',
      collections: [{ id: 'r', name: 'Req', type: 'request', request: { url: 'http://x' }, item: [{ id: 'ex1', name: 'Ok 200', type: 'example' }] }],
      environments: [],
      tabs: [],
      activeTabId: null,
      consoleLogs: [],
    });
    await expect(executeMcpTool('get_request', { requestId: 'ex1' }, ctx(true))).rejects.toThrow(/get_example \(not in this list — call it by name\)/);
    await expect(executeMcpTool('get_request', { requestId: 'ex1' }, ctx(false))).rejects.toThrow(/Use get_example with/);
  });

  it('anota só a primeira citação, uma vez', () => {
    expect(noteHiddenTools('use get_example, then get_example again', ['get_example'])).toBe(
      'use get_example (not in this list — call it by name), then get_example again'
    );
    expect(noteHiddenTools(noteHiddenTools('get_example', ['get_example']), ['get_example'])).toBe('get_example (not in this list — call it by name)');
  });

  it('as instruções do enxuto dizem como pedir mais em cada ferramenta resumida', () => {
    const text = mcpInstructionsFor(true);
    for (const hint of ['explain_failure maxBodyChars', 'run_request maxBodyBytes', 'list_folders offset', 'detail: "full"', 'full: true']) {
      expect(text).toContain(hint);
    }
  });
});
