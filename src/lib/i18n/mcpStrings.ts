import { useLanguage, type Language } from './language'

// Textos da página Settings → Claude Code (MCP), do registro de atividade e
// do indicador MCP da barra de status. Mesmo formato do syncDiffStrings: um
// objeto por idioma com as MESMAS chaves (o tipo de `en` obriga o pt-BR a ter
// todas), funções onde entra número ou nome.

const agoEn = (ms: number) => {
  if (ms < 5_000) return 'just now'
  if (ms < 60_000) return `${Math.round(ms / 1000)} s ago`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`
  return `${Math.round(ms / 3_600_000)} h ago`
}
const agoPt = (ms: number) => {
  if (ms < 5_000) return 'agora'
  if (ms < 60_000) return `há ${Math.round(ms / 1000)} s`
  if (ms < 3_600_000) return `há ${Math.round(ms / 60_000)} min`
  return `há ${Math.round(ms / 3_600_000)} h`
}
const duration = (ms: number) => {
  if (ms < 1_000) return `${ms} ms`
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
}
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

const en = {
  ago: agoEn,
  duration,

  // Cabeçalho e servidor
  title: 'Claude Code (MCP)',
  serverName: 'Local MCP server',
  serverDescription:
    "Lets Claude Code list and run the requests in this workspace, using this app's own engine — same variable resolution, auth and scripts as the Send button. Listens on 127.0.0.1 only, and every call needs the token below.",
  restart: 'Restart',
  restartTitle:
    'Stop and start the server again, same port and token. Calls in progress get an error, but a flow or load test already running keeps hitting the API inside DevFlow until it ends. Clients keep working on their next call.',
  starting: 'Starting…',
  turnOff: 'Turn off',
  turnOn: 'Turn on',
  runningOn: 'Running on',
  portChanged:
    'The server moved to a new port (the saved one was unavailable or in the range Windows reshuffles on every boot). Clients added with the old address can\'t connect: click "Connect Claude Code" below.',
  otherInstance: (other: number, mine: number) =>
    `Another DevFlow window is already serving MCP on port ${other}, so this one moved to ${mine}. Claude Code talks to the other one (its collections, its token). Close one of them, then click Restart here.`,
  credentialsWarning:
    "While this is on, Claude Code can call your APIs with the credentials stored in your environments. Turn it off when you're not using it.",

  // Comandos manuais
  manualSummary: 'Or run the commands yourself',
  manualAdd: 'Run this once in your terminal to connect Claude Code (works in every folder). Never paste it in a chat: it carries the token.',
  manualRemove:
    'Already added before, or the port changed? Remove the old entry first, then run the command above and restart the Claude Code session:',
  copyCommand: 'Copy command',
  showToken: 'Show token',
  hideToken: 'Hide token',
  loadingToken: 'Loading the token…',

  // Avançado / regenerar
  advanced: 'Advanced',
  regenerateOpen: 'Regenerate token…',
  regenerateIntro:
    'This does not fix a connection problem — use "Test connection" for that. After regenerating, click "Connect Claude Code" again.',
  regenerateKeepLabel: 'Keep the old one for 24 h',
  regenerateKeepText: 'open Claude Code sessions keep working until then (routine rotation).',
  regenerateRevokeLabel: 'Revoke the old one now',
  regenerateRevokeText: 'if the token leaked. Every open session is refused right away and needs a new session.',
  regenerateKeep: 'Regenerate, keep old 24 h',
  regenerateRevoke: 'Regenerate and revoke old now',
  cancel: 'Cancel',

  // Conectar / testar
  claudeTitle: 'Claude Code',
  connectIntro:
    'Registers this server in your Claude Code (every folder) with the current port and token — no command to copy, the token never leaves the app. Open a new Claude Code session afterwards.',
  connect: 'Connect Claude Code',
  disconnectClaude: 'Disconnect Claude Code',
  disconnectClaudeTitle: 'Remove DevFlow from Claude Code and end its open sessions. The server stays on, and you can connect again.',
  disconnecting: 'Disconnecting…',
  disconnected: 'Disconnected: Claude Code no longer has DevFlow. To use it again, click "Connect Claude Code".',
  disconnectFailed: (error: string) => `Could not disconnect Claude Code: ${error}`,
  connecting: 'Connecting…',
  connectBlocked: (port: number) => `Another DevFlow is serving MCP on ${port}: close one of them first`,
  test: 'Test connection',
  testing: 'Testing…',
  testTitle: 'Runs `claude mcp list` and checks the port, the token and old entries in other folders',
  busyConnect: 'Registering, then testing — Claude Code checks every MCP server you have, so this can take up to a minute if one of them is slow.',
  busyTest: 'Testing — Claude Code checks every MCP server you have, so this can take up to a minute if one of them is slow.',
  cliFailed: (error: string) => `Could not run the claude CLI: ${error}`,
  registerFailed: (error: string) => `Could not register DevFlow in Claude Code: ${error}`,
  removeLocalFailed: (folder: string, error: string) => `Could not remove the old entry in ${folder}: ${error}`,

  // Diagnóstico do teste
  diag: {
    otherInstance: (port: number) =>
      `Another DevFlow window is serving MCP on port ${port} — Claude Code talks to that one. Close one of them, then click Restart here.`,
    notRegistered: 'Claude Code does not have DevFlow registered. Click "Connect Claude Code".',
    wrongPort: (registered: number, app: number) =>
      `Claude Code points to port ${registered}, but DevFlow is on ${app}. Click "Connect Claude Code".`,
    staleToken: 'The token registered in Claude Code is out of date. Click "Connect Claude Code".',
    connected:
      'Connected. NEW Claude Code sessions see DevFlow. A session that was already open before a change keeps what it loaded: open a new one (reconnecting it is not enough).',
    unreachable: (detail?: string) => `Claude Code cannot reach DevFlow${detail ? ` (${detail})` : ''}. Click "Restart", then test again.`,
    unknownStatus: 'Could not read the status from `claude mcp list`.',
    localEntries: (n: number, list: string) =>
      `${n} folder(s) have a local entry that overrides this one when Claude Code runs there: ${list}. "Connect Claude Code" removes them.`,
    portLabel: (port: number | string) => `port ${port}`,
    projectEntry: (folder: string, port: number | string) =>
      `${folder}\\.mcp.json also registers devflow (port ${port}) and overrides this one there. It is a project file: edit or remove that entry yourself.`,
  },

  // Conexões
  connections: 'Connections',
  noneActive: 'none active',
  active: (n: number) => `${n} active`,
  noSessions:
    'No client has called the server since it started. After adding it, start a new Claude Code session — the server shows up under /mcp and here, on its first call.',
  statusPending: 'waiting for approval',
  statusRunning: (tool: string, more: number, time: string) => `running ${tool}${more ? ` (+${more})` : ''} · ${time}`,
  statusEndedHere: (ago: string) => `ended here · ${ago}`,
  statusDisconnected: (ago: string) => `disconnected · ${ago}`,
  statusConnected: (ago: string) => `connected · last call ${ago}`,
  statusIdle: (ago: string) => `idle · last call ${ago}`,
  toolCalls: (n: number) => `${n} tool ${plural(n, 'call', 'calls')}`,
  since: (ago: string) => `since ${ago}`,
  lastTool: 'last:',
  disconnect: 'Disconnect',
  disconnectRunning:
    'End this session. The tool already running finishes in DevFlow, but its result no longer reaches the client.',
  disconnectIdle:
    'End this session: its next call is refused and the client has to reconnect (in Claude Code: /mcp → devflow → Reconnect).',
  oldTokenAccepted: (n: number, clients: string, until: string) =>
    `${n} ${plural(n, 'session', 'sessions')} (${clients}) still use the previous token, accepted until ${until}. Open a new Claude Code session before then — no need to add the server again.`,
  oldTokenExpired: (n: number, clients: string) =>
    `${n} ${plural(n, 'session', 'sessions')} (${clients}) used the previous token, which is no longer accepted: their next call is refused. Open a new Claude Code session — no need to add the server again.`,
  rejectionReason: { missing: 'missing', wrong: 'wrong', rotated: 'regenerated (expired)', revoked: 'revoked' } as Record<
    'missing' | 'wrong' | 'rotated' | 'revoked',
    string
  >,
  refused: (count: string, reason: string, ago: string, client?: string) =>
    `Refused ${count} ${count === '1' ? 'call' : 'calls'} with a ${reason} token — last ${ago}${client ? ` (${client})` : ''}. If "Test connection" says Connected, that session started before the token changed: open a NEW Claude Code session (reconnecting it is not enough). Otherwise click "Connect Claude Code".`,

  // Atividade
  activity: 'Activity',
  lastCalls: (n: number) => `last ${n} calls`,
  allSessions: 'All sessions',
  onlyProblems: 'Only problems',
  copyDiagnostics: 'Copy diagnostics',
  copyFailed: 'Could not copy',
  copyDiagnosticsTitle:
    'Copies a report without the token: version, port, registration, sessions, refused calls, last errors, per-tool numbers and the server log. Paste it in a chat or a bug.',
  noProblems: 'No problems so far.',
  noCalls: 'No tool calls yet.',
  outcome: { running: 'running', ok: 'ok', error: 'error', timeout: 'timeout', rejected: 'refused', interrupted: 'interrupted' } as Record<
    'running' | 'ok' | 'error' | 'timeout' | 'rejected' | 'interrupted',
    string
  >,
  perTool: 'Per tool',
  colTool: 'Tool',
  colCalls: 'Calls',
  colErrors: 'Errors',
  colAvg: 'Avg',
  colMax: 'Max',
  perToolHint: 'A tool that fails often (red) usually means its description or arguments confuse the agents. Click a tool to filter the log.',
  log: {
    search: 'Search tool, arguments, result, error or #id…',
    all: 'All',
    problems: 'Problems',
    slow: 'Slow',
    changes: 'Changed the tree',
    running: 'Running',
    summary: (calls: number, errors: number, avg: string) =>
      `${calls} ${plural(calls, 'call', 'calls')} · ${errors} ${plural(errors, 'error', 'errors')} · avg ${avg}`,
    slowest: (tool: string, took: string) => `slowest: ${tool} (${took})`,
    noMatch: 'No call matches the filter.',
    copyLog: 'Copy log',
    copyLogTitle: 'Copies the calls shown (with the filter applied) as text, without secrets — paste it in a chat or a bug.',
    copied: 'Copied',
    clear: 'Clear',
    clearConfirm: 'Clear the whole log?',
    cancel: 'Cancel',
    kept: 'Kept between restarts · last 300 calls · secrets are never stored.',
    session: (client: string, time: string) => `${client} · from ${time}`,
    changed: (n: number) => `changed ${n}`,
    slowTitle: 'Took 10 s or more',
    expand: 'Show details',
    call: 'Call',
    when: 'When',
    client: 'Client',
    duration: 'Duration',
    args: 'Arguments',
    noArgs: '(no arguments)',
    result: 'Result',
    error: 'Error',
    hint: 'What the agent was told to do',
    changes2: 'Changes',
    items: (n: number) => `${n} ${plural(n, 'item', 'items')} in the tree`,
    copyCall: 'Copy this call',
    copyId: 'Copy the id',
    stillRunning: 'still running',
    lateAfterTimeout: 'finished after the timeout',
    lateAfterTimeoutTitle: 'The client got a TIMEOUT, but the app finished the call afterwards: what it did (create, change, run) happened.',
  },

  // Azul EngAI
  azul: {
    title: 'Azul EngAI',
    intro:
      'Azul EngAI keeps its own MCP server list (mcp_settings.json, in ~\\.azul-engai\\data\\settings) — the Claude Code registration does not count there. This button writes DevFlow in that list with the current port and token, and keeps it updated when they change.',
    connect: 'Connect Azul EngAI',
    disconnect: 'Disconnect Azul EngAI',
    disconnectTitle: 'Remove DevFlow from the Azul EngAI MCP list and end its open sessions. The other servers stay.',
    disconnected: 'Disconnected: Azul EngAI no longer has DevFlow.',
    disconnectFailed: (error: string) => `Could not disconnect Azul EngAI: ${error}`,
    connecting: 'Connecting…',
    connectedTo: (port: number) => `Connected — Azul EngAI points to port ${port}. Start a new conversation in Azul EngAI.`,
    outdated: (port: number) => `Azul EngAI points to port ${port}, not this one: click Connect Azul EngAI.`,
    invalid: (names: string) =>
      `The Azul EngAI MCP list has entries that are not servers (${names}) — they make it ignore ALL your servers. Connect Azul EngAI removes them.`,
    none: 'Not connected yet.',
    done: 'Written. Start a NEW conversation in Azul EngAI so it loads DevFlow.',
    failed: (error: string) => `Could not write the Azul EngAI config: ${error}`,
    notConnected: 'Azul EngAI is installed but does not have DevFlow: click "Connect Azul EngAI".',
    wrongPort: (azulPort: number, app: number) =>
      `Azul EngAI points to port ${azulPort}, but DevFlow is on ${app}: click "Connect Azul EngAI".`,
    connected: 'Azul EngAI points to this server. Start a new conversation there if it was open before a change.',
  },
  syncDone: (clients: string) => `Updated with the new port/token: ${clients}. Start new conversations in them.`,
  syncFailed: (clients: string) => `Could not update: ${clients}. Click their Connect button.`,

  // Selo na árvore
  treeBadge: 'AI',
  treeBadgeTitle: 'Created or changed by an agent (MCP) in this session. Undo it in Settings → Claude Code (MCP) → Agent changes.',

  // Controle do agente
  control: {
    title: 'Agent permissions and changes',
    askConnect: 'Ask before connecting',
    askConnectHint: 'the first contact of each session; off = it connects right away',
    allowEdit: 'Edit the tree',
    allowEditHint: 'create, change, move and delete requests and folders; create and change themes',
    allowRun: 'Run requests',
    allowRunHint: 'run_request, run_collection, load tests, OAuth sign-in — calls real APIs',
    othersGroup: 'Claude Code and other clients',
    askRun: 'Ask before each run',
    askRunHint: 'you confirm in DevFlow; production always asks',
    hidePersonal: 'Hide personal data in responses',
    hidePersonalHint: 'CPF, e-mail, phone, names, birth date and documents become "•••(email 1)"; the same value keeps the same number',
    readAlways: 'Reading is always allowed.',
    changes: 'Agent changes',
    noChanges: 'No changes by agents in this session.',
    items: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
    undo: 'Undo',
    undone: 'undone',
    undoAll: 'Undo all',
    undoResult: (reverted: number, skipped: number) =>
      `Reverted ${reverted} item(s).${skipped ? ` ${skipped} changed later by someone else and were kept.` : ''}`,
    undoTitle: 'Puts back what this call changed. Items changed later (by you or another call) are kept as they are.',
  },

  // Janela de aprovação (McpApprovalDialog) e a lista de endereços liberados
  approval: {
    who: (client: string, tool: string) => `Asked by ${client} (${tool})`,
    originTitle: 'An agent wants to send a request to a new address',
    originRequest: (name: string) => `Request: "${name}"`,
    originText:
      'The request can carry your tokens and keys. Allow it only if you know this address — if you did not expect it, the agent may have been misled by text it read.',
    scriptsTitle: (n: number) => (n === 1 ? 'An agent wants to run a script it wrote' : `An agent wants to run ${n} scripts it wrote`),
    scriptsText:
      'These scripts can read the variables of your environment, including tokens and passwords, and show them to the agent. Read them before allowing. You will not be asked again unless they change.',
    deny: "Don't allow",
    once: 'Only this time',
    always: 'Always allow this address',
    allowScripts: 'Allow these scripts',
    maybeProduction: 'Nothing in this address says it is a test one. If it is production, choose "Only this time" so DevFlow asks every time.',
    productionTitle: 'An agent wants to run this in PRODUCTION',
    productionRun: 'The environment name looks like production: orders, payments and cancellations there are real.',
    runTitle: 'An agent wants to run requests',
    runEnvironment: (name?: string) => (name ? `Environment: ${name}` : 'No environment selected'),
    runText: 'It calls the real APIs, with your credentials. The answer is valid for this run only.',
    allowRun: 'Run this time',
    origins: 'Addresses agents can send to',
    originsHint: 'DevFlow asks the first time an agent sends to an address. The ones you always allow are listed here.',
    forget: 'Remove',
    connectTitle: (client: string) => `${client} wants to connect`,
    connectWho: (client: string) => `Asked by ${client}`,
    connectLog: (callIds: string[]) =>
      `Logged as ${callIds.length > 1 ? 'calls' : 'call'} ${callIds.map(id => `#${id}`).join(', ')} in Settings → Claude Code (MCP) → Activity.`,
    connectText:
      'Once connected, it can see this workspace and its requests, and run them if you allow that too. Allow only an agent you opened yourself — if you did not expect this, deny it. Allowing it stops asking again for this same source until DevFlow is closed.',
    allowConnect: 'Allow',
  },

  // Barra de status
  bar: {
    serverOn: (port: number | null) => `MCP server on 127.0.0.1:${port}`,
    otherInstance: (port: number) => `Another DevFlow window is serving MCP on ${port}: Claude Code talks to that one. Close one of them.`,
    noClient: 'No client connected',
    running: (tool: string) => `running ${tool}`,
    lastCall: (ago: string) => `last call ${ago}`,
    refused: (ago: string) => `Refused a call with a wrong token ${ago}`,
    oldToken: (n: number) => `${n} session(s) on the previous token: open a new Claude Code session`,
  },
}

export type McpStrings = typeof en
export type DiagnoseStrings = McpStrings['diag']

const ptBR: McpStrings = {
  ago: agoPt,
  duration,

  title: 'Claude Code (MCP)',
  serverName: 'Servidor MCP local',
  serverDescription:
    'Permite que o Claude Code liste e execute as requests deste workspace usando o próprio motor do app — mesma resolução de variáveis, autenticação e scripts do botão Send. Escuta só em 127.0.0.1, e toda chamada exige o token abaixo.',
  restart: 'Reiniciar',
  restartTitle:
    'Para e sobe o servidor de novo, na mesma porta e com o mesmo token. Chamadas em andamento recebem erro, mas um flow ou teste de carga que já esteja rodando continua chamando a API dentro do DevFlow até terminar. Os clientes voltam a funcionar na próxima chamada.',
  starting: 'Iniciando…',
  turnOff: 'Desligar',
  turnOn: 'Ligar',
  runningOn: 'Rodando em',
  portChanged:
    'O servidor mudou de porta (a salva estava ocupada ou na faixa que o Windows sorteia a cada boot). Clientes registrados com o endereço antigo não conectam: clique em "Conectar ao Claude Code" abaixo.',
  otherInstance: (other: number, mine: number) =>
    `Outra janela do DevFlow já serve o MCP na porta ${other}, então esta foi para a ${mine}. O Claude Code fala com a outra (as collections e o token dela). Feche uma delas e clique em Reiniciar aqui.`,
  credentialsWarning:
    'Enquanto estiver ligado, o Claude Code pode chamar as suas APIs com as credenciais dos seus environments. Desligue quando não estiver usando.',

  manualSummary: 'Ou rode os comandos você mesmo',
  manualAdd:
    'Rode uma vez no terminal para conectar o Claude Code (vale em todas as pastas). Nunca cole num chat: o comando leva o token.',
  manualRemove:
    'Já tinha registrado antes, ou a porta mudou? Remova a entrada antiga primeiro, depois rode o comando acima e abra uma sessão nova do Claude Code:',
  copyCommand: 'Copiar comando',
  showToken: 'Mostrar token',
  hideToken: 'Esconder token',
  loadingToken: 'Carregando o token…',

  advanced: 'Avançado',
  regenerateOpen: 'Regenerar token…',
  regenerateIntro:
    'Isto não conserta problema de conexão — para isso, use "Testar conexão". Depois de regenerar, clique em "Conectar ao Claude Code" de novo.',
  regenerateKeepLabel: 'Manter o antigo por 24 h',
  regenerateKeepText: 'as sessões abertas do Claude Code continuam funcionando até lá (troca de rotina).',
  regenerateRevokeLabel: 'Revogar o antigo agora',
  regenerateRevokeText: 'se o token vazou. Toda sessão aberta é recusada na hora e precisa de uma sessão nova.',
  regenerateKeep: 'Regenerar e manter o antigo 24 h',
  regenerateRevoke: 'Regenerar e revogar o antigo agora',
  cancel: 'Cancelar',

  claudeTitle: 'Claude Code',
  connectIntro:
    'Registra este servidor no seu Claude Code (todas as pastas) com a porta e o token atuais — sem comando para copiar, e o token não sai do app. Depois, abra uma sessão nova do Claude Code.',
  connect: 'Conectar ao Claude Code',
  disconnectClaude: 'Desconectar do Claude Code',
  disconnectClaudeTitle: 'Tira o DevFlow do Claude Code e encerra as sessões abertas dele. O servidor continua ligado, e dá para conectar de novo.',
  disconnecting: 'Desconectando…',
  disconnected: 'Desconectado: o Claude Code não tem mais o DevFlow. Para usar de novo, clique em "Conectar ao Claude Code".',
  disconnectFailed: (error: string) => `Não deu para desconectar do Claude Code: ${error}`,
  connecting: 'Conectando…',
  connectBlocked: (port: number) => `Outro DevFlow serve o MCP na ${port}: feche um deles primeiro`,
  test: 'Testar conexão',
  testing: 'Testando…',
  testTitle: 'Roda `claude mcp list` e confere a porta, o token e entradas antigas em outras pastas',
  busyConnect:
    'Registrando e depois testando — o Claude Code testa todos os seus servidores MCP, então pode levar até um minuto se algum estiver lento.',
  busyTest: 'Testando — o Claude Code testa todos os seus servidores MCP, então pode levar até um minuto se algum estiver lento.',
  cliFailed: (error: string) => `Não foi possível rodar o claude: ${error}`,
  registerFailed: (error: string) => `Não foi possível registrar o DevFlow no Claude Code: ${error}`,
  removeLocalFailed: (folder: string, error: string) => `Não foi possível remover a entrada antiga em ${folder}: ${error}`,

  diag: {
    otherInstance: (port: number) =>
      `Outra janela do DevFlow serve o MCP na porta ${port} — o Claude Code fala com ela. Feche uma delas e clique em Reiniciar aqui.`,
    notRegistered: 'O Claude Code não tem o DevFlow registrado. Clique em "Conectar ao Claude Code".',
    wrongPort: (registered: number, app: number) =>
      `O Claude Code aponta para a porta ${registered}, mas o DevFlow está na ${app}. Clique em "Conectar ao Claude Code".`,
    staleToken: 'O token registrado no Claude Code está desatualizado. Clique em "Conectar ao Claude Code".',
    connected:
      'Conectado. Sessões NOVAS do Claude Code enxergam o DevFlow. Uma sessão que já estava aberta antes de uma mudança continua com o que carregou: abra uma nova (reconectar não basta).',
    unreachable: (detail?: string) =>
      `O Claude Code não consegue falar com o DevFlow${detail ? ` (${detail})` : ''}. Clique em "Reiniciar" e teste de novo.`,
    unknownStatus: 'Não foi possível ler o status no `claude mcp list`.',
    localEntries: (n: number, list: string) =>
      `${n} pasta(s) têm uma entrada local que ganha desta quando o Claude Code roda nelas: ${list}. "Conectar ao Claude Code" remove essas entradas.`,
    portLabel: (port: number | string) => `porta ${port}`,
    projectEntry: (folder: string, port: number | string) =>
      `${folder}\\.mcp.json também registra o devflow (porta ${port}) e ganha deste ali. É um arquivo do projeto: edite ou remova essa entrada você mesmo.`,
  },

  connections: 'Conexões',
  noneActive: 'nenhuma ativa',
  active: (n: number) => `${n} ${plural(n, 'ativa', 'ativas')}`,
  noSessions:
    'Nenhum cliente chamou o servidor desde que ele subiu. Depois de registrar, abra uma sessão nova do Claude Code — o servidor aparece no /mcp e aqui, na primeira chamada.',
  statusPending: 'aguardando aprovação',
  statusRunning: (tool: string, more: number, time: string) => `rodando ${tool}${more ? ` (+${more})` : ''} · ${time}`,
  statusEndedHere: (ago: string) => `encerrada aqui · ${ago}`,
  statusDisconnected: (ago: string) => `desconectada · ${ago}`,
  statusConnected: (ago: string) => `conectada · última chamada ${ago}`,
  statusIdle: (ago: string) => `ociosa · última chamada ${ago}`,
  toolCalls: (n: number) => `${n} ${plural(n, 'chamada', 'chamadas')}`,
  since: (ago: string) => `desde ${ago}`,
  lastTool: 'última:',
  disconnect: 'Desconectar',
  disconnectRunning:
    'Encerra esta sessão. A ferramenta que já está rodando termina dentro do DevFlow, mas o resultado não chega mais ao cliente.',
  disconnectIdle:
    'Encerra esta sessão: a próxima chamada dela é recusada e o cliente precisa reconectar (no Claude Code: /mcp → devflow → Reconnect).',
  oldTokenAccepted: (n: number, clients: string, until: string) =>
    `${n} ${plural(n, 'sessão', 'sessões')} (${clients}) ainda ${plural(n, 'usa', 'usam')} o token anterior, aceito até ${until}. Abra uma sessão nova do Claude Code antes disso — não precisa registrar o servidor de novo.`,
  oldTokenExpired: (n: number, clients: string) =>
    `${n} ${plural(n, 'sessão', 'sessões')} (${clients}) ${plural(n, 'usou', 'usaram')} o token anterior, que não é mais aceito: a próxima chamada é recusada. Abra uma sessão nova do Claude Code — não precisa registrar o servidor de novo.`,
  rejectionReason: { missing: 'ausente', wrong: 'errado', rotated: 'regenerado (expirado)', revoked: 'revogado' },
  refused: (count: string, reason: string, ago: string, client?: string) =>
    `${count} ${count === '1' ? 'chamada recusada' : 'chamadas recusadas'} com token ${reason} — a última ${ago}${client ? ` (${client})` : ''}. Se "Testar conexão" disser Conectado, essa sessão abriu antes de o token mudar: abra uma sessão NOVA do Claude Code (reconectar não basta). Senão, clique em "Conectar ao Claude Code".`,

  activity: 'Atividade',
  lastCalls: (n: number) => `últimas ${n} chamadas`,
  allSessions: 'Todas as sessões',
  onlyProblems: 'Só problemas',
  copyDiagnostics: 'Copiar diagnóstico',
  copyFailed: 'Não foi possível copiar',
  copyDiagnosticsTitle:
    'Copia um relatório sem o token: versão, porta, registro, sessões, chamadas recusadas, últimos erros, números por ferramenta e o log do servidor. Cole num chat ou num bug.',
  noProblems: 'Nenhum problema até agora.',
  noCalls: 'Nenhuma chamada de ferramenta ainda.',
  outcome: { running: 'rodando', ok: 'ok', error: 'erro', timeout: 'sem resposta', rejected: 'recusada', interrupted: 'interrompida' },
  perTool: 'Por ferramenta',
  colTool: 'Ferramenta',
  colCalls: 'Chamadas',
  colErrors: 'Erros',
  colAvg: 'Média',
  colMax: 'Máx.',
  perToolHint:
    'Uma ferramenta que falha muito (em vermelho) costuma indicar que a descrição ou os argumentos dela confundem os agentes. Clique numa ferramenta para filtrar o registro.',
  log: {
    search: 'Buscar ferramenta, argumentos, resultado, erro ou #id…',
    all: 'Todas',
    problems: 'Problemas',
    slow: 'Lentas',
    changes: 'Alteraram a árvore',
    running: 'Rodando',
    summary: (calls: number, errors: number, avg: string) =>
      `${calls} ${plural(calls, 'chamada', 'chamadas')} · ${errors} ${plural(errors, 'erro', 'erros')} · média ${avg}`,
    slowest: (tool: string, took: string) => `mais lenta: ${tool} (${took})`,
    noMatch: 'Nenhuma chamada com esse filtro.',
    copyLog: 'Copiar log',
    copyLogTitle: 'Copia as chamadas mostradas (com o filtro aplicado) em texto, sem segredos — cole num chat ou num bug.',
    copied: 'Copiado',
    clear: 'Limpar',
    clearConfirm: 'Apagar todo o registro?',
    cancel: 'Cancelar',
    kept: 'Guardado entre aberturas do app · últimas 300 chamadas · segredos nunca são gravados.',
    session: (client: string, time: string) => `${client} · desde ${time}`,
    changed: (n: number) => `alterou ${n}`,
    slowTitle: 'Levou 10 s ou mais',
    expand: 'Ver detalhes',
    call: 'Chamada',
    when: 'Quando',
    client: 'Cliente',
    duration: 'Duração',
    args: 'Argumentos',
    noArgs: '(sem argumentos)',
    result: 'Resultado',
    error: 'Erro',
    hint: 'O que o agente foi orientado a fazer',
    changes2: 'Alterações',
    items: (n: number) => `${n} ${plural(n, 'item', 'itens')} na árvore`,
    copyCall: 'Copiar esta chamada',
    copyId: 'Copiar o id',
    stillRunning: 'ainda rodando',
    lateAfterTimeout: 'terminou depois do timeout',
    lateAfterTimeoutTitle: 'O cliente recebeu TIMEOUT, mas o app terminou a chamada depois: o que ela fazia (criar, alterar, rodar) aconteceu.',
  },

  azul: {
    title: 'Azul EngAI',
    intro:
      'O Azul EngAI tem a própria lista de servidores MCP (mcp_settings.json, em ~\\.azul-engai\\data\\settings) — o registro do Claude Code não vale lá. Este botão grava o DevFlow nessa lista com a porta e o token atuais, e mantém atualizado quando eles mudam.',
    connect: 'Conectar ao Azul EngAI',
    disconnect: 'Desconectar do Azul EngAI',
    disconnectTitle: 'Tira o DevFlow da lista de MCP do Azul EngAI e encerra as sessões abertas dele. Os outros servidores ficam.',
    disconnected: 'Desconectado: o Azul EngAI não tem mais o DevFlow.',
    disconnectFailed: (error: string) => `Não deu para desconectar do Azul EngAI: ${error}`,
    connecting: 'Conectando…',
    connectedTo: (port: number) => `Conectado — o Azul EngAI aponta para a porta ${port}. Abra uma conversa nova no Azul EngAI.`,
    outdated: (port: number) => `O Azul EngAI aponta para a porta ${port}, não para esta: clique em Conectar ao Azul EngAI.`,
    invalid: (names: string) =>
      `A lista de MCP do Azul EngAI tem entradas que não são servidores (${names}) — elas fazem ele ignorar TODOS os seus servidores. O Conectar ao Azul EngAI as remove.`,
    none: 'Ainda não conectado.',
    done: 'Gravado. Abra uma conversa NOVA no Azul EngAI para ele carregar o DevFlow.',
    failed: (error: string) => `Não foi possível gravar a configuração do Azul EngAI: ${error}`,
    notConnected: 'O Azul EngAI está instalado, mas não tem o DevFlow: clique em "Conectar ao Azul EngAI".',
    wrongPort: (azulPort: number, app: number) =>
      `O Azul EngAI aponta para a porta ${azulPort}, mas o DevFlow está na ${app}: clique em "Conectar ao Azul EngAI".`,
    connected: 'O Azul EngAI aponta para este servidor. Abra uma conversa nova lá se ela já estava aberta antes de uma mudança.',
  },
  syncDone: (clients: string) => `Atualizados com a porta/token novos: ${clients}. Abra conversas novas neles.`,
  syncFailed: (clients: string) => `Não foi possível atualizar: ${clients}. Clique no botão Conectar deles.`,

  treeBadge: 'IA',
  treeBadgeTitle: 'Criado ou alterado por um agente (MCP) nesta sessão. Desfaça em Settings → Claude Code (MCP) → Alterações do agente.',

  control: {
    title: 'Permissões e alterações do agente',
    askConnect: 'Perguntar antes de conectar',
    askConnectHint: 'o primeiro contato de cada sessão; desligado = conecta direto',
    allowEdit: 'Editar a árvore',
    allowEditHint: 'criar, alterar, mover e apagar requests e pastas; criar e alterar temas',
    allowRun: 'Executar requests',
    allowRunHint: 'run_request, run_collection, testes de carga, login OAuth — chama APIs de verdade',
    othersGroup: 'Claude Code e outros clientes',
    askRun: 'Perguntar antes de cada execução',
    askRunHint: 'você confirma no DevFlow; produção sempre pergunta',
    hidePersonal: 'Esconder dados pessoais das respostas',
    hidePersonalHint: 'CPF, e-mail, telefone, nomes, nascimento e documentos viram "•••(email 1)"; o mesmo valor mantém o mesmo número',
    readAlways: 'Ler é sempre permitido.',
    changes: 'Alterações do agente',
    noChanges: 'Nenhuma alteração de agente nesta sessão.',
    items: (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`,
    undo: 'Desfazer',
    undone: 'desfeita',
    undoAll: 'Desfazer tudo',
    undoResult: (reverted: number, skipped: number) =>
      `${reverted} item(ns) voltaram.${skipped ? ` ${skipped} foram mudados depois por outra pessoa e ficaram como estão.` : ''}`,
    undoTitle: 'Volta o que esta chamada mudou. Itens mudados depois (por você ou outra chamada) ficam como estão.',
  },

  approval: {
    who: (client: string, tool: string) => `Pedido por ${client} (${tool})`,
    originTitle: 'Um agente quer enviar uma request para um endereço novo',
    originRequest: (name: string) => `Request: "${name}"`,
    originText:
      'A request pode levar seus tokens e chaves. Só permita se você conhece este endereço — se não esperava por isso, o agente pode ter sido enganado por um texto que leu.',
    scriptsTitle: (n: number) => (n === 1 ? 'Um agente quer rodar um script que ele escreveu' : `Um agente quer rodar ${n} scripts que ele escreveu`),
    scriptsText:
      'Estes scripts conseguem ler as variáveis do seu environment, inclusive tokens e senhas, e mostrá-las ao agente. Leia antes de permitir. Só volta a perguntar se eles mudarem.',
    deny: 'Não permitir',
    once: 'Só desta vez',
    always: 'Sempre permitir este endereço',
    allowScripts: 'Permitir estes scripts',
    maybeProduction: 'Nada neste endereço diz que ele é de teste. Se for produção, escolha "Só desta vez", para o DevFlow perguntar sempre.',
    productionTitle: 'Um agente quer executar isto em PRODUÇÃO',
    productionRun: 'O nome do environment parece de produção: pedidos, pagamentos e cancelamentos ali são reais.',
    runTitle: 'Um agente quer executar requests',
    runEnvironment: (name?: string) => (name ? `Environment: ${name}` : 'Nenhum environment selecionado'),
    runText: 'Isso chama as APIs de verdade, com as suas credenciais. A resposta vale só para esta execução.',
    allowRun: 'Executar desta vez',
    origins: 'Endereços para onde agentes podem enviar',
    originsHint: 'O DevFlow pergunta na primeira vez que um agente envia para um endereço. Os que você liberou para sempre ficam aqui.',
    forget: 'Remover',
    connectTitle: (client: string) => `${client} quer se conectar`,
    connectWho: (client: string) => `Pedido por ${client}`,
    connectLog: (callIds: string[]) =>
      `Registrado como ${callIds.length > 1 ? 'as chamadas' : 'a chamada'} ${callIds.map(id => `#${id}`).join(', ')} em Configurações → Claude Code (MCP) → Atividade.`,
    connectText:
      'Depois de conectado, ele vê este workspace e as requests dele, e roda, se você permitir isso também. Permita só um agente que você mesmo abriu — se não esperava por isso, negue. Permitir para de perguntar de novo pra essa mesma fonte até o DevFlow fechar.',
    allowConnect: 'Permitir',
  },

  bar: {
    serverOn: (port: number | null) => `Servidor MCP em 127.0.0.1:${port}`,
    otherInstance: (port: number) => `Outra janela do DevFlow serve o MCP na ${port}: o Claude Code fala com ela. Feche uma delas.`,
    noClient: 'Nenhum cliente conectado',
    running: (tool: string) => `rodando ${tool}`,
    lastCall: (ago: string) => `última chamada ${ago}`,
    refused: (ago: string) => `Chamada recusada por token errado ${ago}`,
    oldToken: (n: number) => `${n} ${plural(n, 'sessão', 'sessões')} no token anterior: abra uma sessão nova do Claude Code`,
  },
}

const STRINGS: Record<Language, McpStrings> = { en, 'pt-BR': ptBR }

export function mcpStrings(language: Language): McpStrings {
  return STRINGS[language] ?? en
}

export function useMcpStrings(): McpStrings {
  return mcpStrings(useLanguage())
}
