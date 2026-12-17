'use client';

import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Link2, Stethoscope, Unlink } from 'lucide-react';
import { McpConnections } from '@/mcp/mcpConnections';
import {
  addArgs,
  diagnose,
  Diagnosis,
  listArgs,
  LocalEntry,
  parseMcpList,
  portOf,
  removeLocalArgs,
  removeUserArgs,
  SERVER_NAME,
  localEntriesToRemove,
} from '@/mcp/claudeRegistration';
import { claudeBinaryPath } from '@/claude/binaryPath';
import { useMcpStrings } from '@/lib/i18n/mcpStrings';
import { forgetSynced, rememberSynced } from '@/mcp/clientSync';
import { azulEngaiStatus } from '@/mcp/clientWriters';

// Botões "Connect Claude Code" e "Test connection": o app registra o servidor
// no Claude Code do usuário (CLI, escopo de usuário) e confere se ficou certo,
// sem o usuário copiar nem ver o token.

interface CliOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface Entries {
  userUrl: string | null;
  local: LocalEntry[];
  project: LocalEntry[];
}

const runCli = (args: string[], cwd?: string) => invoke<CliOutput>('claude_mcp', { binaryPath: claudeBinaryPath(), args, cwd });

const COLOR: Record<Diagnosis['level'], string> = {
  ok: 'text-emerald-400',
  warn: 'text-amber-400/90',
  error: 'text-rose-400',
};

