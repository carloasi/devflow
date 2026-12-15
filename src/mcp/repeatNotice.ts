// ─────────────────────────────────────────────────────────────────────────
// Aviso de laço numa ferramenta de LEITURA chamada de novo com os mesmos
// argumentos.
//
// Um modelo mais fraco entra em laço chamando a mesma consulta: o Azul EngAI
// parou um run depois de 7 list_flow_recipes iguais (antes, 5 get_mcp_status).
// A resposta era idêntica, e nada nela dizia que aquilo já tinha sido lido.
// O get_mcp_status já tinha o próprio aviso; este vale para as outras.
// ─────────────────────────────────────────────────────────────────────────

/** O que fazer em vez de repetir, por ferramenta. */
const NEXT: Record<string, string> = {
  list_flow_recipes:
    'Pick the recipe that fits from "recipes" above and call get_flow_recipe {"id": "<that id>"}. If none fits, build the flow with create_flow and copyFrom steps (find the requests with list_folders / search_requests).',
  get_flow_recipe:
    'Ask the user the "ask" questions the request has not answered (ONE round), then call create_flow_from_recipe with the answers.',
  list_folders: 'Use an id from this list: list_requests {"folderId": ...}, get_request, or the tool your plan needs next.',
  list_requests: 'Use an id from this list (get_request, update_request, run_request…) — or ask the user if none is the right one.',
  search_requests: 'Use one of these results, or search with different words — the same query returns the same answer.',
  get_script_api:
    'You already have the WHOLE script API (see your first call). Anything not declared there does not exist in DevFlow. Next: read the flow\'s scripts with validate_flow {"folderId": ...} or get_request, then fix them with set_request_script. If you need something the API lacks, ask the user.',
};

const DEFAULT_NEXT = 'Use this answer and call the next tool your plan needs — or ask the user if you are stuck.';

/**
 * `repeats` = quantas chamadas iguais (mesma ferramenta, mesmos argumentos)
 * vieram logo antes desta. Com 1 ou mais, a resposta ganha `repeated` e
 * `next` no começo. Só objeto: outro formato volta como veio.
 */
export function withRepeatNotice(tool: string, result: unknown, repeats: number): unknown {
  if (repeats < 1 || !result || typeof result !== 'object' || Array.isArray(result)) return result;
  // O "next" da própria resposta (list_flow_recipes já traz um) não pode
  // passar por cima do aviso.
  const { next: ownNext, ...rest } = result as Record<string, unknown>;
  const notice = {
    repeated: `You already called ${tool} with these same arguments ${repeats} time(s) in a row, and the answer did not change. Do NOT call it again.`,
    next: NEXT[tool] ?? (typeof ownNext === 'string' ? ownNext : DEFAULT_NEXT),
  };
  // Da 2ª repetição em diante, só o aviso: devolver tudo de novo alimentava o
  // "pedir de novo esperando outra resposta" (o Azul EngAI pediu o
  // get_script_api 6 vezes, cada uma com os mesmos 6,5 KB). A 1ª repetição
  // ainda traz o conteúdo, caso o modelo o tenha perdido.
  if (repeats >= 2) return { ...notice, omitted: 'Same answer as your previous calls — not repeated here. Use the one you already have.' };
  return { ...notice, ...rest };
}

/**
 * Conta, por sessão, quantas vezes seguidas a MESMA leitura (ferramenta e
 * argumentos) devolveu a MESMA resposta. Antes contava só pela chamada: o
 * agente pedia o get_last_run, o usuário rodava o flow no app, o agente pedia
 * de novo — e o run novo vinha escondido ("did not change", "omitted").
 * Resposta diferente zera a conta e volta inteira.
 */
export function createRepeatTracker() {
  const last = new Map<string, { call: string; hash: number; count: number }>();
  return {
    /** Uma leitura: devolve quantas iguais (com a mesma resposta) vieram logo antes. */
    read(session: string, tool: string, args: string, result: unknown): number {
      const call = `${tool}\u0000${args}`;
      const hash = hashText(JSON.stringify(result) ?? '');
      const previous = last.get(session);
      const count = previous && previous.call === call && previous.hash === hash ? previous.count + 1 : 0;
      last.set(session, { call, hash, count });
      return count;
    },
    /** Outra ferramenta no meio interrompe a sequência. */
    other(session: string) {
      last.delete(session);
    },
  };
}

// FNV-1a: só pra comparar respostas sem guardar o texto (pode ter MB).
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
