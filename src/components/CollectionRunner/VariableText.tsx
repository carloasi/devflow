'use client'

import { useState } from 'react'
import { VariableQuickPopover } from './VariableQuickPopover'
import { DYNAMIC_VARIABLES } from '@/lib/resolveVariables'

// ─────────────────────────────────────────────────────────────────────────
// Texto com as {{variáveis}} como chips clicáveis, para a URL da linha do
// Runner.
//
// Mostra o texto CRU, não o resolvido: a resolução é o que se quer conferir,
// e um valor já substituído não diz de qual variável veio nem dá onde
// corrigi-la. O valor resolvido aparece no chip (e inteiro no title), que é
// onde ele é útil.
//
// Mesmo código de cor do resto do app: azul quando a variável tem valor,
// vermelho quando não tem — ali "não definida" costuma ser a causa da falha.
//
// Clicar abre o MESMO popover de environment que a URL/body da request aberta
// usam (histórico, copiar nome/valor) — ver VariableQuickPopover.
// ─────────────────────────────────────────────────────────────────────────

interface Props {
  /** Texto cru, com {{nome}} ainda por resolver. */
  text: string
  /** Valor atual de uma variável no environment em uso. */
  valueOf: (key: string) => string | undefined
  /** Grava o novo valor. */
  onCommit: (key: string, value: string) => void
  /** Environment que o Runner de fato usa — repassado ao popover pra ele
   *  saber distinguir "editando o que a request usa" de "só espiando outro". */
  activeEnvId: string | null
  /** Troca o token clicado ("{{antiga}}") por outra variável ("{{nova}}") no
   *  texto cru — "switch to variable list" do popover. Ausente = sem URL
   *  editável pra escrever de volta (o popover então não mostra a opção). */
  onReplaceToken?: (oldToken: string, newKey: string, offset: number) => void
  /** Quebra em várias linhas (payload) ou mantém em linha (URL). */
  multiline?: boolean
  /** A variável vem da linha da tabela de dados (que vence o environment):
   *  o chip mostra o valor da linha e não abre a edição do environment —
   *  gravar lá não mudaria o próximo envio. */
  fromData?: (key: string) => boolean
  /** Valor ATUAL no environment, quando `valueOf` é o que o passo usou no
   *  envio. A edição parte dele (é ele que se grava), e a dica mostra os
   *  dois quando divergem. Ausente = `valueOf` já é o do environment. */
  envValueOf?: (key: string) => string | undefined
}

const TOKEN = /(\{\{\s*[\w.-]+\s*\}\})/g

/**
 * Troca o token que está em `offset` por `{{newKey}}` — o clicado, e não o
 * primeiro igual a ele (a mesma variável pode aparecer duas vezes na URL).
 * Se o texto mudou e o token não está mais ali, cai na primeira ocorrência.
 */
export function replaceTokenAt(text: string, token: string, offset: number, newKey: string): string {
  if (text.slice(offset, offset + token.length) === token) {
    return `${text.slice(0, offset)}{{${newKey}}}${text.slice(offset + token.length)}`
  }
  return text.replace(token, `{{${newKey}}}`)
}

