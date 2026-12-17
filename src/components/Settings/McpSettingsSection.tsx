'use client';

import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { UseMcpServerResult } from '@/mcp/useMcpServer';
import { canEndSession } from '@/mcp/mcpConnections';
import { useMcpStrings } from '@/lib/i18n/mcpStrings';
import { McpConnectionsList } from './McpConnectionsList';
import { ClaudeCodeConnect } from './ClaudeCodeConnect';
import { McpActivityLog } from './McpActivityLog';
import { AzulEngaiConnect } from './AzulEngaiConnect';
import { McpAgentControl } from './McpAgentControl';

interface McpSettingsSectionProps {
  mcp: UseMcpServerResult;
}

/** O comando como aparece na tela: com o token escondido, e sem nada enquanto
 *  o token não carregou (antes, replace("") punha as bolinhas na frente do comando). */
export function displayedCommand(command: string, token: string, showToken: boolean, loadingText = 'Loading the token…'): string {
  if (!token) return loadingText;
  return showToken ? command : command.split(token).join('•'.repeat(12));
}

export function McpSettingsSection({ mcp }: McpSettingsSectionProps) {
  const t = useMcpStrings();
  const [copied, setCopied] = useState<'command' | 'remove' | 'token' | null>(null);
  const [showToken, setShowToken] = useState(false);
  // Regenerar pede confirmação: era o que o usuário clicava quando "não
  // conectava", e derrubava as sessões abertas sem consertar nada.
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);

  const addCommand = mcp.port
    ? `claude mcp add -s user --transport http devflow http://127.0.0.1:${mcp.port}/mcp --header "Authorization: Bearer ${mcp.token}"`
    : '';
  // Sem -s user o registro vale só pra pasta onde o comando rodou; e um
  // "devflow" já registrado faz o add falhar com "already exists".
  const removeCommand = 'claude mcp remove devflow -s user';

  const copy = async (value: string, what: 'command' | 'remove' | 'token') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch (e) {
      console.error('Erro ao copiar:', e);
    }
  };

  // Sem o registro, a conversa que já estava aberta continuaria usando o MCP.
  const endSessionsOf = (clientName: string) => {
    for (const s of mcp.connections.sessions) if (s.clientName === clientName && canEndSession(s)) void mcp.endSession(s.key);
  };

  return (
    <div className="mt-5 pt-5 border-t border-pm-border">
      <div className="flex items-center justify-between gap-4 mb-2">
        <h3 className="text-sm font-semibold text-pm-text">{t.title}</h3>

        <div className="flex shrink-0 items-center gap-2">
          {mcp.enabled && (
            <button
              type="button"
              disabled={mcp.starting}
              onClick={mcp.restart}
              title={t.restartTitle}
              className="flex h-7 w-7 items-center justify-center rounded-md text-pm-text-muted transition-colors hover:bg-pm-hover hover:text-pm-text cursor-pointer disabled:opacity-50 disabled:cursor-wait"
            >
              <RefreshCw size={13} />
            </button>
          )}
          {/* Liga/desliga como um switch (não mais um botão com texto): a
              posição e a cor já dizem o estado, sem disputar espaço com o título. */}
          <button
            type="button"
            role="switch"
            aria-checked={mcp.enabled}
            disabled={mcp.starting}
            onClick={() => (mcp.enabled ? mcp.disable() : mcp.enable())}
            title={mcp.starting ? t.starting : mcp.enabled ? t.turnOff : t.turnOn}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ease-in-out
              ${mcp.enabled ? 'bg-pm-accent' : 'bg-pm-hover'}
              ${mcp.starting ? 'opacity-50 cursor-wait' : 'cursor-pointer'}
            `}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out
                ${mcp.enabled ? 'translate-x-6' : 'translate-x-1'}
              `}
            />
          </button>
        </div>
      </div>

      <div className="py-3">
        <div>
          <p className="text-sm font-medium text-pm-text">{t.serverName}</p>
          <p className="text-xs text-pm-text-muted mt-0.5 max-w-[52ch]">{t.serverDescription}</p>
        </div>

        {mcp.error && <p className="mt-2 text-xs text-rose-400">{mcp.error}</p>}

        {mcp.enabled && mcp.port && (
          <div className="mt-3 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs text-pm-text-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {t.runningOn} <span className="font-mono">127.0.0.1:{mcp.port}</span>
            </div>

            {mcp.portChanged && <p className="text-[11px] text-amber-400/90 max-w-[52ch]">{t.portChanged}</p>}

            {mcp.otherInstancePort && (
              <p className="rounded border border-rose-500/40 bg-rose-500/5 px-2 py-1.5 text-[11px] text-rose-300 max-w-[60ch]">
                {t.otherInstance(mcp.otherInstancePort, mcp.port)}
              </p>
            )}

            <ClaudeCodeConnect
              port={mcp.port}
              token={mcp.token}
              connections={mcp.connections}
              otherInstancePort={mcp.otherInstancePort}
              onTestSessionsDone={mcp.forgetIdleSessionsSince}
              onDisconnected={() => endSessionsOf('Claude Code')}
            />

            <AzulEngaiConnect port={mcp.port} token={mcp.token} onDisconnected={() => endSessionsOf('Azul EngAI')} />

            {mcp.clientSync && (mcp.clientSync.updated.length > 0 || mcp.clientSync.failed.length > 0) && (
              <p className={`text-[11px] max-w-[60ch] ${mcp.clientSync.failed.length ? 'text-rose-400' : 'text-emerald-400'}`}>
                {mcp.clientSync.updated.length > 0 &&
                  t.syncDone(mcp.clientSync.updated.map(c => (c === 'azul' ? 'Azul EngAI' : 'Claude Code')).join(', '))}
                {mcp.clientSync.failed.length > 0 &&
                  ' ' + t.syncFailed(mcp.clientSync.failed.map(f => (f.client === 'azul' ? 'Azul EngAI' : 'Claude Code')).join(', '))}
              </p>
            )}

            <details className="group">
              <summary className="cursor-pointer text-[11px] text-pm-text-muted hover:text-pm-text select-none">
                {t.manualSummary}
              </summary>
              <div className="mt-1.5">
                <p className="text-[11px] text-pm-text-muted mb-1">{t.manualAdd}</p>
                <div className="flex items-start gap-2">
                  <code className="flex-1 rounded-md border border-pm-border bg-pm-hover px-2.5 py-2 font-mono text-[11px] text-pm-text break-all">
                    {displayedCommand(addCommand, mcp.token, showToken, t.loadingToken)}
                  </code>
                  <button
                    type="button"
                    onClick={() => copy(addCommand, 'command')}
                    title={t.copyCommand}
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded text-pm-text-muted transition-colors hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                  >
                    {copied === 'command' ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  </button>
                </div>

                <p className="mt-2 text-[11px] text-pm-text-muted mb-1">{t.manualRemove}</p>
                <div className="flex items-start gap-2">
                  <code className="flex-1 rounded-md border border-pm-border bg-pm-hover px-2.5 py-2 font-mono text-[11px] text-pm-text break-all">
                    {removeCommand}
                  </code>
                  <button
                    type="button"
                    onClick={() => copy(removeCommand, 'remove')}
                    title={t.copyCommand}
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded text-pm-text-muted transition-colors hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                  >
                    {copied === 'remove' ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  </button>
                </div>

                <div className="mt-1.5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowToken(v => !v)}
                    className="text-[11px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                  >
                    {showToken ? t.hideToken : t.showToken}
                  </button>
                </div>
              </div>
            </details>

            <McpConnectionsList
              connections={mcp.connections}
              onEndSession={mcp.endSession}
              previousTokenUntil={mcp.previousTokenUntil}
            />

            <McpAgentControl mcp={mcp} />

            <McpActivityLog mcp={mcp} />

            <details className="group">
              <summary className="cursor-pointer text-[11px] text-pm-text-muted hover:text-pm-text select-none">
                {t.advanced}
              </summary>
              <div className="mt-1.5 max-w-[60ch]">
                {!confirmRegenerate ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(true)}
                    className="flex items-center gap-1 text-[11px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                  >
                    <RefreshCw size={11} />
                    {t.regenerateOpen}
                  </button>
                ) : (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-2.5 py-2 text-[11px] text-pm-text-secondary">
                    <p>{t.regenerateIntro}</p>
                    <ul className="mt-1 list-disc pl-4 space-y-0.5">
                      <li>
                        <b>{t.regenerateKeepLabel}</b>: {t.regenerateKeepText}
                      </li>
                      <li>
                        <b>{t.regenerateRevokeLabel}</b>: {t.regenerateRevokeText}
                      </li>
                    </ul>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmRegenerate(false);
                          await mcp.regenerateToken();
                        }}
                        className="rounded bg-amber-500/80 px-2 py-0.5 font-semibold text-black hover:bg-amber-400 cursor-pointer"
                      >
                        {t.regenerateKeep}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmRegenerate(false);
                          await mcp.regenerateToken({ revokeOld: true });
                        }}
                        className="rounded bg-rose-500/80 px-2 py-0.5 font-semibold text-white hover:bg-rose-500 cursor-pointer"
                      >
                        {t.regenerateRevoke}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRegenerate(false)}
                        className="rounded px-2 py-0.5 text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                      >
                        {t.cancel}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </details>

            <p className="text-[11px] text-amber-400/90">{t.credentialsWarning}</p>
          </div>
        )}
      </div>
    </div>
  );
}
