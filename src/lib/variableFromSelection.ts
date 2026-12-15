// "Criar variável da seleção" (Ctrl+Espaço no body): o que dá pra criar a
// partir do texto selecionado, e o que fica no lugar dele.

export interface SelectionVariable {
  name: string;
  /** Valor inicial; null = a seleção é só um nome (nasce vazia, e uma que já exista fica como está). */
  value: string | null;
  replacement: string;
}

// "chave": valor, com os espaços e a vírgula em volta (pra devolver iguais).
const KEY_VALUE = /^(\s*)"([^"]+)"(\s*:\s*)([\s\S]+?)(,?)(\s*)$/;
// Um trecho de JSON ou várias linhas não são nome de variável. A vírgula
// entra aqui também: arrastar a seleção um caractere além do valor (bem fácil
// de fazer, pegando a vírgula que separa os campos do JSON) criava uma
// variável chamada literalmente "SDU," em vez de rejeitar a seleção.
const NOT_A_NAME = /[{}[\]",\r\n]/;

function isOneJsonValue(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * null = a seleção não é UM par nem um nome. Duas propriedades juntas viravam
 * `"a": {{a}}` (a segunda sumia do body), e um objeto inteiro virava uma
 * variável com o JSON no nome.
 */
export function variableFromSelection(text: string): SelectionVariable | null {
  const pair = text.match(KEY_VALUE);
  if (pair) {
    const [, leading, rawKey, separator, raw, comma, trailing] = pair;
    const name = rawKey.trim();
    if (!name || NOT_A_NAME.test(name) || !isOneJsonValue(raw)) return null;
    const isString = raw.startsWith('"');
    const token = isString ? `"{{${name}}}"` : `{{${name}}}`;
    return {
      name,
      value: isString ? raw.slice(1, -1) : raw,
      replacement: `${leading}"${name}"${separator}${token}${comma}${trailing}`,
    };
  }

  const quoted = text.length >= 2 && text.startsWith('"') && text.endsWith('"');
  const name = (quoted ? text.slice(1, -1) : text).trim();
  if (!name || NOT_A_NAME.test(name)) return null;
  return { name, value: null, replacement: quoted ? `"{{${name}}}"` : `{{${name}}}` };
}
