// ─────────────────────────────────────────────────────────────────────────
// De um resultado da aba Tests até a linha do pm.test(...) que o gerou.
//
// O resultado só traz o NOME do teste. Aqui se procura, nos scripts da aba
// (Post-response primeiro, depois Pre-request), a chamada pm.test cujo
// primeiro argumento é um texto literal igual a esse nome. Nome repetido
// (dois pm.test "Status 200") usa a ordem: o 2º resultado com aquele nome é
// o 2º pm.test com aquele nome. Nome montado em tempo de execução
// ("code " + x) não tem como ser achado: volta null e quem chama só abre o
// script.
// ─────────────────────────────────────────────────────────────────────────

export type ScriptPhase = 'preRequest' | 'postResponse';

export interface TestLocation {
  phase: ScriptPhase;
  /** 1-based, como no editor. */
  line: number;
}

// O literal tem que ser o argumento INTEIRO (seguido de vírgula): em
// pm.test("code " + x, …) o nome só existe em tempo de execução.
const PM_TEST = /pm\s*\.\s*test\s*\(\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1(?=\s*,)/g;

/** O texto do literal JS ('...', "...", `...` sem ${}) como ele vale em tempo de execução. */
function unquote(quote: string, raw: string): string | null {
  if (quote === '`' && raw.includes('${')) return null;
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, esc: string) => {
    if (esc.startsWith('u{')) return String.fromCodePoint(parseInt(esc.slice(2, -1), 16));
    if (esc[0] === 'u' && esc.length === 5) return String.fromCharCode(parseInt(esc.slice(1), 16));
    if (esc[0] === 'x' && esc.length === 3) return String.fromCharCode(parseInt(esc.slice(1), 16));
    const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };
    return simple[esc] ?? esc;
  });
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Todas as chamadas pm.test com nome literal de um script, em ordem. */
export function testsInScript(script: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  for (const match of script.matchAll(PM_TEST)) {
    const name = unquote(match[1], match[2]);
    if (name !== null) out.push({ name, line: lineOf(script, match.index ?? 0) });
  }
  return out;
}

/**
 * Onde está o pm.test deste resultado. `occurrence` = quantos resultados
 * ANTES deste têm o mesmo nome (0 para o primeiro).
 */
export function findTestInScripts(
  scripts: { preRequest?: string; postResponse?: string } | undefined,
  name: string,
  occurrence = 0
): TestLocation | null {
  // Ordem de execução: o Pre-request roda antes, então os resultados dele
  // vêm primeiro na lista — conta as ocorrências por ele também.
  const phases: ScriptPhase[] = ['preRequest', 'postResponse'];
  let remaining = occurrence;
  const hits: TestLocation[] = [];
  for (const phase of phases) {
    for (const test of testsInScript(scripts?.[phase] ?? '')) {
      if (test.name === name) hits.push({ phase, line: test.line });
    }
  }
  if (hits.length === 0) return null;
  // Mais resultados com o nome que pm.test no código (ex.: um pm.test num
  // laço): fica no último achado, que é o mais provável.
  remaining = Math.min(remaining, hits.length - 1);
  return hits[remaining];
}
