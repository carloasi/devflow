import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { MCP_TOOLS } from './mcpTools';

// Cada descrição traz um "Example: {…}". Exemplo velho (parâmetro renomeado,
// obrigatório que sumiu, JSON quebrado) é uma das maiores causas de erro de
// agente menor — ele copia o exemplo. Este teste confere todos contra o schema.

function exampleOf(description: string): string | null {
  const at = description.lastIndexOf('Example: {');
  if (at < 0) return null;
  const text = description.slice(at + 'Example: '.length);
  // O JSON vai até a chave que fecha a primeira (contando aninhamento e strings).
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(0, i + 1);
  }
  return text;
}

describe('exemplos das descrições das ferramentas', () => {
  const tools = MCP_TOOLS as { name: string; description: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }[];

  it('toda ferramenta com parâmetro obrigatório tem um exemplo', () => {
    const missing = tools.filter(t => (t.inputSchema.required ?? []).length > 0 && !exampleOf(t.description)).map(t => t.name);
    expect(missing).toEqual([]);
  });

  for (const tool of tools) {
    const example = exampleOf(tool.description);
    if (!example) continue;
    it(`${tool.name}: o exemplo é JSON válido, só usa parâmetros que existem e traz os obrigatórios`, () => {
      let parsed: Record<string, unknown>;
      expect(() => (parsed = JSON.parse(example))).not.toThrow();
      const known = Object.keys(tool.inputSchema.properties ?? {});
      const unknown = Object.keys(parsed!).filter(k => !known.includes(k));
      expect(unknown, `parâmetros que não existem no schema de ${tool.name}`).toEqual([]);
      const required = tool.inputSchema.required ?? [];
      expect(required.filter(r => !(r in parsed!)), `obrigatórios ausentes no exemplo de ${tool.name}`).toEqual([]);
    });
  }
});
