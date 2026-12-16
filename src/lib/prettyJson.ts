// ─────────────────────────────────────────────────────────────────────────
// JSON reindentado SEM passar os valores pelo JSON.parse.
//
// JSON.stringify(JSON.parse(texto)) reescreve o que mostra: um número além
// do limite do JS (12345678901234567891 → …567000), 10.10 → 10.1, e a chave
// repetida some. Num relatório de evidência ou na resposta do Runner, isso é
// mostrar um id que o servidor nunca devolveu. Aqui o parse só valida; a
// formatação mexe apenas no espaço entre os tokens.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Reindenta um JSON JÁ VALIDADO mexendo só no espaço entre os tokens — o
 * texto de cada string e número fica exatamente como veio. Mesmo formato do
 * JSON.stringify(v, null, 2): dois espaços, "a": 1, {} e [] vazios juntos.
 */
export function reindentJson(text: string): string {
  let out = '';
  let depth = 0;
  const newline = () => '\n' + '  '.repeat(depth);
  const isSpace = (ch: string | undefined) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      // A string inteira, com os escapes, como está.
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (isSpace(ch)) {
      continue;
    } else if (ch === '{' || ch === '[') {
      const close = ch === '{' ? '}' : ']';
      let j = i + 1;
      while (isSpace(text[j])) j++;
      if (text[j] === close) {
        out += ch + close;
        i = j;
      } else {
        depth++;
        out += ch + newline();
      }
    } else if (ch === '}' || ch === ']') {
      depth--;
      out += newline() + ch;
    } else if (ch === ',') {
      out += ',' + newline();
    } else if (ch === ':') {
      out += ': ';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * O texto formatado quando é JSON válido; senão, como veio (HTML, texto de
 * erro, corpo cortado no meio).
 */
export function prettyJsonText(text: string): string {
  const trimmed = text.trim();
  try {
    JSON.parse(trimmed);
  } catch {
    return text;
  }
  return reindentJson(trimmed);
}

/** O mesmo JSON sem espaço fora das strings — pra caber numa linha, sem tocar nos valores. */
export function compactJsonText(text: string): string {
  const trimmed = text.trim();
  try {
    JSON.parse(trimmed);
  } catch {
    return text;
  }
  let out = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < trimmed.length && trimmed[j] !== '"') j += trimmed[j] === '\\' ? 2 : 1;
      out += trimmed.slice(i, j + 1);
      i = j;
    } else if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      continue;
    } else {
      out += ch;
    }
  }
  return out;
}
