// Janelas em volta da gravação: a borda da área (public/recorder-border.html) e a
// contagem regressiva (app/recorder-countdown).

export interface RecorderCountdownState {
  countdown: number;
  hint: string;
}

interface Size { width: number; height: number }
interface Rect extends Size { x: number; y: number }

/** Espessura da borda, em px lógicos (a mesma do recorder-border.html). */
const BORDER = 3;
const COUNTDOWN: Size = { width: 280, height: 150 };

/**
 * Janela da borda, em px físicos, por fora da área: ela não é excluída da captura.
 * `within` (a janela do DevFlow, quando é só ela que está sendo capturada) traz pra
 * dentro o lado que passaria da beirada e sumiria.
 */
export function borderRect(region: Rect, scale: number, within?: Size): Rect {
  const border = Math.round(BORDER * scale);
  let [left, top, right, bottom] = [region.x - border, region.y - border, region.x + region.width + border, region.y + region.height + border];
  if (within) [left, top, right, bottom] = [Math.max(0, left), Math.max(0, top), Math.min(within.width, right), Math.min(within.height, bottom)];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Janela da contagem, em px físicos: no centro da área, sem sair do que é capturado. */
export function countdownRect(region: Rect | undefined, bounds: Size, scale: number): Rect {
  const area = region ?? { x: 0, y: 0, ...bounds };
  const width = Math.round(COUNTDOWN.width * scale), height = Math.round(COUNTDOWN.height * scale);
  const center = (start: number, length: number, size: number, limit: number) =>
    Math.max(0, Math.min(Math.round(start + (length - size) / 2), limit - size));
  return { x: center(area.x, area.width, width, bounds.width), y: center(area.y, area.height, height, bounds.height), width, height };
}
