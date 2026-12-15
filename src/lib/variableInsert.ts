// Onde a variável escolhida na lista entra na URL (UrlInputWithVariables).

/** Trecho clicado que a escolha substitui; `start` = posição no texto. */
export interface TokenTarget {
  start: number;
  text: string;
}

/** `start`/`end`: onde a variável ficou no texto novo. */
export interface InsertedVariable {
  value: string;
  start: number;
  end: number;
}

/**
 * Com `target`, troca aquele trecho (a mesma variável pode aparecer duas vezes
 * na URL, então pelo texto não dá). Sem ele, completa o "{{" aberto antes do
 * cursor; sem "{{" aberto só insere — antes apagava tudo desde a última
 * variável, ou um caractere da URL.
 */
export function insertVariable(value: string, caret: number, key: string, target?: TokenTarget | null): InsertedVariable {
  const token = `{{${key}}}`;
  const put = (start: number, end: number): InsertedVariable => ({
    value: value.slice(0, start) + token + value.slice(end),
    start,
    end: start + token.length,
  });

  if (target) {
    const end = target.start + target.text.length;
    if (value.slice(target.start, end) !== target.text) return { value, start: caret, end: caret };
    return put(target.start, end);
  }

  const before = value.slice(0, caret);
  const openIdx = before.lastIndexOf('{{');
  if (openIdx <= before.lastIndexOf('}}')) return put(caret, caret);
  // Cursor dentro de uma variável já fechada: o resto dela sai junto.
  const rest = /^[^{}/?&]*\}\}/.exec(value.slice(caret))?.[0].length ?? 0;
  return put(openIdx, caret + rest);
}
