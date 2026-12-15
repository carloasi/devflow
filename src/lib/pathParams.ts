// ─────────────────────────────────────────────────────────────────────────
// `:nome` no caminho da URL — UMA regra pro envio, a tabela de Path Variables,
// a barra de URL, o "Copy URL", o Load Test e o HTML do flow.
//
// O nome vai até a próxima barra, com hífen no meio ("/:journey-key"), como no
// Postman. Sem o hífen, abrir Params trocava "journey-key = 7" por uma linha
// "journey" vazia, e a request saía como "/-key". Hífen solto no fim não é do
// nome: "/:from-:to" são duas variáveis.
// ─────────────────────────────────────────────────────────────────────────

const NAME = '[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*';

/**
 * Onde o caminho acaba: no primeiro "?" ou "#" fora de {{...}}. Depois dele,
 * ":nome" é texto da query ("?next=/:id", "?t=10:30") — antes era destacado
 * na barra e trocado no envio, sem aparecer na tabela de Path Variables.
 */
export function pathEnd(url: string): number {
  const masked = url.replace(/\{\{[^{}]*\}\}/g, m => ' '.repeat(m.length));
  const end = masked.search(/[?#]/);
  return end < 0 ? url.length : end;
}

/** Troca cada `:nome` do caminho pelo que `value` devolver; undefined deixa como está. */
export function replacePathParams(url: string, value: (name: string) => string | undefined): string {
  const end = pathEnd(url);
  const path = url.slice(0, end).replace(new RegExp(`:(${NAME})`, 'g'), (match, name: string) => value(name) ?? match);
  return path + url.slice(end);
}

/** Os nomes em `/:nome`, na ordem. Só depois de barra: a porta não conta. */
export function pathParamNames(path: string): string[] {
  return [...path.matchAll(new RegExp(`/:(${NAME})`, 'g'))].map(m => m[1]);
}

/**
 * Divide a URL em texto e tokens ({{variável}} e, só no caminho, /:nome):
 * tokens nos índices ímpares.
 */
export function splitUrlTokens(url: string): string[] {
  const end = pathEnd(url);
  const path = url.slice(0, end).split(new RegExp(`(\\{\\{[^{}]+\\}\\}|/:${NAME})`, 'g'));
  if (end === url.length) return path;
  // Na query só {{variável}} é token. O fim do caminho e o começo da query
  // são um texto só, pra os tokens continuarem nos índices ímpares.
  const rest = url.slice(end).split(/(\{\{[^{}]+\}\})/g);
  return [...path.slice(0, -1), path[path.length - 1] + rest[0], ...rest.slice(1)];
}
