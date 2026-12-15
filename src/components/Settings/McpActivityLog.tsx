'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  ClipboardCopy,
  Copy,
  Loader2,
  Search,
  TimerOff,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import type { UseMcpServerResult } from '@/mcp/useMcpServer';
import { averageMs, CallOutcome, formatCall, McpCallEntry, SLOW_MS } from '@/mcp/mcpCallLog';
import { buildDiagnostics } from '@/mcp/mcpDiagnostics';
import { clientSyncFailures } from '@/mcp/clientSync';
import type { LocalEntry } from '@/mcp/claudeRegistration';
import { useMcpStrings } from '@/lib/i18n/mcpStrings';
import { useLanguage } from '@/lib/i18n/language';
import { useNow } from './McpConnectionsList';

// Registro das chamadas do MCP (as últimas 300, guardadas entre aberturas):
// busca, filtros (problemas, lentas, que alteraram a árvore), agrupado por
// sessão, e cada chamada abre com os argumentos completos (sem segredos), o
// que voltou, o erro com a dica que o agente recebeu e o "Desfazer" do que
// ela mudou. O callId de cada linha é o mesmo que vai na mensagem de erro pro
// agente: "a chamada #142 falhou" se acha aqui.

type Filter = 'all' | 'problems' | 'slow' | 'changes' | 'running';

const STATUS: Record<CallOutcome, { icon: typeof CheckCircle2; className: string }> = {
  running: { icon: Loader2, className: 'text-sky-400 animate-spin' },
  ok: { icon: CheckCircle2, className: 'text-emerald-400' },
  error: { icon: XCircle, className: 'text-rose-400' },
  timeout: { icon: TimerOff, className: 'text-amber-400' },
  rejected: { icon: Ban, className: 'text-amber-400' },
  interrupted: { icon: CircleSlash, className: 'text-pm-text-muted' },
};

const isProblem = (e: McpCallEntry) => e.outcome !== 'ok' && e.outcome !== 'running';

const btn =
  'flex h-6 items-center gap-1 rounded border border-pm-border bg-pm-hover px-2 text-[11px] text-pm-text hover:bg-pm-row-active cursor-pointer';

