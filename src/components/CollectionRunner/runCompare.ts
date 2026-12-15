import type { RunEntry } from './runCollectionRequest';
import { hasFailureReason } from './runVerdict';

// ─────────────────────────────────────────────────────────────────────────
// Comparar com a execução anterior do mesmo flow: o que passava e agora
// falha (regressão), o que falhava e agora passa, e o passo que ficou muito
// mais lento ou mais rápido. É a pergunta de quem roda o flow de novo depois
// de um deploy: "mudou alguma coisa?".
// ─────────────────────────────────────────────────────────────────────────

export interface PreviousStep {
  failed: boolean;
  ms: number;
  environmentId?: string | null;
  tokenStep?: boolean;
}

// Run antigo não tem a marca: o texto do passo de token diz o que ele é.
export const isTokenStep = (o: NonNullable<RunEntry['outcome']>) =>
  !!o.tokenStep || /^(Reused the token already in|New token stored in)/.test(o.responseBodySnippet ?? '');

export type PreviousRun = Map<string, PreviousStep>;

// Com tabela de dados, o caso é a LINHA do arquivo, não o número da
// iteração: o "Rerun failed" renumera (a linha 7 vira a iteração 1), e
// comparar por iteração casava a linha 7 com a linha 1 do run anterior.
export const stepKey = (e: Pick<RunEntry, 'itemId' | 'iteration' | 'rowIndex'>) =>
  e.rowIndex !== undefined ? `${e.itemId}#row${e.rowIndex}` : `${e.itemId}#${e.iteration}`;

/** Os passos que terminaram no run que está na tela, por request + iteração. */
export function indexRun(entries: RunEntry[]): PreviousRun {
  const out: PreviousRun = new Map();
  for (const e of entries) {
    // Passo pulado não diz nada sobre a API: fica fora da referência.
    if (!e.outcome || e.outcome.skipped || (e.state !== 'success' && e.state !== 'error')) continue;
    out.set(stepKey(e), { failed: hasFailureReason(e), ms: e.outcome.responseTime, environmentId: e.environmentId, ...(isTokenStep(e.outcome) ? { tokenStep: true } : {}) });
  }
  return out;
}

export interface TimeChange {
  direction: 'slower' | 'faster';
  before: number;
  now: number;
}

export interface StepChange {
  /** passava e agora falha / falhava e agora passa */
  verdict?: 'regression' | 'fixed';
  time?: TimeChange;
}

/** Ao menos 2x e 1 s mais lento (ou mais rápido); menos que isso é variação normal. */
export function timeChange(before: number, now: number): TimeChange | undefined {
  if (now >= before * 2 && now - before >= 1000) return { direction: 'slower', before, now };
  if (before >= now * 2 && before - now >= 1000) return { direction: 'faster', before, now };
  return undefined;
}

export function compareStep(previous: PreviousRun | null, entry: RunEntry): StepChange | null {
  if (!previous || !entry.outcome || entry.outcome.skipped || (entry.state !== 'success' && entry.state !== 'error')) return null;
  const before = previous.get(stepKey(entry));
  if (!before) return null;
  // Outro environment não é "regressão": passar em DEV e falhar em QA é
  // diferença entre os dois (ver runPairCompare), e não algo que quebrou.
  if (before.environmentId !== undefined && entry.environmentId !== undefined && before.environmentId !== entry.environmentId) return null;
  const change: StepChange = {};
  const failed = hasFailureReason(entry);
  if (!before.failed && failed) change.verdict = 'regression';
  if (before.failed && !failed) change.verdict = 'fixed';
  // Passo de token: 2 ms reaproveitando, 5 s quando a pessoa entra na conta —
  // não é a API ficando lenta.
  const time = before.tokenStep || isTokenStep(entry.outcome) ? undefined : timeChange(before.ms, entry.outcome.responseTime);
  if (time) change.time = time;
  return change.verdict || change.time ? change : null;
}

export function compareRun(previous: PreviousRun | null, entries: RunEntry[]) {
  let regressions = 0;
  let fixed = 0;
  for (const e of entries) {
    const change = compareStep(previous, e);
    if (change?.verdict === 'regression') regressions++;
    if (change?.verdict === 'fixed') fixed++;
  }
  return { regressions, fixed };
}
