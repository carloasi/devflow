// ─────────────────────────────────────────────────────────────────────────
// Modo enxuto do MCP, pra clientes com menos contexto e capacidade (o Azul
// EngAI, marcado pelo X-DevFlow-Client que o DevFlow grava na config dele).
//
// A lista completa tem 35 ferramentas e ~44 mil caracteres de nomes,
// descrições e parâmetros (~12 mil tokens) antes da primeira chamada. Um modelo
// mais fraco se perde nela e entra em laço (o Azul EngAI já parou runs depois de
// 7 list_flow_recipes iguais). No modo enxuto o tools/list traz só o caminho
// comum — achar, criar por receita ou à mão, ajustar, rodar e investigar — e as
// respostas longas vêm menores. As outras ferramentas continuam funcionando se
// forem chamadas pelo nome; só não ocupam o contexto.
// ─────────────────────────────────────────────────────────────────────────

/** As ferramentas do modo enxuto, na ordem em que um fluxo comum as usa. */
export const LEAN_TOOL_NAMES: readonly string[] = [
  'list_flow_recipes',
  'get_flow_recipe',
  'create_flow_from_recipe',
  'create_flow',
  'list_folders',
  // As que a skill manda usar: muitos clientes só chamam o que está na lista.
  'list_requests',
  'search_requests',
  'get_request',
  'duplicate_request',
  'list_environments',
  'get_script_api',
  'update_request',
  'set_request_script',
  'validate_flow',
  'run_collection',
  'run_request',
  'get_last_run',
  'explain_failure',
  'get_mcp_status',
];

/** Cliente que recebe o modo enxuto: hoje, o Azul EngAI. */
export function isLeanClient(clientTag?: string, clientName?: string): boolean {
  return clientTag?.toLowerCase() === 'azul-engai' || clientName === 'Azul EngAI';
}

export function leanTools<T extends { name: string }>(tools: T[]): T[] {
  const byName = new Map(tools.map(t => [t.name, t]));
  const hidden = tools.map(t => t.name).filter(name => !LEAN_TOOL_NAMES.includes(name));
  // Texto que manda usar uma ferramenta fora da lista (o get_last_run cita o
  // get_response; o create_flow_from_recipe, o get_example) diz que ela existe:
  // um cliente que só chama o que está na lista ficava num beco sem saída.
  return LEAN_TOOL_NAMES.map(name => byName.get(name))
    .filter((t): t is T => !!t)
    .map(tool => JSON.parse(noteHiddenTools(JSON.stringify(tool), hidden)) as T);
}

/** Na 1ª citação de cada ferramenta fora da lista enxuta: "(not in this list — call it by name)". */
export function noteHiddenTools(text: string, hidden: readonly string[]): string {
  let out = text;
  for (const name of hidden) {
    out = out.replace(new RegExp(`\\b${name}\\b(?! \\(not in)`), `${name} (not in this list — call it by name)`);
  }
  return out;
}

/** Corpo padrão do run_request e do explain_failure no modo enxuto (antes 100 mil / 20 mil). */
export const LEAN_BODY_CHARS = 4_000;

/**
 * A partir de quantos passos o run_collection/get_last_run resumem (falhas
 * completas, uma linha pro resto). Modo enxuto: acima de 3 — antes um fluxo de
 * até 10 passos voltava completo, com corpo e logs de cada um.
 */
export function longFlowSteps(lean: boolean | undefined, normal: number): number {
  return lean ? 3 : normal;
}

/** Pastas por página no list_folders: menos no modo enxuto. */
export function defaultFolderLimit(lean: boolean | undefined): number {
  return lean ? 50 : 100;
}

/** Corpo de resposta padrão no get_last_run: menor no modo enxuto. */
export function defaultBodyChars(lean: boolean | undefined, failed: boolean): number {
  if (lean) return failed ? 4_000 : 1_000;
  return failed ? 20_000 : 3_000;
}
