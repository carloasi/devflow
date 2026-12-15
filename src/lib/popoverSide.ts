// De que lado do botão uma janelinha (menu, paleta) abre. Dentro de um modal
// que muda de tamanho, um lado fixo acaba cortado na borda.

export type PopoverSide = 'left' | 'right';

/**
 * 'left' = alinhada à esquerda do botão (cresce pra direita); 'right' = à
 * direita dele (cresce pra esquerda). Usa `prefer` se couber, ou se nenhum
 * dos dois couber — aí, o que tiver mais espaço.
 */
export function popoverSide(anchor: Element, boundary: Element | null, width: number, prefer: PopoverSide): PopoverSide {
  const a = anchor.getBoundingClientRect();
  const b = (boundary ?? document.documentElement).getBoundingClientRect();
  const room = { left: b.right - a.left, right: a.right - b.left };
  const other = prefer === 'left' ? 'right' : 'left';
  if (room[prefer] >= width + 4) return prefer;
  return room[other] > room[prefer] ? other : prefer;
}
