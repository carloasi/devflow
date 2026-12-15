// ─────────────────────────────────────────────────────────────────────────
// De quem é o atalho: da request aberta ou de outra parte da tela?
//
// Ctrl+Enter (Send) e Ctrl+Z (undo da request) escutam a janela inteira.
// Sem esta pergunta, o Ctrl+Enter do Runner rodava o fluxo E enviava a
// request da aba atrás dele, e o Ctrl+Z na busca da árvore desfazia a
// request em vez do texto digitado.
// ─────────────────────────────────────────────────────────────────────────

/** Área da request: URL, sub-abas e resposta (ver AppLayout). */
const REQUEST_AREA = '[data-request-area]';
/** O SlidePanel (aria-modal="false") fica ao lado da request, não por cima. */
const OTHER_SURFACE = '[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"], [role="menu"]';
/** Telas que cobrem o app sem prender o foco (Settings, ModalCard…). */
const BLOCKING_OVERLAY = '[data-blocking-overlay]';
const EDITABLE = 'input, textarea, select, [contenteditable="true"], .monaco-editor';

/**
 * O atalho deste evento é da request aberta?
 *
 * Olha o caminho do evento, e não o alvo na página: o Ctrl+Enter do Runner
 * troca o botão "Run" antes de o evento chegar à janela, e o alvo já fora da
 * tela não teria mais o diálogo em volta.
 *
 * Não usa `defaultPrevented`: o Monaco também trata o Ctrl+Enter, e o envio
 * a partir do Body deixaria de funcionar.
 */
export function isRequestShortcut(e: Event): boolean {
  if (document.querySelector(BLOCKING_OVERLAY)) return false;
  const path = e.composedPath().filter((n): n is Element => n instanceof Element);
  const surface = path.find(el => el.matches(`${REQUEST_AREA}, ${OTHER_SURFACE}`));
  if (surface) return surface.matches(REQUEST_AREA);
  // Alvo que já saiu da página: quem tratou a tecla foi outra tela.
  if (path[0] && !path[0].isConnected) return false;
  // Fora da request: um campo tem o próprio texto; o resto (linha da árvore,
  // aba, nada em foco) não disputa o atalho.
  return !path.some(el => el.matches(EDITABLE));
}

/** Ctrl/Cmd+Z desfaz; Ctrl/Cmd+Shift+Z e Ctrl+Y refazem. */
export function undoShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
): 'undo' | 'redo' | null {
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === 'z' && (e.ctrlKey || e.metaKey)) return e.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && e.ctrlKey && !e.shiftKey) return 'redo';
  return null;
}
