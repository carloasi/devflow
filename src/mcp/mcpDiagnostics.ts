// Texto do "Copy diagnostics": tudo o que ajuda a achar um problema de
// conexão ou de ferramenta, pronto pra colar num chat ou num bug — e NADA de
// token (o token nem passa por aqui; as URLs vêm sem header).

import type { McpCallLog } from './mcpCallLog';
import { averageMs } from './mcpCallLog';
import type { McpConnections } from './mcpConnections';
import { sessionStatus } from './mcpConnections';
import type { LocalEntry } from './claudeRegistration';

export interface DiagnosticsInput {
  now: number;
  appVersion: string;
  enabled: boolean;
  port: number | null;
  otherInstancePort: number | null;
  previousTokenUntil: number | null;
  registration: { userUrl: string | null; local: LocalEntry[]; project: LocalEntry[] } | null;
  connections: McpConnections;
  callLog: McpCallLog;
  serverLog: string;
  /** Clientes cuja configuração não pôde ser atualizada (token/porta antigos). */
  clientSyncFailures?: { client: string; error: string; at: number }[];
}

const iso = (ms: number) => new Date(ms).toISOString();

export function buildDiagnostics(d: DiagnosticsInput): string {
  const lines: string[] = [];
  lines.push('# DevFlow MCP diagnostics', '');
  lines.push(`- generated: ${iso(d.now)}`);
  lines.push(`- app version: ${d.appVersion || 'unknown'}`);
  lines.push(`- server: ${d.enabled ? `on, 127.0.0.1:${d.port ?? '?'}` : 'off'}`);
  if (d.otherInstancePort) lines.push(`- ANOTHER DevFlow window serves MCP on ${d.otherInstancePort}`);
  lines.push(`- previous token accepted until: ${d.previousTokenUntil ? iso(d.previousTokenUntil) : 'none'}`);

  lines.push('', '## Claude Code registration (URLs only)');
  if (!d.registration) {
    lines.push('- could not read');
  } else {
    lines.push(`- user scope: ${d.registration.userUrl ?? 'not registered'}`);
    for (const e of d.registration.local) lines.push(`- local entry (overrides user scope there): ${e.folder} → ${e.url}`);
    for (const e of d.registration.project) lines.push(`- .mcp.json (project scope): ${e.folder} → ${e.url}`);
  }

  // Cliente com configuração desatualizada: explica uma recusa de token.
  if (d.clientSyncFailures?.length) {
    lines.push('', '## Client config NOT updated (may still use the old token)');
    for (const f of d.clientSyncFailures) lines.push(`- ${f.client === 'azul' ? 'Azul EngAI' : 'Claude Code'} at ${iso(f.at)}: ${f.error}`);
  }

  lines.push('', '## Sessions');
  if (d.connections.sessions.length === 0) lines.push('- none');
  for (const s of d.connections.sessions) {
    lines.push(
      `- ${s.clientName}${s.clientVersion ? ` ${s.clientVersion}` : ''}: ${sessionStatus(s, d.now)}, ${s.calls} calls, last ${iso(s.lastSeenAt)}${
        s.usesOldToken ? ', ON PREVIOUS TOKEN' : ''
      }${s.endedHere ? ', ended in the panel' : ''}`
    );
  }
  if (d.connections.rejections.length) {
    lines.push('', '## Refused calls');
    for (const r of d.connections.rejections) lines.push(`- ${iso(r.at)}: ${r.reason} token (${r.userAgent ?? 'client'})`);
  }

  const problems = d.callLog.entries.filter(e => e.outcome !== 'ok' && e.outcome !== 'running').slice(0, 20);
  lines.push('', '## Last errors (up to 20)');
  if (problems.length === 0) lines.push('- none');
  for (const e of problems) {
    lines.push(`- #${e.callId} ${iso(e.at)} ${e.client} ${e.tool} → ${e.outcome} [${e.code ?? '-'}] ${e.error ?? ''}`.trim());
    if (e.args) lines.push(`  args: ${e.args}`);
    // O que o agente recebeu pra se corrigir: quem lê o diagnóstico vê se a
    // dica fazia sentido (o STALE_TOKEN errado mandava abrir sessão nova).
    if (e.hint) lines.push(`  hint: ${e.hint}`);
  }

  const stats = Object.entries(d.callLog.stats).sort((a, b) => b[1].calls - a[1].calls);
  if (stats.length) {
    lines.push('', '## Per tool (since the server started)');
    for (const [tool, s] of stats) {
      lines.push(`- ${tool}: ${s.calls} calls, ${s.errors} errors (${Math.round((s.errors / s.calls) * 100)}%), avg ${averageMs(s)} ms`);
    }
  }

  lines.push('', '## Server log (last lines)', d.serverLog.trim() || '(empty)');
  return lines.join('\n');
}
