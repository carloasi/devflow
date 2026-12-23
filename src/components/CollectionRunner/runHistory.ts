import { LazyStore } from '@tauri-apps/plugin-store';
import type { RunEntry } from './runCollectionRequest';

// ─────────────────────────────────────────────────────────────────────────
// Guarda o último run de cada collection, pra que fechar o painel não jogue
// fora o resultado. Antes, o Run era efêmero: quem fechasse a janela sem
// copiar o relatório perdia tudo e tinha que rodar o fluxo de novo — caro
// quando são 12 requests encadeadas que levam meio minuto.
//
// Arquivo próprio, e não localStorage: lá os ~5MB são do app INTEIRO, e por
// isso o corpo das respostas precisava ser cortado em 10k para não estourar
// a cota e derrubar as gravações de outras features. Numa resposta de 15KB
// isso já aparecia como "Showing 9.8 KB of 15.2 KB" ao reabrir o painel. Em
// arquivo o corte deixa de ser necessário, e o run restaurado passa a ser
// igual ao que estava na tela.
// ─────────────────────────────────────────────────────────────────────────

export interface StoredRun {
  collectionId: string;
  collectionName: string;
  /** ISO. É o que o painel mostra como "último run · <quando>". */
  finishedAt: string;
  /** ISO. Ausente em runs gravados antes do export existir. */
  startedAt?: string;
  /** Nome do environment usado, pro export dizer contra o quê o fluxo rodou. */
  environmentName?: string;
  /** Id dele (null = nenhum): é o que a comparação entre environments usa. */
  environmentId?: string | null;
  /** Rodou Isolated: o que os passos gravaram NÃO foi pro environment. O
   *  get_last_run e o explain_failure dizem isso (refazer só do passo que
   *  falhou leria valores de outro run). Ausente em runs antigos. */
  isolated?: boolean;
  entries: RunEntry[];
  /** Entradas foram descartadas pra caber na cota; o painel avisa. */
  truncated?: boolean;
}

// autoSave com debounce: um run grava uma vez no fim, mas execuções em
// sequência não precisam bater no disco a cada uma.
const store = new LazyStore('runner-history.devflow', { autoSave: 300 });

const KEY_PREFIX = 'lastRun:';

// Teto de segurança, não de cota: em arquivo não há o limite que havia no
// localStorage, mas um run com respostas gigantes também não deve virar um
// arquivo de centenas de MB.
export interface TrimLimits {
  budget: number;
  storedBodyMax: number;
  smallSnippet: number;
  maxEntries: number;
}

// Injetáveis pra que o teste exercite a DEGRADAÇÃO com números pequenos, em
// vez de precisar montar 20MB de dados — e pra que ajustar um limite não
// invalide testes que são sobre a ordem dos cortes, não sobre o valor deles.
export const DEFAULT_TRIM_LIMITS: TrimLimits = {
  budget: 20_000_000,
  storedBodyMax: 2_000_000,
  smallSnippet: 400,
  maxEntries: 200,
};

const size = (run: StoredRun): number => JSON.stringify(run).length;

// O corpo completo pode ter 200k (o limite que o MCP usa). Guardar inteiro
// estouraria a cota com dois ou três requests, e descartar fazia o run
// restaurado exibir 2000 caracteres de uma resposta que, na sessão viva,
// aparecia por completo. 10k cobre com folga a resposta de API típica.
function capFullBody(entry: RunEntry, max: number): RunEntry {
  const body = entry.outcome?.fullResponseBody;
  if (!body || body.length <= max) return entry;
  return { ...entry, outcome: { ...entry.outcome!, fullResponseBody: body.slice(0, max) } };
}

function stripFullBody(entry: RunEntry): RunEntry {
  if (!entry.outcome?.fullResponseBody) return entry;
  const { fullResponseBody: _dropped, ...outcome } = entry.outcome;
  return { ...entry, outcome };
}

function capSnippet(entry: RunEntry, max: number): RunEntry {
  const snippet = entry.outcome?.responseBodySnippet;
  if (!snippet || snippet.length <= max) return entry;
  return {
    ...entry,
    outcome: { ...entry.outcome!, responseBodySnippet: snippet.slice(0, max) },
  };
}

