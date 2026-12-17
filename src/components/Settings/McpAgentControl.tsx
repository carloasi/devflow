'use client';

import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import type { UseMcpServerResult } from '@/mcp/useMcpServer';
import { useMcpStrings } from '@/lib/i18n/mcpStrings';
import { forgetOrigin, useApprovedOrigins } from '@/mcp/agentApprovals';
import { useNow } from './McpConnectionsList';

// Permissões do agente (editar a árvore / executar requests) e o diário do que
// ele mudou nesta sessão, com "Desfazer" por chamada e "Desfazer tudo".

export function McpAgentControl({ mcp }: { mcp: UseMcpServerResult }) {
  const t = useMcpStrings();
  const now = useNow();
  const [result, setResult] = useState<string | null>(null);
  const origins = useApprovedOrigins();
  const sessions = mcp.connections.sessions;
  const clientName = (key: string) => sessions.find(s => s.key === key)?.clientName ?? 'agent';
  const pending = mcp.journal.filter(e => !e.undone);

  const show = (report: { reverted: number; skipped: number }) => {
    setResult(t.control.undoResult(report.reverted, report.skipped));
    setTimeout(() => setResult(null), 6000);
  };

  return (
    <div className="rounded-md border border-pm-border px-3 py-2">
      <p className="text-[11px] font-semibold text-pm-text-secondary">{t.control.title}</p>

      <div className="mt-1 flex flex-col gap-1">
        {(
          [
            ['others', t.control.othersGroup],
            ['azul', 'Azul EngAI'],
          ] as const
        ).map(([group, title]) => (
          <fieldset key={group} className="flex flex-col gap-1">
            <legend className="pt-1 text-[10.5px] font-semibold text-pm-text-muted">{title}</legend>
            {(
              [
                ['askConnect', t.control.askConnect, t.control.askConnectHint],
                ['edit', t.control.allowEdit, t.control.allowEditHint],
                ['run', t.control.allowRun, t.control.allowRunHint],
                ['askRun', t.control.askRun, t.control.askRunHint],
                ['hidePersonal', t.control.hidePersonal, t.control.hidePersonalHint],
              ] as const
            ).map(([key, label, hint]) => {
              const disabled = key === 'askRun' && !mcp.permissions[group].run;
              return (
                <label key={key} className={`flex items-start gap-2 text-[11px] cursor-pointer ${key === 'askRun' ? 'pl-5' : ''} ${disabled ? 'opacity-50' : ''}`}>
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    disabled={disabled}
                    checked={!!mcp.permissions[group][key]}
                    onChange={e => mcp.setPermissions({ ...mcp.permissions, [group]: { ...mcp.permissions[group], [key]: e.target.checked } })}
                  />
                  <span>
                    <span className="text-pm-text">{label}</span> <span className="text-pm-text-muted">— {hint}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))}
        <p className="text-[10.5px] text-pm-text-muted">{t.control.readAlways}</p>
      </div>

      <p className="mt-2 text-[11px] font-semibold text-pm-text-secondary">{t.approval.origins}</p>
      <p className="text-[10.5px] text-pm-text-muted">{t.approval.originsHint}</p>
      {origins.length > 0 && (
        <ul className="mt-1 max-h-32 overflow-auto text-[10.5px]">
          {origins.map(origin => (
            <li key={origin} className="flex items-center gap-2 py-0.5">
              <span className="min-w-0 truncate font-mono text-pm-text" title={origin}>{origin}</span>
              <button
                type="button"
                onClick={() => forgetOrigin(origin)}
                className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
              >
                {t.approval.forget}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex items-center gap-2">
        <p className="text-[11px] font-semibold text-pm-text-secondary">{t.control.changes}</p>
        {pending.length > 0 && (
          <button
            type="button"
            onClick={() => show(mcp.undoAll())}
            className="ml-auto flex h-6 items-center gap-1 rounded border border-pm-border bg-pm-hover px-2 text-[11px] text-pm-text hover:bg-pm-row-active cursor-pointer"
          >
            <Undo2 size={11} />
            {t.control.undoAll}
          </button>
        )}
      </div>
      {result && <p className="mt-1 text-[11px] text-emerald-400">{result}</p>}
      {mcp.journal.length === 0 ? (
        <p className="mt-1 text-[11px] text-pm-text-muted">{t.control.noChanges}</p>
      ) : (
        <ul className="mt-1 max-h-48 overflow-auto divide-y divide-pm-border/50 text-[10.5px]">
          {mcp.journal.map(entry => (
            <li key={entry.callId} className="flex items-center gap-2 py-1">
              <span className="font-mono text-pm-text-muted">#{entry.callId}</span>
              <span className={`font-mono ${entry.undone ? 'text-pm-text-muted line-through' : 'text-pm-text'}`}>{entry.tool}</span>
              <span className="text-pm-text-muted">{t.control.items(entry.affected.length)}</span>
              <span className="truncate text-pm-text-muted">
                {clientName(entry.client)} · {t.ago(now - entry.at)}
              </span>
              {entry.undone ? (
                <span className="ml-auto text-pm-text-muted">{t.control.undone}</span>
              ) : (
                <button
                  type="button"
                  title={t.control.undoTitle}
                  onClick={() => show(mcp.undo(entry.callId))}
                  className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                >
                  <Undo2 size={10} />
                  {t.control.undo}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
