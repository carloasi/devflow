// Texto sem acento e em minúsculas, pra busca: "cotacao" acha "Cotação".
// Também iguala as duas formas de gravar um acento ("ç" num caractere só ou
// "c" + cedilha): um nome vindo de outro sistema não era achado nem com ele.

const MARKS = /\p{M}/gu

export function foldText(text: string): string {
  return text.normalize('NFD').replace(MARKS, '').toLowerCase()
}

/**
 * Trechos de `name` (no texto ORIGINAL) que casam com `tokens`, já passados
 * pelo foldText. O texto dobrado pode ter outro tamanho, então cada letra
 * dele guarda de onde veio.
 */
export function foldedMatches(name: string, tokens: string[]): Array<[number, number]> {
  let folded = ''
  const from: number[] = []
  let at = 0
  for (const char of name) {
    const f = foldText(char)
    for (let i = 0; i < f.length; i++) from.push(at)
    folded += f
    at += char.length
  }
  from.push(name.length)

  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    if (!token) continue
    let idx = folded.indexOf(token)
    while (idx !== -1) {
      ranges.push([from[idx], from[idx + token.length]])
      idx = folded.indexOf(token, idx + token.length)
    }
  }
  return ranges
}
