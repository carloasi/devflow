// Janela que mostra a borda da área gravada e a contagem (app/recorder-frame).

export interface RecorderFrameState {
  /** Número da contagem; `null` depois que começa a gravar. */
  countdown: number | null;
  hint: string;
  border: boolean;
}

/** Espessura da borda, em px lógicos (o `border-[3px]` da página). */
export const FRAME_BORDER = 3;

/** Janela da contagem quando a tela inteira é gravada, em px lógicos. */
const COUNTDOWN_SIZE = { width: 280, height: 170 };

/**
 * Onde pôr a janela, em px físicos, relativo ao que está sendo capturado (`bounds`).
 * A borda fica por fora da área; encostada na beirada ela sumiria, então ali fica
 * por dentro. Sem área escolhida, só o espaço da contagem, no centro.
 */
export function frameRect(
  region: { x: number; y: number; width: number; height: number } | undefined,
  bounds: { width: number; height: number },
  scale: number,
) {
  if (!region) {
    const width = Math.round(COUNTDOWN_SIZE.width * scale), height = Math.round(COUNTDOWN_SIZE.height * scale);
    return { x: Math.round((bounds.width - width) / 2), y: Math.round((bounds.height - height) / 2), width, height };
  }
  const border = Math.round(FRAME_BORDER * scale);
  const x = Math.max(0, region.x - border), y = Math.max(0, region.y - border);
  return {
    x,
    y,
    width: Math.min(bounds.width, region.x + region.width + border) - x,
    height: Math.min(bounds.height, region.y + region.height + border) - y,
  };
}
