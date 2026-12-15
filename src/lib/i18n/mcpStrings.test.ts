import { describe, expect, it } from 'vitest';
import { mcpStrings } from './mcpStrings';
import { diagnose } from '@/mcp/claudeRegistration';

describe('textos da página do MCP', () => {
  it('português traz as mesmas chaves e textos próprios', () => {
    const en = mcpStrings('en');
    const pt = mcpStrings('pt-BR');
    expect(Object.keys(pt).sort()).toEqual(Object.keys(en).sort());
    expect(pt.connect).toBe('Conectar ao Claude Code');
    expect(pt.ago(90_000)).toBe('há 2 min');
    expect(pt.active(1)).toBe('1 ativa');
    expect(pt.oldTokenExpired(2, 'Claude Code, Codex')).toMatch(/^2 sessões \(Claude Code, Codex\) usaram o token anterior/);
  });

  it('o diagnóstico do teste sai no idioma escolhido', () => {
    const out = diagnose(
      { appPort: 37650, list: { status: 'failed', url: 'http://127.0.0.1:49673/mcp' }, userUrl: null, local: [], rejectedDuringTest: false },
      mcpStrings('pt-BR').diag
    );
    expect(out[0].message).toBe('O Claude Code aponta para a porta 49673, mas o DevFlow está na 37650. Clique em "Conectar ao Claude Code".');
  });
});