function dropSnippet(entry: RunEntry): RunEntry {
  if (!entry.outcome?.responseBodySnippet) return entry;
  const { responseBodySnippet: _dropped, ...outcome } = entry.outcome;
  return { ...entry, outcome };
}

/** Logs dos scripts e corpo enviado: o último detalhe a cair antes de perder linhas. */
function dropLogsAndSentBody(entry: RunEntry): RunEntry {
  if (!entry.outcome) return entry;
  const { sentBody: _dropped, ...outcome } = entry.outcome;
  return { ...entry, outcome: { ...outcome, logs: [] } };
}

// O environment de um passo (envAfter) é quase igual ao do anterior: 1000
// passos com 20 KB dele já enchiam o orçamento sozinhos. Guardado só com o que
// mudou, e refeito ao ler. Descartar não dá: é ele que diz quais valores são
// segredo na hora de esconder (runRedaction).
type PackedOutcome = Omit<NonNullable<RunEntry['outcome']>, 'envAfter'> & {
  envDelta?: { set: Record<string, string>; unset: string[] };
};

function packEnv(run: StoredRun): StoredRun {
  let previous: Record<string, string> = {};
  return {
    ...run,
    entries: run.entries.map(entry => {
      if (!entry.outcome?.envAfter) return entry;
      const { envAfter, ...outcome } = entry.outcome;
      const set = Object.fromEntries(Object.entries(envAfter).filter(([key, value]) => previous[key] !== value));
      const unset = Object.keys(previous).filter(key => !(key in envAfter));
      previous = envAfter;
      return { ...entry, outcome: { ...outcome, envDelta: { set, unset } } as PackedOutcome as RunEntry['outcome'] };
    }),
  };
}

/** O contrário de packEnv; um run guardado sem compactar volta como está. */
export function unpackEnv(run: StoredRun): StoredRun {
  let previous: Record<string, string> = {};
  return {
    ...run,
    entries: run.entries.map(entry => {
      const { envDelta, ...outcome } = (entry.outcome ?? {}) as PackedOutcome;
      if (!envDelta) return entry;
      const envAfter = { ...previous, ...envDelta.set };
      for (const key of envDelta.unset) delete envAfter[key];
      previous = envAfter;
      return { ...entry, outcome: { ...outcome, envAfter } };
    }),
  };
}

/**
 * Reduz o run até caber no orçamento, perdendo o detalhe menos valioso
 * primeiro. A ordem é deliberada: status, tempo e testes de TODAS as linhas
 * valem mais que o corpo de resposta de algumas — o placar é o que se olha
 * primeiro ao reabrir. O resultado é o formato do arquivo: ler com unpackEnv.
 */
export function trimRunForStorage(run: StoredRun, limits: TrimLimits = DEFAULT_TRIM_LIMITS): StoredRun {
  const { budget, storedBodyMax, smallSnippet, maxEntries } = limits;
  const base: StoredRun = { ...run, entries: run.entries.map(e => capFullBody(e, storedBodyMax)) };
  if (size(base) <= budget) return base;

  // Antes de perder qualquer coisa: o environment sem as repetições.
  const packed = packEnv(base);
  if (size(packed) <= budget) return packed;

  // O corpo completo é o primeiro a cair: dele ainda sobra o snippet, então
  // a resposta não some da tela — só volta a aparecer recortada.
  const noFull: StoredRun = { ...packed, entries: packed.entries.map(stripFullBody) };
  if (size(noFull) <= budget) return noFull;

  const shorter: StoredRun = { ...noFull, entries: noFull.entries.map(e => capSnippet(e, smallSnippet)) };
  if (size(shorter) <= budget) return shorter;

  // A partir de noFull, não de base: senão este passo devolveria o corpo
  // completo que o anterior acabou de descartar.
  const noBodies: StoredRun = { ...noFull, entries: noFull.entries.map(dropSnippet) };
  if (size(noBodies) <= budget) return noBodies;

  const noDetails: StoredRun = { ...noBodies, entries: noBodies.entries.map(dropLogsAndSentBody) };
  if (size(noDetails) <= budget) return noDetails;

  // Só sobra cortar linhas. Mantém as PRIMEIRAS: o Runner roda um fluxo em
  // ordem, e quando algo quebra no meio o começo é o que explica o resto.
  return { ...noDetails, entries: noDetails.entries.slice(0, maxEntries), truncated: true };
}

