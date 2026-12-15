// ─────────────────────────────────────────────────────────────────────────
// Prompts do MCP: atalhos prontos que o cliente mostra como comando.
//
// No Claude Code aparecem como /mcp__devflow__criar_fluxo etc. O usuário não
// precisa saber o nome da skill nem a ordem das ferramentas: o prompt já leva
// o passo a passo certo (e as regras: não executar sem pedido, não ler valor
// de variável, não pedir token).
// ─────────────────────────────────────────────────────────────────────────

export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPrompt {
  name: string;
  description: string;
  arguments: McpPromptArgument[];
  build: (args: Record<string, string>) => string;
}

const RULES =
  'Rules: never read environment variable values (names only); do not run anything that creates data unless the user asks; never ask the user for the MCP token; if a tool error has a "code", follow its "hint" and quote its "callId". Answer in the language the user writes in.';

export const MCP_PROMPTS: McpPrompt[] = [
  {
    name: 'criar_fluxo',
    description: 'Create a DevFlow flow from a request in plain words (uses the ready-made recipes when one fits).',
    arguments: [{ name: 'pedido', description: 'What the flow must do, e.g. "reserva paga VCP-SDU com 1 adulto".', required: true }],
    build: a =>
      [
        `Create a DevFlow flow for: ${a.pedido ?? '(ask the user what the flow must do)'}`,
        'Steps: 1) list_flow_recipes and pick the recipe that fits; 2) get_flow_recipe and read its "ask"; 3) ask the user, in ONE round, only what the request above did not answer; 4) create_flow_from_recipe with the answers (dryRun first if a step is "A LEVANTAR"); follow every "blocker"; 5) check "review" with get_request on the created steps; 6) deliver the "deliveryTable", the variables to create ("variablesToCreate") and the ones to fill in DevFlow ("emptyVariables" — names only; never ask for their values), and say it was NOT executed.',
        'Without a recipe: create_flow with {"copyFrom": <source>} steps (no get_request just to retype a request), then validate_flow.',
        RULES,
      ].join('\n'),
  },
  {
    name: 'criar_suite',
    description: 'Build a test suite in DevFlow from a list or file of test cases (ID, change, expected status/code).',
    arguments: [{ name: 'casos', description: 'The cases, or the path of the file that has them.', required: true }],
    build: a =>
      [
        `Build a DevFlow test suite for these cases: ${a.casos ?? '(ask the user for the cases)'}`,
        'Steps: 1) map groups and cases with the expected result of each; ask in ONE round about preconditions you cannot create and cases that create real data; 2) create the suite folder (create_folder) and, per group, ONE create_flow whose cases copy the base request ({"copyFrom": ...}) and send only "bodyPatch"/"bodyRemove" and "expect" ({"status", "codes", "fields"}); 3) only if the user agreed, run the whole suite once with run_collection detail: "failures" and report its "matrix".',
        RULES,
      ].join('\n'),
  },
  {
    name: 'investigar_falha',
    description: 'Find out why the last run of a flow failed and what to fix — without re-running everything.',
    arguments: [{ name: 'pasta', description: 'Flow folder (id or path). Empty = the most recent run.', required: false }],
    build: a =>
      [
        `Explain why the last run${a.pasta ? ` of "${a.pasta}"` : ''} failed.`,
        // Antes: "re-run only from the failing step" — mas o hint do explain_failure às vezes
        // manda começar ANTES (o environment já não tem o que o run gravou: refazer só o
        // passo usaria, por exemplo, um pedido antigo) ou rodar a linha de dados no app.
        `Steps: 1) explain_failure${a.pasta ? ` with folderId "${a.pasta}"` : ''}; 2) say the cause in one or two sentences (script path, missing variable, body, environment); 3) propose the fix and, only if the user agrees, apply it (set_request_script / update_request) and re-run exactly as explain_failure's "hint" says — its startAt may be BEFORE the failing step, or it may ask the user to re-run in the DevFlow app.`,
        RULES,
      ].join('\n'),
  },
  {
    name: 'conferir_conexao',
    description: 'Check the DevFlow MCP connection: app version, workspace, environment, token of this session and recent errors.',
    arguments: [],
    build: () =>
      [
        'Check the DevFlow MCP connection.',
        'Call get_mcp_status and report: app version, workspace and environment, whether this session uses the current token, other DevFlow windows, and the last errors with their callId. Follow its "advice". If the token is the previous one or was refused, tell the user to start a new session of their AI client (Claude Code: open a NEW session, not /mcp reconnect; Azul EngAI: restart it or reload its devflow MCP server) — never to regenerate the token.',
        RULES,
      ].join('\n'),
  },
];

export function listPrompts() {
  return MCP_PROMPTS.map(({ name, description, arguments: args }) => ({ name, description, arguments: args }));
}

export function getPrompt(name: string, args: Record<string, string> = {}) {
  const prompt = MCP_PROMPTS.find(p => p.name === name);
  if (!prompt) throw new Error(`Prompt "${name}" not found. Available: ${MCP_PROMPTS.map(p => p.name).join(', ')}.`);
  // Argumento que não é texto (um número, um booleano): vira texto. Antes o
  // .trim() quebrava com TypeError, sem dizer o que estava errado.
  args = Object.fromEntries(
    Object.entries(args ?? {}).map(([key, value]) => [key, value == null ? '' : typeof value === 'string' ? value : String(value)])
  );
  const missing = prompt.arguments.filter(a => a.required && !(args[a.name] ?? '').trim()).map(a => a.name);
  if (missing.length) throw new Error(`Missing argument(s): ${missing.join(', ')}.`);
  return {
    description: prompt.description,
    messages: [{ role: 'user', content: { type: 'text', text: prompt.build(args) } }],
  };
}