export function ClaudeCodeConnect({
  port,
  token,
  connections,
  otherInstancePort,
  onTestSessionsDone,
  onDisconnected,
}: {
  port: number;
  token: string;
  connections: McpConnections;
  otherInstancePort?: number | null;
  /** O health check do `claude mcp list` abre uma sessão: some com ela depois. */
  onTestSessionsDone?: (since: number) => void;
  /** O registro saiu: derruba as sessões do Claude Code ainda abertas. */
  onDisconnected?: () => void;
}) {
  const t = useMcpStrings();
  const [busy, setBusy] = useState<'connect' | 'disconnect' | 'test' | null>(null);
  const [result, setResult] = useState<Diagnosis[]>([]);
  // As recusas chegam por evento enquanto o CLI testa: lidas do render mais
  // recente, não do clique.
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;

  const test = async (): Promise<Diagnosis[]> => {
    const rejectionsBefore = connectionsRef.current.rejections[0]?.at ?? 0;
    const startedAt = Date.now();
    const [list, entries, azul] = await Promise.all([
      runCli(listArgs),
      invoke<Entries>('claude_mcp_entries', { name: SERVER_NAME }),
      azulEngaiStatus().catch(() => null),
    ]);
    // O `claude mcp list` testa o servidor com o header registrado: se o
    // token estiver velho, o próprio DevFlow registra a recusa nesse meio tempo.
    await new Promise(resolve => setTimeout(resolve, 300));
    const latest = connectionsRef.current.rejections[0]?.at ?? 0;
    onTestSessionsDone?.(startedAt);
    const azulDiag: Diagnosis[] = [];
    if (azul?.installed) {
      const azulPort = portOf(azul.mcpUrl);
      if (!azul.mcpUrl) azulDiag.push({ level: 'warn', message: t.azul.notConnected });
      else if (azulPort !== port) azulDiag.push({ level: 'error', message: t.azul.wrongPort(azulPort ?? 0, port) });
      else azulDiag.push({ level: 'ok', message: t.azul.connected });
    }
    return [...diagnose({
      appPort: port,
      list: parseMcpList(`${list.stdout}\n${list.stderr}`),
      userUrl: entries.userUrl,
      local: entries.local,
      project: entries.project,
      rejectedDuringTest: latest > rejectionsBefore && latest >= startedAt,
      otherInstancePort,
    }, t.diag), ...azulDiag];
  };

  const onTest = async () => {
    setBusy('test');
    setResult([]);
    try {
      setResult(await test());
    } catch (e) {
      setResult([{ level: 'error', message: t.cliFailed((e as Error)?.message ?? String(e)) }]);
    } finally {
      setBusy(null);
    }
  };

  /** Tira as entradas locais (por pasta); devolve um aviso pra cada uma que não saiu. */
  const removeLocalEntries = async (): Promise<Diagnosis[]> => {
    const notes: Diagnosis[] = [];
    const entries = await invoke<Entries>('claude_mcp_entries', { name: SERVER_NAME });
    for (const entry of localEntriesToRemove(entries.local)) {
      try {
        const out = await runCli(removeLocalArgs, entry.folder);
        if (out.code !== 0) notes.push({ level: 'warn', message: t.removeLocalFailed(entry.folder, out.stderr.trim() || out.stdout.trim()) });
      } catch (e) {
        notes.push({ level: 'warn', message: t.removeLocalFailed(entry.folder, (e as Error)?.message ?? String(e)) });
      }
    }
    return notes;
  };

  const onDisconnect = async () => {
    setBusy('disconnect');
    setResult([]);
    try {
      const notes = await removeLocalEntries();
      const out = await runCli(removeUserArgs);
      // Quem diz se saiu é o arquivo: sem registro, o CLI também devolve erro.
      const left = await invoke<Entries>('claude_mcp_entries', { name: SERVER_NAME });
      if (left.userUrl) throw new Error(out.stderr.trim() || out.stdout.trim() || `exit code ${out.code}`);
      forgetSynced('claude');
      onDisconnected?.();
      // O .mcp.json é do repositório: só avisa.
      for (const entry of left.project) notes.push({ level: 'warn', message: t.diag.projectEntry(entry.folder, portOf(entry.url) ?? '?') });
      setResult([{ level: 'ok', message: t.disconnected }, ...notes]);
    } catch (e) {
      setResult([{ level: 'error', message: t.disconnectFailed((e as Error)?.message ?? String(e)) }]);
    } finally {
      setBusy(null);
    }
  };

  const onConnect = async () => {
    setBusy('connect');
    setResult([]);
    let notes: Diagnosis[] = [];
    try {
      // Entradas locais antigas ganham da de usuário dentro daquela pasta.
      notes = await removeLocalEntries();
      // "No MCP server found" quando não havia: tudo bem.
      await runCli(removeUserArgs).catch(() => undefined);
      const added = await runCli(addArgs(port, token));
      if (added.code !== 0) {
        throw new Error(added.stderr.trim() || added.stdout.trim() || `exit code ${added.code}`);
      }
      // Daqui pra frente, porta ou token novos regravam o Claude Code sozinhos.
      await rememberSynced('claude', port, token);
      setResult([...(await test()), ...notes]);
    } catch (e) {
      setResult([...notes, { level: 'error', message: t.registerFailed((e as Error)?.message ?? String(e)) }]);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-md border border-pm-border px-3 py-2">
      <p className="text-[11px] font-semibold text-pm-text-secondary">{t.claudeTitle}</p>
      <p className="mt-0.5 text-[11px] text-pm-text-muted mb-1.5 max-w-[60ch]">{t.connectIntro}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!!busy || !token || !!otherInstancePort}
          title={otherInstancePort ? t.connectBlocked(otherInstancePort) : undefined}
          onClick={onConnect}
          className="flex h-7 items-center gap-1.5 rounded-md bg-pm-accent px-3 text-xs font-semibold text-white transition hover:brightness-110 cursor-pointer disabled:opacity-50 disabled:cursor-wait"
        >
          <Link2 size={12} />
          {busy === 'connect' ? t.connecting : t.connect}
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={onTest}
          title={t.testTitle}
          className="flex h-7 items-center gap-1.5 rounded-md border border-pm-border bg-pm-hover px-3 text-xs font-semibold text-pm-text transition-colors hover:bg-pm-row-active cursor-pointer disabled:opacity-50 disabled:cursor-wait"
        >
          <Stethoscope size={12} />
          {busy === 'test' ? t.testing : t.test}
        </button>
        <button type="button" disabled={!!busy} onClick={onDisconnect} title={t.disconnectClaudeTitle} className="flex h-7 items-center gap-1.5 rounded-md border border-rose-500/40 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/10 cursor-pointer disabled:opacity-50 disabled:cursor-wait">
          <Unlink size={12} />
          {busy === 'disconnect' ? t.disconnecting : t.disconnectClaude}
        </button>
      </div>
      {busy && busy !== 'disconnect' && (
        <p className="mt-1.5 text-[11px] text-pm-text-muted max-w-[60ch]">{busy === 'connect' ? t.busyConnect : t.busyTest}</p>
      )}
      {result.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {result.map((r, i) => (
            <li key={i} className={`text-[11px] max-w-[64ch] ${COLOR[r.level]}`}>
              {r.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
