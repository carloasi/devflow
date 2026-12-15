// Comentários e textos entre aspas são consumidos primeiro: ali dentro a
// {{variável}} não atrapalha o JSON.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|([\w.+-]*(?:\{\{[^{}"\r\n]+\}\}[\w.+-]*)+)/g;

/**
 * Troca cada {{variável}} sem aspas por um texto JSON do MESMO tamanho.
 *
 * `{"n": {{num}}}` é um body válido (o envio resolve a variável antes), mas um
 * parser de JSON o recusa. Com o tamanho igual, as posições que o parser ou o
 * formatador devolvem valem no texto original.
 */
export function maskJsonVariables(text: string): string {
  return text.replace(TOKEN, (match, variable?: string) => (variable ? `"${'x'.repeat(variable.length - 2)}"` : match));
}
