'use client'

import { useEffect } from 'react'
import { Plug, ShieldAlert, X } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { answerPrompt, useApprovalPrompt, type ApprovalAnswer, type ApprovalPrompt } from '@/mcp/agentApprovals'
import { useMcpStrings } from '@/lib/i18n/mcpStrings'

// A pergunta que só o usuário responde: um agente quer executar em produção
// (ou qualquer coisa, se está em "perguntar"), enviar pra um endereço novo, ou
// rodar um script que ele mesmo escreveu (ver mcp/agentApprovals).
// O foco começa no "Não permitir" e Esc é não: um Enter distraído não libera.
// Tudo que vem do agente (nomes, código) entra como texto.
//
// "connect" é só um agente avisando que chegou — não trava a tela: aparece
// num cartão no canto (aceitar/negar/fechar), e dá pra continuar usando o
// DevFlow enquanto decide. Os outros (produção, endereço novo, script) são
// mais sensíveis e continuam bloqueando.

const BUTTON = 'h-7 px-3 rounded-md text-xs font-medium border border-pm-border text-pm-text-secondary hover:bg-pm-hover cursor-pointer'

function useAttentionOnNewPrompt(id: number | undefined) {
  // O usuário costuma estar na janela do agente: pisca o DevFlow na barra.
  useEffect(() => {
    if (id === undefined) return
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow, UserAttentionType }) => getCurrentWindow().requestUserAttention(UserAttentionType.Critical))
      .catch(() => {})
  }, [id])
}

function ConnectToast({ prompt }: { prompt: ApprovalPrompt }) {
  const t = useMcpStrings().approval
  useAttentionOnNewPrompt(prompt.id)
  const answer = (value: ApprovalAnswer) => answerPrompt(prompt.id, value)

  return (
    <div
      role="alertdialog"
      aria-label={t.connectTitle(prompt.client)}
      className="fixed bottom-4 right-4 z-[10002] flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-0 overflow-hidden rounded-lg border border-pm-border bg-pm-surface text-pm-text shadow-2xl font-sans"
    >
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-pm-border">
        <span className="w-[22px] h-[22px] shrink-0 rounded-md bg-amber-500/15 text-amber-300 flex items-center justify-center">
          <Plug size={13} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-pm-text">{t.connectTitle(prompt.client)}</span>
        <button
          type="button"
          onClick={() => answer('deny')}
          aria-label={t.deny}
          className="shrink-0 flex size-6 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-2 px-3 py-2.5">
        <p className="text-[11px] text-pm-text-muted break-words">{t.connectWho(prompt.client)}</p>
        {prompt.userAgent && (
          <code className="rounded-md border border-pm-border bg-pm-bg px-2.5 py-2 text-[11.5px] break-all">{prompt.userAgent}</code>
        )}
        {prompt.callId && (
          <p className="text-[11px] text-pm-text-muted break-words">
            {t.connectLog([prompt.callId, ...(prompt.extraCallIds ?? [])])}
          </p>
        )}
        <p className="text-[11.5px] text-pm-text-secondary leading-relaxed">{t.connectText}</p>
      </div>

      <div className="flex justify-end gap-2 px-3 py-2.5 border-t border-pm-border">
        <button type="button" onClick={() => answer('deny')} className={BUTTON}>{t.deny}</button>
        <button type="button" onClick={() => answer('once')} className={BUTTON}>{t.allowConnect}</button>
      </div>
    </div>
  )
}

