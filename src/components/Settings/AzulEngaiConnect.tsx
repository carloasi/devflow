'use client';

import { useCallback, useEffect, useState } from 'react';
import { Link2, Unlink } from 'lucide-react';
import { useMcpStrings } from '@/lib/i18n/mcpStrings';
import { azulEngaiStatus, removeAzulEngai, writeAzulEngai, type AzulEngaiStatus } from '@/mcp/clientWriters';
import { forgetSynced, rememberSynced } from '@/mcp/clientSync';
import { portOf } from '@/mcp/claudeRegistration';

// "Conectar ao Azul EngAI": só aparece com o Azul EngAI instalado. Grava o
// devflow no cadastro de MCP dele (~\.azul-engai\data\settings\mcp_settings.json
// — o registro do Claude Code não vale lá) e passa a mantê-lo atualizado
// quando a porta ou o token mudam. Avisa quando o cadastro tem entradas que
// não são servidor (um cadastro pela metade), que fazem o Azul EngAI ignorar
// todos os servidores do usuário.

export function AzulEngaiConnect({ port, token, onDisconnected }: {
  port: number;
  token: string;
  /** O registro saiu: derruba as sessões do Azul EngAI ainda abertas. */
  onDisconnected?: () => void;
}) {
  const t = useMcpStrings();
  const [status, setStatus] = useState<AzulEngaiStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(() => {
    azulEngaiStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, port, token]);

  if (!status?.installed) return null;

  const registeredPort = portOf(status.mcpUrl);
  const current = registeredPort === port;

  const connect = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await writeAzulEngai(port, token);
      await rememberSynced('azul', port, token);
      setMessage({ ok: true, text: t.azul.done });
    } catch (e) {
      setMessage({ ok: false, text: t.azul.failed((e as Error)?.message ?? String(e)) });
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await removeAzulEngai();
      forgetSynced('azul');
      onDisconnected?.();
      setMessage({ ok: true, text: t.azul.disconnected });
    } catch (e) {
      setMessage({ ok: false, text: t.azul.disconnectFailed((e as Error)?.message ?? String(e)) });
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <div className="rounded-md border border-pm-border px-3 py-2">
      <p className="text-[11px] font-semibold text-pm-text-secondary">{t.azul.title}</p>
      <p className="mt-0.5 text-[11px] text-pm-text-muted max-w-[60ch]">{t.azul.intro}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !token}
          onClick={connect}
          className="flex h-7 items-center gap-1.5 rounded-md bg-pm-accent px-3 text-xs font-semibold text-white transition hover:brightness-110 cursor-pointer disabled:opacity-50 disabled:cursor-wait"
        >
          <Link2 size={12} />
          {busy ? t.azul.connecting : t.azul.connect}
        </button>
        {status.mcpUrl && (
          <button type="button" disabled={busy} onClick={disconnect} title={t.azul.disconnectTitle} className="flex h-7 items-center gap-1.5 rounded-md border border-rose-500/40 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/10 cursor-pointer disabled:opacity-50 disabled:cursor-wait">
            <Unlink size={12} />
            {t.azul.disconnect}
          </button>
        )}
        <span className={`text-[11px] ${!status.mcpUrl ? 'text-pm-text-muted' : current ? 'text-emerald-400' : 'text-amber-400/90'}`}>
          {!status.mcpUrl ? t.azul.none : current ? t.azul.connectedTo(port) : t.azul.outdated(registeredPort ?? 0)}
        </span>
      </div>
      {(status.invalidEntries?.length ?? 0) > 0 && (
        <p className="mt-1 text-[11px] text-amber-400/90 max-w-[60ch]">{t.azul.invalid(status.invalidEntries.join(', '))}</p>
      )}
      {message && <p className={`mt-1 text-[11px] ${message.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{message.text}</p>}
    </div>
  );
}
