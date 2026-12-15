import type { RunEntry } from './runCollectionRequest';
import { isTokenStep } from './runCompare';

/**
 * Intervalo parado maior que isto some da trilha: o "Run from here" meia hora
 * depois (os passos de antes guardam o horário do run antigo) ou um Pause
 * longo deixavam a trilha quase vazia — os passos espremidos num canto e o
 * refeito um risco na outra ponta. A espera configurada entre passos (Delay)
 * é bem menor e continua aparecendo.
 */
export const MAX_IDLE_GAP_MS = 60_000;

// ─────────────────────────────────────────────────────────────────────────
// Linha do tempo do run em cascata (como a aba Network do navegador): cada
// passo é um segmento numa trilha que representa o run inteiro — onde ele
// começou e quanto durou. Dá pra ver de relance qual passo come o tempo e
// onde estão as esperas (delay, scripts, login).
//
// Usa o relógio de verdade (startedAt/finishedAt). Run antigo, sem esses
// horários, cai na soma dos tempos de resposta, um depois do outro.
// ─────────────────────────────────────────────────────────────────────────

export interface WaterfallSegment {
  /** % da trilha onde o passo começa. */
  left: number;
  /** % da trilha que ele ocupa (mínimo visível garantido por quem desenha). */
  width: number;
  /** ms desde o início do run. */
  startMs: number;
  durationMs: number;
  /** fatia do run inteiro, 0–1 */
  share: number;
}

export interface Waterfall {
  segments: Map<string, WaterfallSegment>;
  totalMs: number;
  slowestId: string | null;
  /** Intervalos parados descontados da trilha (ver MAX_IDLE_GAP_MS). */
  pausedMs: number;
}

/** "2.1 s" ou "2.1 s (paused 10 min)" — o relógio entre Started e Finished bate. */
export function durationLabel(w: Pick<Waterfall, 'totalMs' | 'pausedMs'>): string {
  if (w.pausedMs <= 0) return formatDuration(w.totalMs);
  const min = Math.round(w.pausedMs / 60_000);
  return `${formatDuration(w.totalMs)} (paused ${min >= 1 ? `${min} min` : formatDuration(w.pausedMs)})`;
}

// Passo pulado (pm.execution) não foi enviado nem tem horário: fora da
// cascata — senão um único salto fazia o run inteiro perder o relógio real.
const finished = (e: RunEntry) => !!e.outcome && !e.outcome.skipped && (e.state === 'success' || e.state === 'error');

export function buildWaterfall(entries: RunEntry[]): Waterfall {
  // Passo reenviado sozinho (Send) minutos depois não é do run: o horário
  // dele esticava a trilha (um run de 3 s virava 10 min, e as barras sumiam).
  // Fica fora da cascata — a linha mostra o próprio tempo de resposta.
  // (Só reenviados na tela: aí eles são o que há pra mostrar.)
  const ofRun = entries.filter(e => finished(e) && !e.resent);
  const done = ofRun.length > 0 ? ofRun : entries.filter(finished);
  const segments = new Map<string, WaterfallSegment>();
  if (done.length === 0) return { segments, totalMs: 0, slowestId: null, pausedMs: 0 };
  let pausedMs = 0;

  const timed = done.every(e => e.startedAt && e.finishedAt);
  let spans: { id: string; start: number; end: number }[];
  if (timed) {
    const raw = done.map(e => ({ id: e.id, start: Date.parse(e.startedAt!), end: Date.parse(e.finishedAt!) }));
    // Em ordem de início, cada intervalo parado acima do limite é descontado
    // de tudo que vem depois.
    const order = [...raw].sort((a, b) => a.start - b.start);
    const shift = new Map<string, number>();
    let removed = order[0].start;
    let lastEnd = order[0].end;
    for (const s of order) {
      if (s.start - lastEnd > MAX_IDLE_GAP_MS) {
        removed += s.start - lastEnd;
        pausedMs += s.start - lastEnd;
      }
      shift.set(s.id, removed);
      lastEnd = Math.max(lastEnd, s.end);
    }
    spans = raw.map(s => ({ id: s.id, start: s.start - shift.get(s.id)!, end: s.end - shift.get(s.id)! }));
  } else {
    let cursor = 0;
    spans = done.map(e => {
      const start = cursor;
      cursor += e.outcome!.responseTime ?? 0;
      return { id: e.id, start, end: cursor };
    });
  }

  const totalMs = Math.max(1, ...spans.map(s => s.end));
  let slowestId: string | null = null;
  let slowest = -1;
  // Passo de token não é candidato a "slowest": os 5 s dele são a pessoa
  // entrando na conta, e escondiam o passo de API lento de verdade.
  const tokenIds = new Set(done.filter(e => isTokenStep(e.outcome!)).map(e => e.id));
  for (const s of spans) {
    const durationMs = Math.max(0, s.end - s.start);
    if (!tokenIds.has(s.id) && durationMs > slowest) {
      slowest = durationMs;
      slowestId = s.id;
    }
    segments.set(s.id, {
      left: (s.start / totalMs) * 100,
      width: (durationMs / totalMs) * 100,
      startMs: s.start,
      durationMs,
      share: durationMs / totalMs,
    });
  }
  return { segments, totalMs, slowestId, pausedMs };
}

/** "12.3 s" / "850 ms" */
export function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}