export function VariableText({ text, valueOf, onCommit, activeEnvId, onReplaceToken, multiline = false, fromData, envValueOf }: Props) {
  const editValueOf = envValueOf ?? valueOf
  // Variável aberta para edição, de onde o clique veio (pra posicionar o
  // popover) e o texto literal do token ("{{nome}}", pra trocar por outra
  // variável mantendo espaços internos exatamente como estavam). Uma por
  // vez: duas caixas abertas na mesma linha competiriam pelo espaço, que já
  // é estreito.
  // offset: onde o token clicado começa no texto — a mesma {{variável}} pode
  // aparecer duas vezes, e a troca tem que ser na que foi clicada.
  const [editing, setEditing] = useState<{ key: string; token: string; offset: number; anchorRect: DOMRect } | null>(null)
  const [justSaved, setJustSaved] = useState<string | null>(null)

  const parts = text.split(TOKEN)
  // Início de cada parte no texto (as partes, juntas, são o texto inteiro).
  const offsets = parts.map((_, i) => parts.slice(0, i).reduce((sum, part) => sum + part.length, 0))

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={`font-mono text-[10.5px] text-pm-text-secondary ${
          multiline ? 'whitespace-pre-wrap break-words max-h-56 overflow-y-auto' : 'break-all'
        }`}
      >
        {parts.map((part, i) => {
          const name = part.match(/^\{\{\s*([\w.-]+)\s*\}\}$/)?.[1]
          if (!name) return <span key={i}>{part}</span>

          const value = valueOf(name)
          // {{$guid}} e as outras dinâmicas resolvem no envio mesmo sem
          // entrada no environment (ver resolveVariables.ts). Sem este check
          // o chip aparecia vermelho como "not defined" e, pior, o clique
          // abria o popover deixando CRIAR uma variável de environment
          // chamada literalmente "$guid" — que passaria a valer no lugar da
          // dinâmica em qualquer request futura que use {{$guid}}, não só
          // nesta linha (mesma trava que o JsonBlock.tsx já tem).
          const isDynamic = DYNAMIC_VARIABLES.has(name)
          const hasValue = isDynamic || !!value?.trim()
          const dataValue = !!fromData?.(name)
          const envNow = envValueOf?.(name)
          const envNote = envValueOf && !dataValue && envNow !== value
            ? ` · environment now: ${envNow === undefined ? '(not set)' : envNow}`
            : ''
          return (
            <span
              key={i}
              onClick={e => {
                e.stopPropagation()
                if (dataValue || isDynamic) return
                setEditing({ key: name, token: part, offset: offsets[i], anchorRect: e.currentTarget.getBoundingClientRect() })
              }}
              title={
                dataValue
                  ? `${name} = ${value} — from the data file row (change it in the file)`
                  : isDynamic
                    ? `${name} — dynamic variable, a new value on each send`
                    : (hasValue
                        ? `${name} = ${value}`
                        : envValueOf
                          ? `${name} was not defined when this request was sent`
                          : `${name} is not defined in this environment`) + envNote
              }
              className={`${dataValue || isDynamic ? 'cursor-default' : 'cursor-pointer'} whitespace-pre rounded-[3px] px-[1px] font-semibold outline-[1px] transition-colors ${
                dataValue
                  ? 'bg-[rgba(167,139,250,0.14)] text-[#a78bfa] outline-[rgba(167,139,250,0.35)]'
                  : isDynamic
                    ? 'bg-[rgba(198,120,221,0.14)] text-[#c678dd] outline-[rgba(198,120,221,0.35)]'
                    : justSaved === name
                    ? 'bg-[rgba(79,240,157,0.14)] text-[#4ff09d] outline-[rgba(79,240,157,0.4)]'
                    : hasValue
                      ? 'bg-[rgba(60,137,224,0.12)] text-[#3c89e0] outline-[rgba(60,137,224,0.35)] hover:bg-[rgba(60,137,224,0.18)]'
                      : 'bg-[rgba(224,108,117,0.12)] text-[#e06c75] outline-[rgba(224,108,117,0.35)] hover:bg-[rgba(224,108,117,0.18)]'
              }`}
            >
              {part}
            </span>
          )
        })}
      </div>

      {editing && (
        <VariableQuickPopover
          varKey={editing.key}
          initial={editValueOf(editing.key) ?? ''}
          activeEnvId={activeEnvId}
          anchorRect={editing.anchorRect}
          onClose={() => setEditing(null)}
          onCommit={next => {
            const key = editing.key
            onCommit(key, next)
            setJustSaved(key)
            setTimeout(() => setJustSaved(prev => (prev === key ? null : prev)), 1200)
          }}
          onReplaceWith={
            onReplaceToken &&
            (newKey => {
              onReplaceToken(editing.token, newKey, editing.offset)
              setEditing(null)
            })
          }
        />
      )}
    </div>
  )
}
