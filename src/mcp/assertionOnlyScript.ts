// ─────────────────────────────────────────────────────────────────────────
// "Este script só faz asserções?" — a resposta decide se um script escrito
// pelo agente roda sem perguntar ao usuário (ver agentApprovals).
//
// Procurar no texto por "lê um segredo" não funciona: em JS há infinitas
// formas de escrever pm.environment.get('token') ('to' + 'ken', pm['environ'
// + 'ment'], um alias…). Então a regra é a inversa: só passa o que usa
// EXCLUSIVAMENTE a lista abaixo — status, body da resposta e comparações. Sem
// environment, sem pm.request, sem console, sem colchete, sem codificar texto.
// Qualquer coisa fora da lista (ou que o leitor não entenda) = pergunta.
// ─────────────────────────────────────────────────────────────────────────

type Token = { kind: 'word' | 'string' | 'number' | 'punct'; text: string };

function tokenize(code: string): Token[] | null {
  const out: Token[] = [];
  // Sem crase (interpolação), regex nem barra invertida fora de string.
  const pattern =
    /\s+|\/\/.*|\/\*[\s\S]*?\*\/|("(?:[^"\\\n\r]|\\.)*"|'(?:[^'\\\n\r]|\\.)*')|(\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*)|(=>|[{}();,.:=<>!&|?])/y;
  let at = 0;
  while (at < code.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(code);
    if (!match) return null;
    if (match[1] !== undefined) out.push({ kind: 'string', text: match[1] });
    else if (match[2] !== undefined) out.push({ kind: 'number', text: match[2] });
    else if (match[3] !== undefined) out.push({ kind: 'word', text: match[3] });
    else if (match[4] !== undefined) out.push({ kind: 'punct', text: match[4] });
    at = pattern.lastIndex;
  }
  return out;
}

const KEYWORDS = new Set(['function', 'var', 'let', 'const', 'return', 'true', 'false', 'null', 'undefined', 'if', 'else']);
/** O que pode ser CHAMADO: as asserções e percorrer uma lista. */
const CALLS = new Set([
  'test', 'expect', 'json', 'status', 'property', 'eql', 'equal', 'equals', 'include', 'contain', 'a', 'an', 'above', 'below',
  'least', 'most', 'lengthOf', 'oneOf', 'map', 'filter', 'some', 'every', 'find', 'function', 'if',
]);
/** pm.response.<isto>. Headers ficam de fora: trazem cookie e token. */
const RESPONSE_MEMBERS = new Set(['json', 'code', 'to', 'responseTime']);
const BANNED_MEMBERS = new Set(['constructor', '__proto__', 'prototype', 'call', 'apply', 'bind', 'caller', 'callee', 'arguments']);

export function isAssertionOnlyScript(code: string): boolean {
  const tokens = tokenize(code);
  if (!tokens) return false;

  // Nomes que o próprio script declara (var x, function (x) {}, x => …).
  const declared = new Set<string>();
  tokens.forEach((token, i) => {
    if (token.kind !== 'word') return;
    const before = tokens[i - 1]?.text;
    const after = tokens[i + 1]?.text;
    if (before === 'var' || before === 'let' || before === 'const' || after === '=>') declared.add(token.text);
    if (before === '(' && after === ')' && (tokens[i - 2]?.text === 'function' || tokens[i + 2]?.text === '=>')) declared.add(token.text);
  });
  if (['pm', 'postman', 'globalThis', 'self', 'window', 'eval', 'Function'].some(name => declared.has(name))) return false;

  return tokens.every((token, i) => {
    const before = tokens[i - 1];
    const after = tokens[i + 1];
    // Só função, método ou asserção da lista pode ser chamada — nada de
    // f()(), nem de chamar o que o script guardou numa variável.
    if (token.text === '(' && token.kind === 'punct') {
      if (!before) return true;
      if (before.kind === 'word') return CALLS.has(before.text) || before.text === 'return';
      return before.kind === 'punct' && before.text !== ')' && before.text !== '}' && before.text !== '.';
    }
    if (token.kind !== 'word') return true;
    if (before?.kind === 'punct' && before.text === '.') {
      const owner = tokens[i - 2]?.text;
      if (BANNED_MEMBERS.has(token.text)) return false;
      if (owner === 'pm') return token.text === 'test' || token.text === 'expect' || token.text === 'response';
      if (owner === 'response' && tokens[i - 4]?.text === 'pm') return RESPONSE_MEMBERS.has(token.text);
      return true;
    }
    // pm só como pm.test / pm.expect / pm.response.x: sem alias, sem desestruturar.
    if (token.text === 'pm') {
      if (after?.text !== '.') return false;
      return tokens[i + 2]?.text !== 'response' || tokens[i + 3]?.text === '.';
    }
    return KEYWORDS.has(token.text) || declared.has(token.text);
  });
}
