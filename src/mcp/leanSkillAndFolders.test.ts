import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, MCP_TOOLS } from './mcpTools';
import { LEAN_TOOL_NAMES } from './leanMode';

describe('lista enxuta x skill', () => {
  it('toda ferramenta que a skill manda usar está na lista enxuta (exceto create_request, explicado nela)', () => {
    const dir = '.claude/skills/criar-fluxo-devflow';
    const files = ['SKILL.md', 'CHECKLIST.md', ...readdirSync(join(dir, 'modes')).map(f => join('modes', f))];
    const text = files.map(f => readFileSync(join(dir, f), 'utf8')).join('\n');
    const cited = MCP_TOOLS.map(t => t.name).filter(name => (text.match(new RegExp(`\b${name}\b`, 'g')) ?? []).length >= 2);
    const missing = cited.filter(name => !LEAN_TOOL_NAMES.includes(name) && name !== 'create_request');
    // Antes: list_requests, duplicate_request, get_script_api e list_environments ficavam de fora.
    expect(missing.filter(n => ['list_requests', 'duplicate_request', 'get_script_api', 'list_environments'].includes(n))).toEqual([]);
    expect(text).toMatch(/Nessa lista não aparece `create_request`/);
  });
});

describe('list_folders em página, com documentação curta', () => {
  const folders = Array.from({ length: 130 }, (_, i) => ({ id: `f${i}`, name: `Flow ${i}`, type: 'folder', item: [], description: 'x'.repeat(i === 0 ? 1000 : 10) }));
  const ctx = (lean?: boolean): any => ({ workspace: 'W', collections: folders, environments: [], tabs: [], activeTabId: null, consoleLogs: [], ...(lean ? { mcp: { lean: true } } : {}) });

  it('100 por página (50 no modo enxuto), com o total e como pedir a próxima (antes: todas de uma vez)', async () => {
    const out: any = await executeMcpTool('list_folders', {}, ctx());
    expect(out.total).toBe(130);
    expect(out.folders).toHaveLength(100);
    expect(out.note).toMatch(/Showing 1–100 of 130.*offset: 100/);
    const next: any = await executeMcpTool('list_folders', { offset: 100 }, ctx());
    expect(next.folders).toHaveLength(30);
    expect(next.note).toBeUndefined();
    expect(((await executeMcpTool('list_folders', {}, ctx(true))) as any).folders).toHaveLength(50);
  });

  it('documentação cortada em 200 caracteres na listagem', async () => {
    const out: any = await executeMcpTool('list_folders', { search: 'Flow 0' }, ctx());
    expect(out.folders[0].description).toHaveLength(201);
    expect(out.folders[0].description.endsWith('…')).toBe(true);
  });
});