// Quem quer saber que um run foi guardado: o Runner aberto, quando o agente
// roda a mesma pasta pelo MCP (na mesma janela do app).
const storedListeners = new Set<(run: StoredRun) => void>();
export function onRunStored(listener: (run: StoredRun) => void): () => void {
  storedListeners.add(listener);
  return () => { storedListeners.delete(listener); };
}

export async function saveLastRun(run: StoredRun): Promise<void> {
  try {
    await store.set(KEY_PREFIX + run.collectionId, trimRunForStorage(run));
    storedListeners.forEach(listener => listener(run));
  } catch (e) {
    // Perder o histórico não pode derrubar o run que acabou de terminar: ele
    // continua na tela, só não sobrevive ao fechar.
    console.log("Could not store the last run:", e);
  }
}

export async function loadLastRun(collectionId: string): Promise<StoredRun | null> {
  try {
    const parsed = await store.get<StoredRun>(KEY_PREFIX + collectionId);
    // O formato pode ter mudado entre versões; um objeto sem entries
    // renderizaria quebrado em vez de simplesmente não restaurar nada.
    if (!parsed || !Array.isArray(parsed.entries)) return null;
    return unpackEnv(parsed);
  } catch {
    return null;
  }
}

/**
 * Todos os runs guardados, do mais recente para o mais antigo.
 *
 * Lista as chaves porque o armazenamento é indexado por collection, e quem
 * pergunta "o que rodou por último?" — o agente do MCP — não sabe de qual
 * collection se trata. Era exatamente o caso em que ele pedia pro usuário
 * executar de novo algo que já estava executado.
 */
export async function loadAllLastRuns(): Promise<StoredRun[]> {
  try {
    const keys = (await store.keys()).filter(k => k.startsWith(KEY_PREFIX));
    const runs = await Promise.all(keys.map(k => loadLastRun(k.slice(KEY_PREFIX.length))));
    return runs
      .filter((r): r is StoredRun => r !== null)
      .sort((a, b) => (a.finishedAt < b.finishedAt ? 1 : -1));
  } catch (e) {
    console.log("Could not list stored runs:", e);
    return [];
  }
}

// ─────────────────────────────────────────────────────────────────────────
// O primeiro lado de um "Run again in…": o run que ficou de referência. O
// segundo é o próprio último run — por isso só o primeiro é guardado aqui, com
// o finishedAt do segundo: se depois dele rodou outra coisa (na tela ou pelo
// MCP), o par não vale mais.
//
// Prefixo próprio: o loadAllLastRuns (get_last_run do MCP) não deve tomar a
// referência por "o que rodou por último".
// ─────────────────────────────────────────────────────────────────────────

const COMPARE_PREFIX = 'compareBase:';

export interface StoredCompareBase {
  base: StoredRun;
  /** finishedAt do run que foi comparado com ele. */
  otherFinishedAt: string;
}

export async function saveCompareBase(collectionId: string, base: StoredRun, otherFinishedAt: string): Promise<void> {
  try {
    await store.set(COMPARE_PREFIX + collectionId, { base: trimRunForStorage(base), otherFinishedAt });
  } catch (e) {
    console.log("Could not store the compared run:", e);
  }
}

/** A referência do último run guardado, se ele foi um "Run again in…". */
export async function loadCompareBase(collectionId: string, lastFinishedAt: string): Promise<StoredRun | null> {
  try {
    const stored = await store.get<StoredCompareBase>(COMPARE_PREFIX + collectionId);
    if (!stored || stored.otherFinishedAt !== lastFinishedAt || !Array.isArray(stored.base?.entries)) return null;
    // Linhas cortadas pra caber: os passos que faltam pareceriam "só no outro".
    if (stored.base.truncated) return null;
    return unpackEnv(stored.base);
  } catch {
    return null;
  }
}

export async function clearCompareBase(collectionId: string): Promise<void> {
  try {
    await store.delete(COMPARE_PREFIX + collectionId);
  } catch (e) {
    console.log("Could not clear the compared run:", e);
  }
}

export async function clearLastRun(collectionId: string): Promise<void> {
  try {
    await store.delete(KEY_PREFIX + collectionId);
  } catch (e) {
    console.log("Could not clear the last run:", e);
  }
}
