import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { classifyError } from './mcpCallLog';

// ─────────────────────────────────────────────────────────────────────────
// Toda mensagem de erro das ferramentas do MCP precisa cair num código que diga ao
// agente o que fazer. RUNTIME tem a dica "se repetir, chame o get_mcp_status" —
// certa só pra falha de fora ou do app. Em cinco rodadas seguidas apareceram
// mensagens novas de argumento, de "nada pra ler" ou de "pergunte ao usuário" em
// RUNTIME, e o agente ia diagnosticar a conexão (os laços de get_mcp_status do
// Azul EngAI). Este teste lê os throws do código: quem escrever uma mensagem nova
// no código errado vê aqui qual e onde — ajuste a frase (ou o classificador), ou,
// se for mesmo falha de fora, ponha na lista abaixo.
// ─────────────────────────────────────────────────────────────────────────

const FILES = [
  'src/mcp/mcpTools.ts',
  'src/mcp/treeEdit.ts',
  'src/mcp/flowSources.ts',
  'src/mcp/flowRecipes/applyRecipe.ts',
  'src/mcp/flowRecipes/index.ts',
  'src/mcp/mcpPrompts.ts',
  'src/components/LoadTest/resolveTokenSteps.ts',
];

/** RUNTIME de propósito: falha de fora (login recusado) ou do app, ou o repasse do erro original. */
const RUNTIME_ON_PURPOSE = [/^$/, /^Could not get the token of/, /^The recipe includes .* which this DevFlow does not ship/];

/** O texto literal de cada `throw new Error(...)`: as partes de string, com cada ${…} trocado por "7". */
function thrownMessages(file: string): string[] {
  const src = readFileSync(join(process.cwd(), file), 'utf8');
  const out: string[] = [];
  let i = 0;
  while ((i = src.indexOf('throw new Error(', i)) >= 0) {
    i += 'throw new Error('.length;
    let depth = 1;
    let quote: string | null = null;
    let current = '';
    const parts: string[] = [];
    for (let j = i; j < src.length && depth > 0; j++) {
      const c = src[j];
      if (quote) {
        if (c === '\\') {
          current += src[j + 1];
          j++;
        } else if (c === quote) {
          parts.push(current);
          current = '';
          quote = null;
        } else current += c;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
    }
    out.push(
      parts
        .join(' ')
        .replace(/\$\{[^}]*\}/g, '7')
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return out;
}

describe('código de cada mensagem de erro das ferramentas', () => {
  it('a varredura acha as mensagens (se cair a zero, o extrator quebrou)', () => {
    expect(FILES.flatMap(thrownMessages).length).toBeGreaterThan(100);
  });

  it('nenhuma cai em RUNTIME sem ser de propósito', () => {
    const wrong = FILES.flatMap(file =>
      thrownMessages(file)
        .filter(message => classifyError(message).code === 'RUNTIME')
        .filter(message => !RUNTIME_ON_PURPOSE.some(pattern => pattern.test(message)))
        .map(message => `${file}: ${message.slice(0, 140)}`)
    );
    expect(wrong, 'mensagens em RUNTIME (dica: get_mcp_status) — ajuste a frase ou o classificador').toEqual([]);
  });

  it('os erros dos casos de suíte chegam ao agente pelo create_flow, como VALIDATION', () => {
    // suiteCase.ts lança sem contexto; o create_flow junta "Step N: … Nothing was created."
    for (const message of thrownMessages('src/mcp/suiteCase.ts')) {
      expect(classifyError(`Step 3: ${message} Nothing was created.`).code, message).toBe('VALIDATION');
    }
  });
});
