import { describe, expect, it } from 'vitest';
import { buildWaterfall, formatDuration } from './runWaterfall';
import type { RunEntry } from './runCollectionRequest';

const at = (s: number) => new Date(Date.UTC(2026, 10, 25, 10, 0, 0) + s * 1000).toISOString();
const entry = (id: string, start: number, end: number, extra: Partial<RunEntry> = {}): RunEntry =>
  ({
    id, itemId: id, iteration: 1, name: id, state: 'success', startedAt: at(start), finishedAt: at(end),
    outcome: { itemId: id, status: 'success', httpStatus: 200, responseTime: (end - start) * 1000, tests: [], envAfter: {}, logs: [], variablesSet: [] },
    ...extra,
  }) as RunEntry;

describe('linha do tempo em cascata', () => {
  it('posição e largura pelo relógio de verdade (inclui as esperas entre passos)', () => {
    const w = buildWaterfall([entry('a', 0, 2), entry('b', 3, 8), entry('c', 8, 10)]);
    expect(w.totalMs).toBe(10_000);
    expect(w.segments.get('a')).toMatchObject({ left: 0, width: 20, durationMs: 2000 });
    expect(w.segments.get('b')).toMatchObject({ left: 30, width: 50, startMs: 3000, share: 0.5 });
    expect(w.slowestId).toBe('b');
  });

  it('pendente e rodando ficam de fora; run antigo sem horários soma os tempos', () => {
    const pending = { id: 'p', itemId: 'p', iteration: 1, name: 'p', state: 'pending' } as RunEntry;
    expect(buildWaterfall([entry('a', 0, 1), pending]).segments.has('p')).toBe(false);
    const old = [entry('a', 0, 1), entry('b', 0, 3)].map(e => ({ ...e, startedAt: undefined, finishedAt: undefined }));
    const w = buildWaterfall(old);
    expect(w.totalMs).toBe(4000);
    expect(w.segments.get('b')).toMatchObject({ left: 25, width: 75 });
  });

  it('vazio não quebra; durações legíveis', () => {
    expect(buildWaterfall([]).segments.size).toBe(0);
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(56_200)).toBe('56.2 s');
  });
});


describe('passos pulados ficam fora da linha do tempo', () => {
  it('um salto do setNextRequest (sem horário) não derruba o relógio real do resto', () => {
    const jumped = { ...entry('pulado', 0, 0), startedAt: undefined, finishedAt: undefined } as RunEntry;
    jumped.outcome = { ...jumped.outcome!, skipped: true, skipReason: 'setNextRequest', responseTime: 0 };
    const w = buildWaterfall([entry('a', 0, 2), jumped, entry('c', 5, 10)]);
    expect(w.totalMs).toBe(10_000);
    expect(w.segments.has('pulado')).toBe(false);
    expect(w.segments.get('c')).toMatchObject({ left: 50, width: 50 });
  });

  it('passo reenviado sozinho minutos depois não estica a trilha do run', () => {
    // Run de 3 s; o b é reenviado (Send) 10 min depois.
    const w = buildWaterfall([entry('a', 0, 1), entry('b', 600, 602, { resent: true }), entry('c', 1, 3)]);
    expect(w.totalMs).toBe(3000);
    expect(w.segments.get('a')!.width).toBeCloseTo(33.33, 1);
    expect(w.segments.has('b')).toBe(false);
    // Só reenviados na tela: aí eles são o que há.
    expect(buildWaterfall([entry('b', 600, 602, { resent: true })]).totalMs).toBe(2000);
  });
});

describe('linha do tempo do rodapé: o passo sob o mouse', () => {
  it('em cima de dois, vence o mais fino; longe de todos, nenhum', async () => {
    const { segmentAt } = await import('./RunFooterParts');
    const seg = (left: number, width: number) => ({ left, width, startMs: 0, durationMs: 0, share: 0 });
    const w = { totalMs: 1, slowestId: null, pausedMs: 0, segments: new Map([['pay', seg(40, 0.2)], ['cancel', seg(40.1, 50)], ['order', seg(0, 10)]]) };
    expect(segmentAt(w, 0.401)).toBe('pay');
    expect(segmentAt(w, 0.7)).toBe('cancel');
    expect(segmentAt(w, 0.05)).toBe('order');
    expect(segmentAt(w, 0.2)).toBeNull();
  });
});

describe('linha do tempo: Run from here depois e o passo de token', () => {
  const step = (id: string, startS: number, ms: number, extra = {}) =>
    ({ id, itemId: id, iteration: 1, name: id, state: 'success', startedAt: at(startS), finishedAt: at(startS + ms / 1000),
      outcome: { itemId: id, status: 'success', responseTime: ms, tests: [], envAfter: {}, logs: [], variablesSet: [], ...extra } }) as RunEntry;
  it('o intervalo de 30 min até o Run from here some; a espera curta entre passos fica', () => {
    const w = buildWaterfall([step('Order', 0, 300), step('Pay', 0.3, 400), step('Ticket', 1800, 500)]);
    expect(w.totalMs).toBe(1200);
    expect(w.segments.get('Ticket')!.startMs).toBe(700);
    const delayed = buildWaterfall([step('Order', 0, 300), step('Pay', 3.3, 400)]);
    expect(delayed.segments.get('Pay')!.startMs).toBe(3300);
  });
  it('o login não é o "slowest"', () => {
    const w = buildWaterfall([step('Token', 0, 5200, { tokenStep: true }), step('Order', 5.2, 300), step('Pay', 5.5, 900)]);
    expect(w.slowestId).toBe('Pay');
    expect(w.segments.get('Token')!.durationMs).toBe(5200);
  });
});