export function McpApprovalDialog() {
  const t = useMcpStrings().approval
  const prompt = useApprovalPrompt()
  const id = prompt?.id
  const isConnect = prompt?.kind === 'connect'

  useAttentionOnNewPrompt(isConnect ? undefined : id)

  if (!prompt) return null
  if (isConnect) return <ConnectToast key={prompt.id} prompt={prompt} />

  const answer = (value: ApprovalAnswer) => answerPrompt(prompt.id, value)
  const isOrigin = prompt.kind === 'origin'
  const isRun = prompt.kind === 'run'
  const warning = isRun ? prompt.production && t.productionRun : isOrigin && prompt.maybeProduction && t.maybeProduction

  return (
    <AlertDialog key={prompt.id} open onOpenChange={open => { if (!open) answer('deny') }}>
      <AlertDialogContent
        onOpenAutoFocus={e => {
          e.preventDefault()
          document.getElementById('mcp-approval-deny')?.focus()
        }}
        className="z-[10002] flex flex-col w-[560px] max-w-[calc(100vw-32px)]! max-h-[80vh] gap-0 p-0 overflow-hidden rounded-lg border border-pm-border bg-pm-surface text-pm-text shadow-2xl font-sans"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-pm-border">
          <span className="w-[22px] h-[22px] shrink-0 rounded-md bg-amber-500/15 text-amber-300 flex items-center justify-center">
            <ShieldAlert size={13} />
          </span>
          <AlertDialogTitle className="min-w-0 flex-1 text-[13px] font-semibold text-pm-text">
            {isRun
              ? (prompt.production ? t.productionTitle : t.runTitle)
              : isOrigin
                ? t.originTitle
                : t.scriptsTitle(prompt.scripts?.length ?? 0)}
          </AlertDialogTitle>
        </div>

        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-4 py-3">
          <p className="text-[11px] text-pm-text-muted break-words">{t.who(prompt.client, prompt.tool)}</p>
          {isRun ? (
            <div className="flex flex-col gap-0.5 rounded-md border border-pm-border bg-pm-bg px-2.5 py-2 text-[12.5px] break-words">
              <span className="font-semibold">{prompt.request}</span>
              <span className="text-pm-text-muted">{t.runEnvironment(prompt.environment)}</span>
            </div>
          ) : isOrigin ? (
            <>
              <code className="rounded-md border border-pm-border bg-pm-bg px-2.5 py-2 text-[13px] font-semibold break-all">{prompt.origin}</code>
              <p className="text-[11.5px] text-pm-text-secondary break-words">{t.originRequest(prompt.request ?? '')}</p>
            </>
          ) : (
            prompt.scripts?.map((script, i) => (
              <details key={i} open={prompt.scripts!.length === 1} className="rounded-md border border-pm-border bg-pm-bg">
                <summary className="cursor-pointer px-2.5 py-1.5 text-[11.5px] break-words">
                  {script.request} <span className="text-pm-text-muted">· {script.phase === 'preRequest' ? 'Pre-request' : 'Post-response'}</span>
                </summary>
                <pre className="max-h-64 overflow-auto border-t border-pm-border px-2.5 py-2 text-[11px] whitespace-pre-wrap break-all">{script.code}</pre>
              </details>
            ))
          )}
          {warning && (
            <p className="rounded-md border border-rose-500/30 bg-rose-500/5 px-2.5 py-2 text-[12px] font-medium text-rose-200">{warning}</p>
          )}
          <AlertDialogDescription className="text-[12px] text-pm-text-secondary leading-relaxed text-left">
            {isRun ? t.runText : isOrigin ? t.originText : t.scriptsText}
          </AlertDialogDescription>
        </div>

        <div className="flex flex-wrap justify-end gap-2 px-4 py-3 border-t border-pm-border">
          <button id="mcp-approval-deny" type="button" onClick={() => answer('deny')} className={BUTTON}>{t.deny}</button>
          {isRun ? (
            <button type="button" onClick={() => answer('once')} className={BUTTON}>{t.allowRun}</button>
          ) : isOrigin ? (
            <>
              <button type="button" onClick={() => answer('once')} className={BUTTON}>{t.once}</button>
              <button type="button" onClick={() => answer('always')} className={BUTTON}>{t.always}</button>
            </>
          ) : (
            <button type="button" onClick={() => answer('always')} className={BUTTON}>{t.allowScripts}</button>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
