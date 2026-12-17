'use client';

import { useEffect, useState } from 'react';
import { McpConnections, McpSession, sessionStatus, connectedSessions, canEndSession } from '@/mcp/mcpConnections';
import { useMcpStrings, type McpStrings } from '@/lib/i18n/mcpStrings';

// Lista de quem está usando o servidor MCP: uma linha por sessão (cliente),
// com o que está rodando agora e a última ferramenta. Embaixo, as chamadas
// recusadas por token — o sinal mais comum de "a IA não conecta".

/** Relógio pra os "há X s" andarem sozinhos. */
export function useNow(intervalMs = 5_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const DOT: Record<ReturnType<typeof sessionStatus>, string> = {
  pending: 'bg-amber-400 animate-pulse',
  running: 'bg-sky-400 animate-pulse',
  active: 'bg-emerald-400',
  idle: 'bg-pm-text-muted/50',
  closed: 'border border-pm-text-muted/60',
};

function statusText(session: McpSession, now: number, t: McpStrings): string {
  const status = sessionStatus(session, now);
  if (status === 'pending') return t.statusPending;
  if (status === 'running') {
    const run = session.running[0];
    return t.statusRunning(run.tool, session.running.length - 1, t.duration(now - run.since));
  }
  if (status === 'closed') {
    const ago = t.ago(now - (session.closedAt ?? now));
    return session.endedHere ? t.statusEndedHere(ago) : t.statusDisconnected(ago);
  }
  if (status === 'active') return t.statusConnected(t.ago(now - session.lastSeenAt));
  return t.statusIdle(t.ago(now - session.lastSeenAt));
}

function SessionRow({
  session,
  now,
  t,
  onEnd,
}: {
  session: McpSession;
  now: number;
  t: McpStrings;
  onEnd?: (sessionId: string) => void;
}) {
  const status = sessionStatus(session, now);
  const last = session.lastTool;
  return (
    <li className="flex items-start gap-2 py-1.5">
      <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT[status]}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className={`text-xs font-medium ${status === 'closed' ? 'text-pm-text-muted' : 'text-pm-text'}`}>
            {session.clientName}
          </span>
          {session.clientVersion && <span className="text-[10px] text-pm-text-muted font-mono">{session.clientVersion}</span>}
          <span className="text-[11px] text-pm-text-muted truncate">· {statusText(session, now, t)}</span>
        </div>
        <div className="text-[10.5px] text-pm-text-muted/80">
          {t.toolCalls(session.calls)} · {t.since(t.ago(now - session.startedAt))}
          {last && (
            <>
              {' '}· {t.lastTool} <span className="font-mono">{last.name}</span>{' '}
              <span className={last.ok ? 'text-emerald-400/90' : 'text-rose-400/90'}>{last.ok ? '✓' : '✗'}</span>{' '}
              {t.duration(last.ms)}
              {/* O quê, não só qual ferramenta: "run_request ✓ 1.2s · Login (B2B - TST)". */}
              {last.args && <span className="text-pm-text-muted/80"> · {last.args}</span>}
            </>
          )}
        </div>
      </div>
      {onEnd && canEndSession(session) && (
        <button
          type="button"
          onClick={() => onEnd(session.key)}
          title={session.running.length > 0 ? t.disconnectRunning : t.disconnectIdle}
          className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-pm-text-muted transition-colors hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
        >
          {t.disconnect}
        </button>
      )}
    </li>
  );
}

export function McpConnectionsList({
  connections,
  onEndSession,
  previousTokenUntil,
}: {
  connections: McpConnections;
  onEndSession?: (sessionId: string) => void;
  previousTokenUntil?: number | null;
}) {
  const t = useMcpStrings();
  const now = useNow();
  const connected = connectedSessions(connections, now);
  const lastRejection = connections.rejections[0];
  const onOldToken = connected.filter(s => s.usesOldToken);
  const clients = onOldToken.map(s => s.clientName).join(', ');

  return (
    <div className="rounded-md border border-pm-border px-3 py-2">
      <p className="text-[11px] font-semibold text-pm-text-secondary">
        {t.connections}{' '}
        <span className="font-normal text-pm-text-muted">· {connected.length === 0 ? t.noneActive : t.active(connected.length)}</span>
      </p>

      {connections.sessions.length === 0 ? (
        <p className="mt-1 text-[11px] text-pm-text-muted max-w-[60ch]">{t.noSessions}</p>
      ) : (
        <ul className="mt-0.5 divide-y divide-pm-border/50">
          {connections.sessions.map(session => (
            <SessionRow key={session.key} session={session} now={now} t={t} onEnd={onEndSession} />
          ))}
        </ul>
      )}

      {onOldToken.length > 0 && (
        <p className="mt-2 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-300 max-w-[60ch]">
          {previousTokenUntil && now < previousTokenUntil
            ? t.oldTokenAccepted(onOldToken.length, clients, new Date(previousTokenUntil).toLocaleString())
            : t.oldTokenExpired(onOldToken.length, clients)}
        </p>
      )}

      {lastRejection && (
        <p className="mt-2 text-[11px] text-amber-400/90 max-w-[60ch]">
          {t.refused(
            connections.rejections.length === 5 ? '5+' : String(connections.rejections.length),
            t.rejectionReason[lastRejection.reason] ?? lastRejection.reason,
            t.ago(now - lastRejection.at),
            lastRejection.userAgent
          )}
        </p>
      )}
    </div>
  );
}
