/**
 * Um popover/dropdown com `overflow-y-auto` que fecha num `mousedown` fora
 * dele (checando só `Node.contains`) pode fechar sozinho quando a pessoa
 * clica na própria barra de rolagem: a barra nativa do WebView2 no Windows
 * não conta como um nó do DOM, e o clique chega com `e.target` fora do
 * elemento mesmo caindo dentro dele visualmente.
 *
 * Usa a posição do clique como reforço — mas só quando o elemento já tem um
 * tamanho real (`width`/`height` > 0): em testes (JSDOM/happy-dom não fazem
 * layout) a rect vem zerada, e um evento sintético sem coordenadas (0,0)
 * pareceria "dentro" por engano.
 */
export function clickLandsInside(el: Element | null, e: { clientX: number; clientY: number }): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
}