export function McpActivityLog({ mcp }: { mcp: UseMcpServerResult }) {
  const t = useMcpStrings();
  const language = useLanguage();
  const now = useNow();
  const [session, setSession] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [undoMessage, setUndoMessage] = useState<string | null>(null);

  const locale = language === 'pt-BR' ? 'pt-BR' : 'en-GB';
  const time = (at: number) => new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateTime = (at: number) => {
    const d = new Date(at);
    const today = new Date(now).toDateString() === d.toDateString();
    return today ? time(at) : `${d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} ${time(at)}`;
  };

  const sessions = mcp.connections.sessions;
  const journalById = useMemo(() => new Map(mcp.journal.map(j => [j.callId, j])), [mcp.journal]);
  const isSlow = (e: McpCallEntry) => (e.ms ?? (e.outcome === 'running' ? now - e.at : 0)) >= SLOW_MS;

  // Base: a sessão escolhida. Os contadores dos filtros contam em cima dela.
  const inSession = useMemo(
    () => mcp.callLog.entries.filter(e => !session || e.sessionKey === session),
    [mcp.callLog.entries, session]
  );
  const counts = {
    problems: inSession.filter(isProblem).length,
    slow: inSession.filter(isSlow).length,
    changes: inSession.filter(e => journalById.has(e.callId)).length,
    running: inSession.filter(e => e.outcome === 'running').length,
  };

  const q = query.trim().toLowerCase().replace(/^#/, '');
  const entries = inSession.filter(e => {
    if (filter === 'problems' && !isProblem(e)) return false;
    if (filter === 'slow' && !isSlow(e)) return false;
    if (filter === 'changes' && !journalById.has(e.callId)) return false;
    if (filter === 'running' && e.outcome !== 'running') return false;
    if (!q) return true;
    return [e.callId, e.tool, e.client, e.args, e.result, e.error, e.code].some(v => v?.toLowerCase().includes(q));
  });

  // Agrupado por sessão (sequências seguidas da mesma sessão), pra ler "o que
  // aquele agente fez" sem misturar com o outro.
  const groups: { key: string; client: string; entries: McpCallEntry[] }[] = [];
  for (const e of entries) {
    const last = groups[groups.length - 1];
    if (last && last.key === e.sessionKey) last.entries.push(e);
    else groups.push({ key: e.sessionKey, client: e.client, entries: [e] });
  }

  const finished = entries.filter(e => e.ms !== undefined);
  const errors = entries.filter(isProblem).length;
  const avg = finished.length ? Math.round(finished.reduce((acc, e) => acc + (e.ms ?? 0), 0) / finished.length) : 0;
  const slowest = finished.reduce<McpCallEntry | null>((max, e) => (!max || (e.ms ?? 0) > (max.ms ?? 0) ? e : max), null);

  const stats = Object.entries(mcp.callLog.stats).sort((a, b) => b[1].calls - a[1].calls);

  const flash = (id: string) => {
    setCopied(id);
    setTimeout(() => setCopied(current => (current === id ? null : current)), 1800);
  };
  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(id);
    } catch {
      flash(`${id}:fail`);
    }
  };

  const copyDiagnostics = async () => {
    try {
      const [registration, serverLog] = await Promise.all([
        invoke<{ userUrl: string | null; local: LocalEntry[]; project: LocalEntry[] }>('claude_mcp_entries', { name: 'devflow' }).catch(
          () => null
        ),
        invoke<string>('mcp_log_tail', { maxLines: 60 }).catch(() => ''),
      ]);
      const text = buildDiagnostics({
        now: Date.now(),
        appVersion: mcp.appVersion,
        enabled: mcp.enabled,
        port: mcp.port,
        otherInstancePort: mcp.otherInstancePort,
        previousTokenUntil: mcp.previousTokenUntil,
        registration,
        connections: mcp.connections,
        callLog: mcp.callLog,
        serverLog,
        clientSyncFailures: clientSyncFailures(),
      });
      await copy('diag', text);
    } catch {
      flash('diag:fail');
    }
  };

  const copyLog = () =>
    copy('log', entries.map(e => formatCall(e, { changed: journalById.get(e.callId)?.affected.length })).join('\n\n'));

  const toggle = (id: string) =>
    setOpen(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const undo = (callId: string) => {
    const report = mcp.undo(callId);
    setUndoMessage(t.control.undoResult(report.reverted, report.skipped));
    setTimeout(() => setUndoMessage(null), 6000);
  };

  const chip = (value: Filter, label: string, count?: number) => (
    <button
      key={value}
      type="button"
      onClick={() => setFilter(value)}
      aria-pressed={filter === value}
      className={`flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11px] cursor-pointer transition-colors ${
        filter === value
          ? 'border-pm-text-muted/50 bg-pm-row-active text-pm-text'
          : 'border-pm-border text-pm-text-muted hover:bg-pm-hover hover:text-pm-text'
      }`}
    >
      {label}
      {count !== undefined && count > 0 && <span className="tabular-nums text-pm-text-muted">{count}</span>}
    </button>
  );

  return (
    <div className="rounded-md border border-pm-border px-3 py-2">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[11px] font-semibold text-pm-text-secondary">
          {t.activity} <span className="font-normal text-pm-text-muted">· {t.lastCalls(mcp.callLog.entries.length)}</span>
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={copyLog} title={t.log.copyLogTitle} disabled={entries.length === 0} className={`${btn} disabled:opacity-40`}>
            {copied === 'log' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
            {copied === 'log' ? t.log.copied : t.log.copyLog}
          </button>
          <button type="button" onClick={copyDiagnostics} title={t.copyDiagnosticsTitle} className={btn}>
            {copied === 'diag' ? <Check size={11} className="text-emerald-400" /> : <ClipboardCopy size={11} />}
            {copied === 'diag:fail' ? t.copyFailed : t.copyDiagnostics}
          </button>
          {confirmClear ? (
            <span className="flex items-center gap-1 text-[11px] text-pm-text-muted">
              {t.log.clearConfirm}
              <button
                type="button"
                onClick={() => {
                  mcp.clearCallLog();
                  setOpen(new Set());
                  setConfirmClear(false);
                }}
                className="flex h-6 items-center gap-1 rounded bg-rose-500/90 px-2 text-[11px] font-semibold text-white hover:bg-rose-500 cursor-pointer"
              >
                <Trash2 size={11} />
                {t.log.clear}
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className={btn}>
                {t.log.cancel}
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={mcp.callLog.entries.length === 0}
              className={`${btn} disabled:opacity-40`}
            >
              <Trash2 size={11} />
              {t.log.clear}
            </button>
          )}
        </div>
      </div>

      {/* Busca e filtros */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-[200px] flex-1">
          <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-pm-text-muted" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={t.log.search}
            spellCheck={false}
            className="h-6 w-full rounded border border-pm-border bg-pm-bg pl-6 pr-6 text-[11px] text-pm-text outline-none placeholder:text-pm-text-muted/70 focus:border-[#f26b3a]/60"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-pm-text-muted hover:text-pm-text cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </div>
        <select
          value={session}
          onChange={e => setSession(e.target.value)}
          className="h-6 rounded border border-pm-border bg-pm-hover px-1 text-[11px] text-pm-text"
        >
          <option value="">{t.allSessions}</option>
          {sessions.map(s => (
            <option key={s.key} value={s.key}>
              {s.clientName} · {t.ago(now - s.startedAt)}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {chip('all', t.log.all)}
        {chip('problems', t.log.problems, counts.problems)}
        {chip('slow', t.log.slow, counts.slow)}
        {chip('changes', t.log.changes, counts.changes)}
        {counts.running > 0 && chip('running', t.log.running, counts.running)}
      </div>

      {/* Resumo do que está na tela */}
      {entries.length > 0 && (
        <p className="mt-1.5 text-[10.5px] text-pm-text-muted">
          {t.log.summary(entries.length, errors, t.duration(avg))}
          {slowest && (slowest.ms ?? 0) >= 1000 && <> · {t.log.slowest(slowest.tool, t.duration(slowest.ms ?? 0))}</>}
        </p>
      )}
      {undoMessage && <p className="mt-1 text-[11px] text-emerald-400">{undoMessage}</p>}

      {/* Lista */}
      {entries.length === 0 ? (
        <p className="mt-2 text-[11px] text-pm-text-muted">
          {mcp.callLog.entries.length === 0 ? t.noCalls : filter === 'problems' && !q ? t.noProblems : t.log.noMatch}
        </p>
      ) : (
        <div className="mt-1.5 max-h-96 overflow-auto rounded border border-pm-border/60">
          {groups.map((group, gi) => (
            <Fragment key={`${group.key}-${gi}`}>
              {!session && (
                <div className="sticky top-0 z-10 border-b border-pm-border/60 bg-pm-surface px-2 py-1 text-[10.5px] font-medium text-pm-text-secondary">
                  {t.log.session(group.client, dateTime(group.entries[group.entries.length - 1].at))}
                </div>
              )}
              <ul className="divide-y divide-pm-border/40">
                {group.entries.map(e => {
                  const status = STATUS[e.outcome] ?? STATUS.error;
                  const Icon = status.icon;
                  const expanded = open.has(e.callId);
                  const change = journalById.get(e.callId);
                  const slow = isSlow(e);
                  return (
                    <li key={e.callId} className={isProblem(e) ? 'bg-rose-500/[0.04]' : ''}>
                      <button
                        type="button"
                        onClick={() => toggle(e.callId)}
                        aria-expanded={expanded}
                        title={t.log.expand}
                        className="flex w-full items-start gap-2 px-2 py-1.5 text-left hover:bg-pm-hover cursor-pointer"
                      >
                        <ChevronRight
                          size={12}
                          className={`mt-0.5 shrink-0 text-pm-text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
                        />
                        <Icon size={13} className={`mt-px shrink-0 ${status.className}`} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className="font-mono text-[11px] text-pm-text">{e.tool}</span>
                            {e.code && e.outcome !== 'ok' && (
                              <span className="rounded bg-rose-500/10 px-1 font-mono text-[9.5px] text-rose-300">{e.code}</span>
                            )}
                            {e.lateAfterTimeout && (
                              <span className="rounded bg-amber-500/10 px-1 text-[9.5px] text-amber-300" title={t.log.lateAfterTimeoutTitle}>
                                {t.log.lateAfterTimeout}
                              </span>
                            )}
                            {change && (
                              <span
                                className={`rounded px-1 text-[9.5px] ${
                                  change.undone ? 'bg-pm-hover text-pm-text-muted line-through' : 'bg-violet-500/15 text-violet-300'
                                }`}
                              >
                                {t.log.changed(change.affected.length)}
                              </span>
                            )}
                            <span className="truncate text-[10.5px] text-pm-text-muted">{e.client}</span>
                          </span>
                          {(e.error || e.result || e.args) && (
                            <span
                              className={`block truncate font-mono text-[10.5px] ${e.error ? 'text-rose-300/90' : 'text-pm-text-muted/80'}`}
                            >
                              {e.error ?? (e.result ? `→ ${e.result}` : e.args)}
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-0.5 text-[10.5px] tabular-nums">
                          <span className={slow ? 'text-amber-400' : 'text-pm-text-muted'} title={slow ? t.log.slowTitle : undefined}>
                            {e.outcome === 'running' ? t.duration(now - e.at) : e.ms !== undefined ? t.duration(e.ms) : t.outcome[e.outcome]}
                          </span>
                          <span className="text-pm-text-muted/70" title={`${new Date(e.at).toLocaleString(locale)} · ${t.ago(now - e.at)}`}>
                            {time(e.at)}
                          </span>
                        </span>
                      </button>

                      {expanded && (
                        <div className="border-t border-pm-border/40 bg-pm-bg/40 px-3 py-2 pl-9 text-[11px]">
                          <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-3 gap-y-1">
                            <Row label={t.log.call}>
                              <span className="font-mono">#{e.callId}</span>
                              <button
                                type="button"
                                onClick={() => copy(`id:${e.callId}`, e.callId)}
                                title={t.log.copyId}
                                className="ml-1.5 inline-flex align-middle text-pm-text-muted hover:text-pm-text cursor-pointer"
                              >
                                {copied === `id:${e.callId}` ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                              </button>
                            </Row>
                            <Row label={t.log.when}>
                              {new Date(e.at).toLocaleString(locale)} <span className="text-pm-text-muted">· {t.ago(now - e.at)}</span>
                            </Row>
                            <Row label={t.log.client}>{e.client}</Row>
                            <Row label={t.log.duration}>
                              {e.outcome === 'running' ? `${t.duration(now - e.at)} · ${t.log.stillRunning}` : e.ms !== undefined ? t.duration(e.ms) : '—'}
                              <span className={`ml-2 ${STATUS[e.outcome]?.className.replace('animate-spin', '')}`}>{t.outcome[e.outcome]}</span>
                            </Row>
                            <Row label={t.log.args}>
                              {e.detail || e.args ? (
                                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-pm-border/60 bg-pm-bg px-2 py-1 font-mono text-[10.5px] text-pm-text-secondary">
                                  {e.detail || e.args}
                                </pre>
                              ) : (
                                <span className="text-pm-text-muted">{t.log.noArgs}</span>
                              )}
                            </Row>
                            {e.result && (
                              <Row label={t.log.result}>
                                <span className="font-mono text-[10.5px] text-pm-text-secondary">{e.result}</span>
                              </Row>
                            )}
                            {e.error && (
                              <Row label={t.log.error}>
                                <span className="whitespace-pre-wrap break-words text-rose-300">
                                  {e.code && <span className="mr-1 font-mono text-[10px]">[{e.code}]</span>}
                                  {e.error}
                                </span>
                              </Row>
                            )}
                            {e.hint && (
                              <Row label={t.log.hint}>
                                <span className="text-pm-text-secondary">{e.hint}</span>
                              </Row>
                            )}
                            {change && (
                              <Row label={t.log.changes2}>
                                <span className="flex items-center gap-2">
                                  {t.log.items(change.affected.length)}
                                  {change.undone ? (
                                    <span className="text-pm-text-muted">· {t.control.undone}</span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => undo(e.callId)}
                                      title={t.control.undoTitle}
                                      className="flex h-5 items-center gap-1 rounded border border-pm-border bg-pm-hover px-1.5 text-[10.5px] text-pm-text hover:bg-pm-row-active cursor-pointer"
                                    >
                                      <Undo2 size={10} />
                                      {t.control.undo}
                                    </button>
                                  )}
                                </span>
                              </Row>
                            )}
                          </dl>
                          <button
                            type="button"
                            onClick={() => copy(`call:${e.callId}`, formatCall(e, { changed: change?.affected.length }))}
                            className={`${btn} mt-2`}
                          >
                            {copied === `call:${e.callId}` ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                            {copied === `call:${e.callId}` ? t.log.copied : t.log.copyCall}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Fragment>
          ))}
        </div>
      )}

      <p className="mt-1.5 text-[10px] text-pm-text-muted/80">{t.log.kept}</p>

      {/* Por ferramenta */}
      {stats.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[11px] text-pm-text-muted hover:text-pm-text select-none">{t.perTool}</summary>
          <table className="mt-1 w-full text-[10.5px]">
            <thead className="text-pm-text-muted">
              <tr>
                <th className="text-left font-normal">{t.colTool}</th>
                <th className="text-right font-normal">{t.colCalls}</th>
                <th className="text-right font-normal">{t.colErrors}</th>
                <th className="text-right font-normal">{t.colAvg}</th>
                <th className="text-right font-normal">{t.colMax}</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {stats.map(([tool, s]) => {
                const rate = Math.round((s.errors / s.calls) * 100);
                return (
                  <tr key={tool} className="hover:bg-pm-hover">
                    <td>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(tool);
                          setFilter('all');
                        }}
                        className="text-pm-text hover:underline cursor-pointer"
                      >
                        {tool}
                      </button>
                    </td>
                    <td className="text-right">{s.calls}</td>
                    <td className={`text-right ${rate >= 30 && s.calls >= 3 ? 'text-rose-400' : ''}`}>
                      {s.errors} ({rate}%)
                    </td>
                    <td className="text-right">{t.duration(averageMs(s))}</td>
                    <td className={`text-right ${(s.maxMs ?? 0) >= SLOW_MS ? 'text-amber-400' : ''}`}>
                      {s.maxMs !== undefined ? t.duration(s.maxMs) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1 text-[10.5px] text-pm-text-muted max-w-[60ch]">{t.perToolHint}</p>
        </details>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-pm-text-muted">{label}</dt>
      <dd className="min-w-0 text-pm-text">{children}</dd>
    </>
  );
}
