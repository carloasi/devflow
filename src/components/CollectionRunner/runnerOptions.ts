// ─────────────────────────────────────────────────────────────────────────
// Opções do Runner que valem entre sessões — e que o run_collection do MCP
// também lê, pra que o agente rode do mesmo jeito que a tela (menos o
// stopOnFailure, que lá é desligado por padrão: numa suíte de casos, o agente
// quer o resultado de todos).
//
// - stopOnFailure: para no primeiro passo que falha (o resto fica pendente,
//   menos os passos de limpeza).
// - retries: quantas vezes refazer um passo que falhou por INFRAESTRUTURA
//   (rede, timeout, 502/503/504) — ver runRetry.ts.
// - isolated: as variáveis que os scripts gravam valem só durante o run;
//   o environment salvo não muda.
// - alwaysRun (por collection): passos de limpeza (cancelar reserva, apagar
//   journey) que rodam mesmo quando o run parou antes deles.
// ─────────────────────────────────────────────────────────────────────────

export interface RunnerOptions {
  stopOnFailure: boolean;
  /**
   * Com vários flows (ou uma tabela de dados): por padrão um flow que falha
   * só para ELE, e o próximo (independente) segue — ver o comentário em
   * CollectionRunnerPanel sobre `independent`. Ligada, a falha de qualquer um
   * para o run inteiro, como se fosse um passo solto.
   */
  stopAllOnFailure: boolean;
  retries: number;
  isolated: boolean;
  /**
   * Refazer um PUT depois de um timeout ou de um 502/503/504. PUT costuma
   * poder repetir (substitui o mesmo registro), mas há API que cria com PUT:
   * aí a pessoa desliga, e ele passa a seguir a regra do POST.
   */
  retryPut: boolean;
}

// Stop on failure ligado por padrão: num flow que cria dado, seguir depois de
// uma falha só acumula reserva/pagamento órfão e esconde a causa.
export const DEFAULT_RUNNER_OPTIONS: RunnerOptions = {
  stopOnFailure: true,
  stopAllOnFailure: false,
  retries: 0,
  isolated: false,
  retryPut: true,
};
export const MAX_RETRIES = 3;

const OPTIONS_KEY = 'devflow_runner_options';
const ALWAYS_KEY = 'devflow_runner_always:';

export function loadRunnerOptions(): RunnerOptions {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}') as Partial<RunnerOptions>;
    const retries = Number(parsed.retries);
    return {
      // Só desliga se a pessoa desligou (false gravado).
      stopOnFailure: parsed.stopOnFailure !== false,
      stopAllOnFailure: parsed.stopAllOnFailure === true,
      retries: Number.isInteger(retries) ? Math.min(MAX_RETRIES, Math.max(0, retries)) : 0,
      isolated: parsed.isolated === true,
      retryPut: parsed.retryPut !== false,
    };
  } catch {
    return DEFAULT_RUNNER_OPTIONS;
  }
}

export function saveRunnerOptions(options: RunnerOptions) {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Sem storage: vale até fechar o painel.
  }
}

// Por REQUEST, não por pasta: marcado com o Runner aberto na pasta da US,
// vale quando o agente roda só aquele flow (e vice-versa). As marcas antigas,
// guardadas por pasta (devflow_runner_always:<pasta>), entram na leitura.
const ALWAYS_ALL_KEY = 'devflow_runner_always';

function readIds(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// ── Cor de cada request na linha do tempo, escolhida pela pessoa ──
const COLORS_KEY = 'devflow_runner_request_colors';

/** request id → cor (#rrggbb). As que faltam ganham a cor automática. */
export function loadRequestColors(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COLORS_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && /^#[0-9a-f]{6}$/i.test(e[1]))
    );
  } catch {
    return {};
  }
}

export function saveRequestColor(requestId: string, color: string | null): Record<string, string> {
  const next = { ...loadRequestColors() };
  if (color) next[requestId] = color;
  else delete next[requestId];
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(COLORS_KEY);
    else localStorage.setItem(COLORS_KEY, JSON.stringify(next));
  } catch {
    // Sem storage: vale até fechar o painel.
  }
  return next;
}

/** Ids das requests marcadas como "Always run" (passo de limpeza). */
export function loadAlwaysRun(): Set<string> {
  try {
    const ids = new Set(readIds(localStorage.getItem(ALWAYS_ALL_KEY)));
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(ALWAYS_KEY)) readIds(localStorage.getItem(key)).forEach(id => ids.add(id));
    }
    return ids;
  } catch {
    return new Set();
  }
}

export function saveAlwaysRun(ids: Set<string>) {
  try {
    // As chaves antigas por pasta saem: daqui pra frente é uma lista só.
    const legacy: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(ALWAYS_KEY)) legacy.push(key);
    }
    legacy.forEach(key => localStorage.removeItem(key));
    if (ids.size === 0) localStorage.removeItem(ALWAYS_ALL_KEY);
    else localStorage.setItem(ALWAYS_ALL_KEY, JSON.stringify([...ids]));
  } catch {
    // idem
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Espera DEPOIS de um passo ("esperar 3 s depois do Checkout"), no lugar do
// delay global. Por REQUEST, como o Always run: antes era guardada pela pasta
// em que o Runner foi aberto, e marcada no flow não valia rodando a pasta da
// US (nem no run_collection do MCP, que também lê daqui). As chaves antigas,
// por pasta (devflow_runner_delays:<pasta>), entram na leitura.
// ─────────────────────────────────────────────────────────────────────────

const DELAYS_ALL_KEY = 'devflow_runner_delays';
const DELAYS_FOLDER_KEY = 'devflow_runner_delays:';

function readDelays(raw: string | null): Record<string, number> {
  try {
    const parsed = JSON.parse(raw ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    // Entrada a entrada: um valor estranho aqui vira uma espera infinita.
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0
      )
    );
  } catch {
    return {};
  }
}

