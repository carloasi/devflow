// Partes do vídeo no editor (VideoEditor.tsx). Cobrem o vídeo inteiro, em
// ordem e sem buraco: remover só marca a parte, então dá pra restaurar.

export interface VideoPart {
  start: number;
  end: number;
  removed: boolean;
}

export type Range = [start: number, end: number];

/** Menor parte possível, em segundos: um quadro do GIF. */
export const MIN_PART = 0.1;

// Cerca de um quadro e meio: o player para um pouco antes da duração que o
// Windows informa, e nem sempre cai no instante exato que foi pedido.
const FRAME_SLACK = 0.05;

export function partIndexAt(parts: VideoPart[], time: number): number {
  const index = parts.findIndex(part => time < part.end);
  return index < 0 ? parts.length - 1 : index;
}

/** Divide a parte que contém `time`. Perto demais de uma divisa, devolve o mesmo array. */
export function splitAt(parts: VideoPart[], time: number): VideoPart[] {
  const index = partIndexAt(parts, time);
  const part = parts[index];
  if (!part || time - part.start < MIN_PART || part.end - time < MIN_PART) return parts;
  return parts.toSpliced(index, 1, { ...part, end: time }, { ...part, start: time });
}

/** Move a divisa entre a parte `index` e a seguinte, sem passar por cima de nenhuma das duas. */
export function moveBoundary(parts: VideoPart[], index: number, time: number): VideoPart[] {
  const [left, right] = [parts[index], parts[index + 1]];
  if (!left || !right) return parts;
  const at = Math.max(left.start + MIN_PART, Math.min(time, right.end - MIN_PART));
  if (at === left.end) return parts;
  return parts.toSpliced(index, 2, { ...left, end: at }, { ...right, start: at });
}

/** Remove tudo que vem antes (ou depois) de `time`. Se já não há nada desse lado, devolve o mesmo array. */
export function removeSide(parts: VideoPart[], time: number, side: 'before' | 'after'): VideoPart[] {
  let changed = false;
  const next = splitAt(parts, time).map(part => {
    const before = (part.start + part.end) / 2 < time;
    if (part.removed || before !== (side === 'before')) return part;
    changed = true;
    return { ...part, removed: true };
  });
  return changed ? next : parts;
}

export function toggleRemoved(parts: VideoPart[], index: number): VideoPart[] {
  return parts.map((part, i) => (i === index ? { ...part, removed: !part.removed } : part));
}

/** O que vai pro arquivo. Partes vizinhas viram uma só, pra não emendar à toa. */
export function keptRanges(parts: VideoPart[]): Range[] {
  const ranges: Range[] = [];
  for (const { start, end, removed } of parts) {
    if (removed) continue;
    const last = ranges.at(-1);
    if (last && last[1] === start) last[1] = end;
    else ranges.push([start, end]);
  }
  return ranges;
}

/** De onde a prévia segue: `time`, ou o começo do próximo trecho mantido; `null` no fim. */
export function nextPlayable(ranges: Range[], time: number): number | null {
  const range = ranges.find(([, end]) => time < end - FRAME_SLACK);
  if (!range) return null;
  return time >= range[0] - FRAME_SLACK ? time : range[0];
}
