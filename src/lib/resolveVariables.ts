// ─────────────────────────────────────────────────────────────────────────
// Troca {{variavel}} pelo valor — UMA regra pro envio do Send, do Runner (e,
// por ele, do run_request/run_collection do MCP) e dos campos de OAuth2.
//
// Antes eram cópias, e divergiam: o Send fazia várias passadas (variável cujo
// valor tem outra — baseUrl = "{{protocol}}://api…"), o Runner e o OAuth2
// faziam uma só e mandavam "{{protocol}}" literal. A mesma request passava no
// Send e falhava no Runner.
//
// Variáveis dinâmicas do Postman ({{$guid}}, {{$timestamp}}…), comuns em
// collection importada, eram mandadas como texto. As mais usadas agora têm
// valor; cada ocorrência gera um novo, como no Postman. Uma variável do
// environment com o mesmo nome ganha da dinâmica.
// ─────────────────────────────────────────────────────────────────────────

const VAR = /\{\{(.*?)\}\}/g;
const MAX_PASSES = 10;

const DYNAMIC: Record<string, () => string> = {
  $guid: () => crypto.randomUUID(),
  $randomUUID: () => crypto.randomUUID(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1001)),
};

/** Nomes das variáveis dinâmicas que o envio resolve. */
export const DYNAMIC_VARIABLES: ReadonlySet<string> = new Set(Object.keys(DYNAMIC));

export function resolveVariables(text: string, env: Record<string, string>): string {
  if (!text) return '';
  let result = text;
  // Várias passadas: o valor de uma variável pode trazer outra. O limite
  // evita laço em referência circular (a = "{{b}}", b = "{{a}}").
  for (let i = 0; i < MAX_PASSES; i++) {
    let changed = false;
    result = result.replace(VAR, (match, raw: string) => {
      const key = raw.trim();
      if (!(key in env)) return match;
      changed = true;
      return env[key];
    });
    if (!changed) break;
  }
  // O que sobrou e é dinâmica conhecida ganha valor; o resto fica como está
  // (e aparece como "{{nome}}" na request enviada, como sempre).
  return result.replace(VAR, (match, raw: string) => {
    const make = DYNAMIC[raw.trim()];
    return make ? make() : match;
  });
}