/** request id → ms de espera depois dela. */
export function loadStepDelays(): Record<string, number> {
  try {
    const delays: Record<string, number> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(DELAYS_FOLDER_KEY)) Object.assign(delays, readDelays(localStorage.getItem(key)));
    }
    // A lista nova por cima das antigas.
    return Object.assign(delays, readDelays(localStorage.getItem(DELAYS_ALL_KEY)));
  } catch {
    return {};
  }
}

export function saveStepDelays(delays: Record<string, number>) {
  try {
    // As chaves antigas por pasta saem: daqui pra frente é uma lista só.
    const legacy: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(DELAYS_FOLDER_KEY)) legacy.push(key);
    }
    legacy.forEach(key => localStorage.removeItem(key));
    // Sem nenhuma espera a chave sai do storage (a cota é compartilhada).
    if (Object.keys(delays).length === 0) localStorage.removeItem(DELAYS_ALL_KEY);
    else localStorage.setItem(DELAYS_ALL_KEY, JSON.stringify(delays));
  } catch {
    // Sem storage: vale até fechar o painel.
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Campos que a comparação entre environments ignora ("Ignore" na aba Compare).
// Por REQUEST, como as outras marcas: "na pasta toda" grava em cada request
// dela, e por isso vale também quando o Runner é aberto em outra pasta que
// contém o mesmo passo.
// ─────────────────────────────────────────────────────────────────────────

const IGNORED_KEY = 'devflow_runner_compare_ignored';

/** request id → campos ignorados ("data[*].createdAt", "header:cache-control"). */
export type IgnoredFields = Record<string, string[]>;

export function loadIgnoredFields(): IgnoredFields {
  try {
    const parsed = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .map(([id, fields]): [string, string[]] => [id, Array.isArray(fields) ? fields.filter((f): f is string => typeof f === 'string') : []])
        .filter(([, fields]) => fields.length > 0)
    );
  } catch {
    return {};
  }
}

export function saveIgnoredFields(ignored: IgnoredFields) {
  try {
    if (Object.keys(ignored).length === 0) localStorage.removeItem(IGNORED_KEY);
    else localStorage.setItem(IGNORED_KEY, JSON.stringify(ignored));
  } catch {
    // Sem storage: vale até fechar o painel.
  }
}

/** Liga ou desliga um campo ignorado nessas requests. */
export function withIgnoredField(ignored: IgnoredFields, requestIds: string[], field: string, on: boolean): IgnoredFields {
  const next = { ...ignored };
  for (const id of requestIds) {
    const fields = (next[id] ?? []).filter(f => f !== field);
    if (on) fields.push(field);
    if (fields.length > 0) next[id] = fields;
    else delete next[id];
  }
  return next;
}

/**
 * Leva as marcas do Runner de uma request pra cópia dela: "Always run"
 * (passo de limpeza), a espera depois do passo e os campos ignorados na
 * comparação. São guardadas por id da request, e a cópia nasce com id novo — antes o flow duplicado pelo MCP
 * saía sem o Cancel como limpeza e sem a espera depois do Checkout.
 * `pairs`: [id de origem, id da cópia]. Devolve quantas limpezas e esperas foram levadas.
 */
export function copyRunnerMarks(pairs: [string, string][]): { alwaysRun: number; waits: number } {
  const always = loadAlwaysRun();
  const delays = loadStepDelays();
  const ignored = loadIgnoredFields();
  let alwaysRun = 0;
  let waits = 0;
  let fields = 0;
  for (const [from, to] of pairs) {
    if (always.has(from) && !always.has(to)) {
      always.add(to);
      alwaysRun++;
    }
    if (delays[from] !== undefined && delays[to] === undefined) {
      delays[to] = delays[from];
      waits++;
    }
    if (ignored[from] && !ignored[to]) {
      ignored[to] = [...ignored[from]];
      fields++;
    }
  }
  if (alwaysRun) saveAlwaysRun(always);
  if (waits) saveStepDelays(delays);
  if (fields) saveIgnoredFields(ignored);
  return { alwaysRun, waits };
}

// Layout dos resultados do Runner: o passo aberto ao lado da lista ('side',
// o padrão) ou dentro dela ('inline', como era).
export type RunnerLayout = 'side' | 'inline';
const LAYOUT_KEY = 'devflow_runner_layout';

export function loadRunnerLayout(): RunnerLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'inline' ? 'inline' : 'side';
  } catch {
    return 'side';
  }
}

export function saveRunnerLayout(layout: RunnerLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // sem localStorage: vale só nesta sessão
  }
}

// Aba Request / Response do detalhe: os dois lados, ou um só enchendo o painel.
export type RunnerIoView = 'both' | 'request' | 'response';
const IO_VIEW_KEY = 'devflow_runner_io_view';

export function loadRunnerIoView(): RunnerIoView {
  try {
    const saved = localStorage.getItem(IO_VIEW_KEY);
    return saved === 'request' || saved === 'response' ? saved : 'both';
  } catch {
    return 'both';
  }
}

export function saveRunnerIoView(view: RunnerIoView): void {
  try {
    localStorage.setItem(IO_VIEW_KEY, view);
  } catch {
    // sem localStorage: vale só nesta sessão
  }
}
