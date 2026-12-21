'use client'

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  Clipboard,
  ClipboardPaste,
  Copy,
  CornerLeftUp,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  Layers,
  Link,
  ListOrdered,
  Move,
  Pencil,
  Scissors,
  Trash2,
  X,
} from 'lucide-react'
import { CollectionItem } from '@/app/types/CollectionItem'
import { isMacPlatform } from '@/lib/platform'
import { shortcutLabel } from './treeShortcuts'
import {
  CONFIRM_CANCEL_BTN,
  CONFIRM_DELETE_BTN,
  deleteCopy,
  MENU_DANGER,
  MENU_ENTER,
  MENU_ICON,
  MENU_ITEM,
  MENU_SEPARATOR,
  MENU_SURFACE,
  MenuCount,
  MenuDeleteConfirm,
  MenuKbd,
} from './menuStyles'

interface Props {
  x: number
  y: number
  // Item que recebeu o clique direito — null quando o clique foi no espaço
  // vazio da árvore (contexto de "raiz").
  targetItem: CollectionItem | null
  selectionCount: number
  canPaste: boolean
  onCopy: () => void
  // Copia o caminho do item na árvore ("Collection / Pasta / Request").
  onCopyLink?: () => void
  // Recortar: o próximo colar MOVE os itens em vez de copiar.
  onCut?: () => void
  // Edita o nome no lugar. Mesmo caminho do F2 — que ninguém descobre sozinho.
  onRename?: () => void
  // Ausente = árvore sem reordenação pelo menu.
  move?: {
    canUp: boolean
    canDown: boolean
    canOut: boolean
    onUp: () => void
    onDown: () => void
    // Pula direto pra ponta — a mesma condição de canUp/canDown habilita
    // (ver moveToFirst/moveToLast em tree.utils.ts): só o destino muda.
    onToFirst: () => void
    onToLast: () => void
    onOut: () => void
  }
  onPaste: () => void
  // Cola como irmão do item clicado, antes ou depois dele — em vez de sempre
  // no fim da lista do pai (que é o que onPaste faz). Ausente = clique no
  // espaço vazio da árvore, onde não há "ao lado de quem" colar.
  onPasteBeside?: (position: 'before' | 'after') => void
  // Renumera os filhos diretos da pasta: "01 - ", "02 - ". Só aparece em
  // pasta com mais de um filho — numerar um item só não ordena nada.
  onNumberChildren?: () => void
  numberableCount?: number
  // Apaga a seleção inteira — ou o item clicado, quando não há seleção.
  // Apaga de verdade: a confirmação é aqui dentro, em dois passos.
  onDelete?: () => void
  // Pasta na mira leva o conteúdo junto — muda o texto da confirmação.
  deleteHasFolder?: boolean
  // Abre todas as requests da pasta em abas. `openAllCount` é quantas são —
  // o número precisa estar no rótulo antes do clique, não depois.
  onOpenAll?: () => void
  openAllCount?: number
  onClose: () => void
}

// Acima disto, abrir tudo pede confirmacao. Vinte e um pouco mais do que
// cabe na barra de abas sem rolar — dai pra cima o gesto deixa de ser
// "abrir a pasta" e vira "encher a barra".
const OPEN_ALL_CONFIRM_AT = 20

type Sub = 'paste' | 'move'

// Intenção do mouse: abrir o submenu logo ao parar em cima, mas dar um
// respiro antes de fechar — quem vai na diagonal até o submenu passa por
// cima de outras linhas no caminho.
const HOVER_OPEN_MS = 90
const HOVER_CLOSE_MS = 220

const ICON = 14

// ── Linha do menu ──
// Fora do componente de propósito: definida dentro, seria um componente
// NOVO a cada render — o React remontaria o botão e o foco do teclado sumia.
interface RowProps {
  icon?: ReactNode
  label: ReactNode
  trailing?: ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  className?: string
  onHover?: () => void
  sub?: Sub
  open?: boolean
  buttonRef?: Ref<HTMLButtonElement>
  autoFocusMark?: string
}

function Row({ icon, label, trailing, onClick, disabled, title, className, onHover, sub, open, buttonRef, autoFocusMark }: RowProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="menuitem"
      data-menu-item=""
      data-sub={sub}
      data-open={open ? 'true' : undefined}
      data-autofocus={autoFocusMark}
      aria-haspopup={sub ? 'menu' : undefined}
      aria-expanded={sub ? !!open : undefined}
      disabled={disabled}
      title={title}
      onClick={onClick}
      onMouseEnter={onHover}
      // O destaque é o foco: o mouse leva o foco junto, então teclado e
      // mouse nunca acendem duas linhas ao mesmo tempo.
      onMouseMove={e => {
        if (!disabled && document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true })
      }}
      onMouseLeave={e => {
        if (document.activeElement === e.currentTarget && !open) {
          e.currentTarget.closest<HTMLElement>('[data-menu-root]')?.focus({ preventScroll: true })
        }
      }}
      className={`${MENU_ITEM} ${className ?? ''}`}
    >
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {trailing}
    </button>
  )
}

function Separator() {
  return <div role="separator" className={MENU_SEPARATOR} />
}

// Menu de contexto customizado (posicionado livremente no cursor) — o "…"
// de cada linha (TreeActionMenu) é um dropdown preso ao botão e não serve
// pra esta interação, que precisa reagir à posição real do clique direito.
export function TreeContextMenu({
  x,
  y,
  targetItem,
  selectionCount,
  canPaste,
  onCopy,
  onCopyLink,
  onCut,
  onRename,
  onPaste,
  onPasteBeside,
  onNumberChildren,
  numberableCount,
  onDelete,
  deleteHasFolder,
  onOpenAll,
  openAllCount = 0,
  move,
  onClose,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  const pasteTriggerRef = useRef<HTMLButtonElement>(null)
  const moveTriggerRef = useRef<HTMLButtonElement>(null)
  const hoverTimer = useRef<number | null>(null)
  const focusSubOnOpen = useRef(false)

  // Confirmação em dois passos dentro do próprio menu, como no menu "…". Um
  // diálogo no centro da janela pra apagar uma linha da árvore tira o olho de
  // onde o clique aconteceu.
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  // Abrir muitas abas de uma vez e descobrir depois e caro de desfazer: a
  // partir deste ponto o item pede confirmacao em linha, como o delete.
  const [confirmingOpenAll, setConfirmingOpenAll] = useState(false)
  // Paste e Move abrem ao lado (flyout), como em qualquer menu de sistema —
  // antes trocavam o conteúdo do menu inteiro e escondiam o resto.
  const [sub, setSub] = useState<Sub | null>(null)
  const [anchorTop, setAnchorTop] = useState(0)
  const [subPos, setSubPos] = useState<{ top: number; side: 'right' | 'left' }>({ top: 0, side: 'right' })
  const [pos, setPos] = useState(() => ({ left: x, top: y }))

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  // Foco: o menu recebe o teclado ao abrir (↑↓ → ← Enter Esc) e devolve o
  // foco a quem tinha ao fechar — a não ser que a ação já tenha levado o
  // foco a outro lugar (ex. o campo de renomear), que aí fica onde está.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    rootRef.current?.focus({ preventScroll: true })
    const root = rootRef.current
    return () => {
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
      const active = document.activeElement
      const focusWasHere = !active || active === document.body || (root?.contains(active) ?? false)
      if (focusWasHere && previous && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  // Posição medida de verdade, não um número de altura chutado à mão: a
  // altura muda dentro do MESMO menu aberto (as confirmações acrescentam
  // linha), e qualquer constante ficaria pra trás. Mede depois de cada
  // render (useLayoutEffect roda antes da tinta, então nunca pisca); o
  // bail-out no setState é o que impede o loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))
    setPos(prev => (prev.left === left && prev.top === top ? prev : { left, top }))

    // Submenu: à direita se couber, senão à esquerda; alinhado à linha que
    // o abriu, mas sem passar do rodapé da janela.
    const panel = subRef.current
    if (panel) {
      const r = panel.getBoundingClientRect()
      const side: 'right' | 'left' = left + rect.width + 4 + r.width + 8 > window.innerWidth ? 'left' : 'right'
      const maxTop = window.innerHeight - 8 - top - r.height
      const subTop = Math.max(8 - top, Math.min(anchorTop, maxTop))
      setSubPos(prev => (prev.top === subTop && prev.side === side ? prev : { top: subTop, side }))
    }
  })

  // Confirmações: o foco vai pro "Cancel", que nasce debaixo do cursor no
  // lugar da linha clicada — Enter duas vezes sem querer não apaga nada.
  const wasConfirmingDelete = useRef(false)
  useEffect(() => {
    if (confirmingDelete || confirmingOpenAll) {
      rootRef.current?.querySelector<HTMLButtonElement>('[data-autofocus="cancel"]')?.focus({ preventScroll: true })
    } else if (wasConfirmingDelete.current) {
      // Desistiu: o foco volta pra linha do Delete, onde estava.
      rootRef.current?.querySelector<HTMLButtonElement>('[data-autofocus="delete"]')?.focus({ preventScroll: true })
    }
    wasConfirmingDelete.current = confirmingDelete
  }, [confirmingDelete, confirmingOpenAll])

  useEffect(() => {
    if (sub && focusSubOnOpen.current) {
      focusSubOnOpen.current = false
      focusIn(subRef.current, 'first')
    }
  }, [sub])

  const clearHover = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = null
  }

  const triggerOf = (kind: Sub) => (kind === 'paste' ? pasteTriggerRef : moveTriggerRef).current

  const openSub = (kind: Sub, focus = false) => {
    clearHover()
    const trigger = triggerOf(kind)
    if (!trigger || trigger.disabled) return
    // offsetTop é relativo ao painel principal; -4 = borda + respiro do
    // submenu, pra primeira linha dele ficar na altura da linha que abriu.
    setAnchorTop(trigger.offsetTop - 4)
    focusSubOnOpen.current = focus
    setSub(kind)
  }

  const closeSub = (focusTrigger: boolean) => {
    clearHover()
    if (focusTrigger && sub) triggerOf(sub)?.focus({ preventScroll: true })
    setSub(null)
  }

  // Passar o mouse numa linha comum fecha o submenu (com respiro); numa
  // linha de submenu, abre o dela.
  const hoverMain = (kind: Sub | null) => {
    clearHover()
    if (kind === sub) return
    hoverTimer.current = window.setTimeout(
      () => (kind ? openSub(kind) : setSub(null)),
      kind ? HOVER_OPEN_MS : HOVER_CLOSE_MS
    )
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Nada daqui vaza pra árvore nem pros atalhos globais.
    e.stopPropagation()
    const active = document.activeElement as HTMLElement | null
    const inSub = !!sub && !!subRef.current?.contains(active)
    const panel = inSub ? subRef.current : mainRef.current
    switch (e.key) {
      case 'ArrowDown':
        focusIn(panel, 1)
        break
      case 'ArrowUp':
        focusIn(panel, -1)
        break
      case 'Home':
        focusIn(panel, 'first')
        break
      case 'End':
        focusIn(panel, 'last')
        break
      case 'Tab':
        focusIn(panel, e.shiftKey ? -1 : 1)
        break
      case 'ArrowRight': {
        if (confirmingDelete) {
          focusIn(mainRef.current, 1)
          break
        }
        const kind = active?.dataset.sub as Sub | undefined
        if (!inSub && kind) openSub(kind, true)
        break
      }
      case 'ArrowLeft':
        if (confirmingDelete) focusIn(mainRef.current, -1)
        else if (inSub) closeSub(true)
        break
      case 'Escape':
        if (confirmingDelete) setConfirmingDelete(false)
        // Só fecha o submenu sozinho se o foco já estava DENTRO dele (entrou
        // com →). Clicar/passar o mouse em "Paste"/"Move" abre o flyout mas
        // deixa o foco no próprio botão do menu principal — aí o Esc é pra
        // fechar o menu todo, não só o flyout que a pessoa nem "entrou".
        else if (inSub) closeSub(true)
        else onClose()
        break
      default:
        return
    }
    e.preventDefault()
  }

  // "Paste" ambíguo (request) saiu: virou Paste above/below, que diz onde
  // cai sem precisar adivinhar. "Paste here" continua só pra pasta — ali o
  // destino É a pasta, não um irmão dela.
  const showPasteInto = !targetItem || targetItem.type === 'folder'
  const showPaste = showPasteInto || (!!targetItem && !!onPasteBeside)
  const pasteIntoLabel = !targetItem ? 'Paste at root' : 'Paste into folder'

  const many = selectionCount > 1
  const copyKeys = isMacPlatform ? '⌘C' : 'Ctrl+C'
  const cutKeys = isMacPlatform ? '⌘X' : 'Ctrl+X'
  const pasteKeys = isMacPlatform ? '⌘V' : 'Ctrl+V'

  const run = (action: () => void) => () => {
    action()
    onClose()
  }

  // Grupos, na ordem. Separador só entre grupos que existem.
  const groups: ReactNode[] = []

  // Abrir a pasta inteira em abas: a ação de LEITURA da pasta — percorrer
  // o fluxo do começo ao fim é o que se faz com uma.
  if (onOpenAll && openAllCount > 0) {
    groups.push(
      confirmingOpenAll ? (
        <div key="open">
          <Row
            autoFocusMark="cancel"
            icon={<X size={ICON} className={MENU_ICON} />}
            label="Cancel"
            onClick={() => setConfirmingOpenAll(false)}
            onHover={() => hoverMain(null)}
          />
          <Row
            icon={<FolderOpen size={ICON} className="shrink-0 text-[#f26b3a]" />}
            label={`Open ${openAllCount} tabs`}
            className="font-semibold text-pm-text"
            onClick={run(onOpenAll)}
            onHover={() => hoverMain(null)}
          />
        </div>
      ) : (
        <Row
          key="open"
          icon={<FolderOpen size={ICON} className={MENU_ICON} />}
          label="Open all requests"
          trailing={<MenuCount value={openAllCount} />}
          onClick={() => {
            if (openAllCount > OPEN_ALL_CONFIRM_AT) setConfirmingOpenAll(true)
            else run(onOpenAll)()
          }}
          onHover={() => hoverMain(null)}
        />
      )
    )
  }

  // Área de transferência.
  const clipboard: ReactNode[] = []
  if (targetItem && onCut) {
    clipboard.push(
      <Row
        key="cut"
        icon={<Scissors size={ICON} className={MENU_ICON} />}
        label={`Cut${many ? ` ${selectionCount} items` : ''}`}
        trailing={<MenuKbd label={cutKeys} />}
        onClick={run(onCut)}
        onHover={() => hoverMain(null)}
      />
    )
  }
  if (targetItem) {
    clipboard.push(
      <Row
        key="copy"
        icon={<Copy size={ICON} className={MENU_ICON} />}
        label={`Copy${many ? ` ${selectionCount} items` : ''}`}
        trailing={<MenuKbd label={copyKeys} />}
        onClick={run(onCopy)}
        onHover={() => hoverMain(null)}
      />
    )
  }
  // Só com um alvo: o caminho é de UM item.
  if (targetItem && onCopyLink && !many) {
    clipboard.push(
      <Row
        key="copy-link"
        icon={<Link size={ICON} className={MENU_ICON} />}
        label="Copy link"
        title={`Copies where it lives in the tree: "… / ${targetItem.name}"`}
        onClick={run(onCopyLink)}
        onHover={() => hoverMain(null)}
      />
    )
  }
  if (showPaste) {
    clipboard.push(
      <Row
        key="paste"
        buttonRef={pasteTriggerRef}
        sub="paste"
        open={sub === 'paste'}
        disabled={!canPaste}
        title={canPaste ? undefined : 'Copy or cut something first'}
        icon={<Clipboard size={ICON} className={MENU_ICON} />}
        label="Paste"
        trailing={<ChevronRight size={ICON} className={`ml-auto ${MENU_ICON}`} />}
        onClick={() => (sub === 'paste' ? closeSub(false) : openSub('paste'))}
        onHover={() => hoverMain('paste')}
      />
    )
  }
  if (clipboard.length) groups.push(<div key="clipboard">{clipboard}</div>)

  // Organizar o item.
  const organize: ReactNode[] = []
  if (targetItem && onRename && !many) {
    organize.push(
      <Row
        key="rename"
        icon={<Pencil size={ICON} className={MENU_ICON} />}
        label="Rename"
        trailing={<MenuKbd label={shortcutLabel('rename', isMacPlatform)} />}
        onClick={run(onRename)}
        onHover={() => hoverMain(null)}
      />
    )
  }
  // Mover sem arrastar. Numa árvore de centenas de itens, com rolagem,
  // arrastar um passo uma posição acima é desproporcional.
  //
  // Só com um alvo, como o Rename: com vários selecionados ele movia só o
  // item clicado, ao lado de "Cut/Delete N items" — e separava a seleção.
  if (targetItem && move && !many) {
    organize.push(
      <Row
        key="move"
        buttonRef={moveTriggerRef}
        sub="move"
        open={sub === 'move'}
        icon={<Move size={ICON} className={MENU_ICON} />}
        label="Move"
        trailing={<ChevronRight size={ICON} className={`ml-auto ${MENU_ICON}`} />}
        onClick={() => (sub === 'move' ? closeSub(false) : openSub('move'))}
        onHover={() => hoverMain('move')}
      />
    )
  }
  // Numerar à mão uma pasta de vinte fluxos é tedioso e desalinha ao
  // inserir um no meio.
  if (onNumberChildren && (numberableCount ?? 0) > 1) {
    organize.push(
      <Row
        key="number"
        icon={<ListOrdered size={ICON} className={MENU_ICON} />}
        label="Number items"
        title={`Rename the ${numberableCount} items in this folder to "01 - ", "02 - "…`}
        trailing={<MenuCount value={numberableCount ?? 0} />}
        onClick={run(onNumberChildren)}
        onHover={() => hoverMain(null)}
      />
    )
  }
  if (organize.length) groups.push(<div key="organize">{organize}</div>)

  // Por último e em vermelho: é o único item daqui que destrói. Clicar
  // troca o menu pelo cartão de confirmação (abaixo).
  if (targetItem && onDelete) {
    groups.push(
      <Row
        key="delete"
        autoFocusMark="delete"
        icon={<Trash2 size={ICON} className="shrink-0" />}
        label={`Delete${many ? ` ${selectionCount} items` : ''}`}
        trailing={<MenuKbd label={shortcutLabel('delete', isMacPlatform)} tone="danger" />}
        className={MENU_DANGER}
        onClick={() => {
          clearHover()
          setSub(null)
          setConfirmingDelete(true)
        }}
        onHover={() => hoverMain(null)}
      />
    )
  }
  const confirmText = deleteCopy(targetItem, many ? selectionCount : 1, !!deleteHasFolder)

  return (
    <div
      ref={rootRef}
      data-menu-root=""
      role="menu"
      aria-label={targetItem ? `Actions for ${targetItem.name}` : 'Tree actions'}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onContextMenu={e => e.preventDefault()}
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 9999 }}
      className="outline-none"
    >
      <div ref={mainRef} className={`relative min-w-[232px] max-w-[300px] ${MENU_SURFACE} ${MENU_ENTER}`}>
        {confirmingDelete && onDelete ? (
          <MenuDeleteConfirm
            title={confirmText.title}
            description={confirmText.description}
            cancel={
              <button
                type="button"
                data-menu-item=""
                data-autofocus="cancel"
                onClick={() => setConfirmingDelete(false)}
                className={CONFIRM_CANCEL_BTN}
              >
                Cancel
              </button>
            }
            confirm={
              <button type="button" data-menu-item="" onClick={run(onDelete)} className={CONFIRM_DELETE_BTN}>
                <Trash2 size={13} />
                Delete
              </button>
            }
          />
        ) : (
        <>
        {/* Quem está na mira: com seleção múltipla, quantos — o menu age
            em todos, e isso não aparecia em lugar nenhum antes do clique. */}
        {targetItem && (
          <>
            <div className="flex h-7 min-w-0 items-center gap-2 px-2 text-[11px] font-medium text-pm-text-muted select-none">
              {many ? (
                <Layers size={12} className="shrink-0" />
              ) : targetItem.type === 'folder' ? (
                <Folder size={12} className="shrink-0" />
              ) : (
                <FileText size={12} className="shrink-0" />
              )}
              <span className="min-w-0 truncate">{many ? `${selectionCount} items selected` : targetItem.name}</span>
            </div>
            <Separator />
          </>
        )}

        {groups.map((group, i) => (
          <div key={i}>
            {i > 0 && <Separator />}
            {group}
          </div>
        ))}
        </>
        )}
      </div>

      {sub && (
        <div
          ref={subRef}
          role="menu"
          aria-label={sub === 'paste' ? 'Paste' : 'Move'}
          onMouseEnter={clearHover}
          style={{
            position: 'absolute',
            top: subPos.top,
            ...(subPos.side === 'right' ? { left: 'calc(100% + 4px)' } : { right: 'calc(100% + 4px)' }),
          }}
          className={`min-w-[208px] ${MENU_SURFACE} ${MENU_ENTER} ${subPos.side === 'right' ? 'slide-in-from-left-1' : 'slide-in-from-right-1'}`}
        >
          {sub === 'paste' && (
            <>
              {/* Na ordem espacial de onde cada um cola: acima, dentro, abaixo. */}
              {targetItem && onPasteBeside && (
                <Row
                  icon={<ArrowUpToLine size={ICON} className={MENU_ICON} />}
                  label="Paste above"
                  onClick={run(() => onPasteBeside('before'))}
                />
              )}
              {showPasteInto && (
                <Row
                  icon={targetItem ? <FolderInput size={ICON} className={MENU_ICON} /> : <ClipboardPaste size={ICON} className={MENU_ICON} />}
                  label={pasteIntoLabel}
                  trailing={<MenuKbd label={pasteKeys} />}
                  onClick={run(onPaste)}
                />
              )}
              {targetItem && onPasteBeside && (
                <Row
                  icon={<ArrowDownToLine size={ICON} className={MENU_ICON} />}
                  label="Paste below"
                  onClick={run(() => onPasteBeside('after'))}
                />
              )}
            </>
          )}

          {sub === 'move' && move && (
            <>
              <Row
                icon={<ArrowUp size={ICON} className={MENU_ICON} />}
                label="Move up"
                trailing={<MenuKbd label={isMacPlatform ? '⌥↑' : 'Alt+↑'} />}
                disabled={!move.canUp}
                onClick={run(move.onUp)}
              />
              <Row
                icon={<ArrowDown size={ICON} className={MENU_ICON} />}
                label="Move down"
                trailing={<MenuKbd label={isMacPlatform ? '⌥↓' : 'Alt+↓'} />}
                disabled={!move.canDown}
                onClick={run(move.onDown)}
              />
              <Separator />
              {/* Pulo direto pra ponta — "Move up" dez vezes numa pasta de
                  vinte fluxos não é uma opção séria. */}
              <Row
                icon={<ChevronsUp size={ICON} className={MENU_ICON} />}
                label="Move to top"
                disabled={!move.canUp}
                onClick={run(move.onToFirst)}
              />
              <Row
                icon={<ChevronsDown size={ICON} className={MENU_ICON} />}
                label="Move to bottom"
                disabled={!move.canDown}
                onClick={run(move.onToLast)}
              />
              <Separator />
              <Row
                icon={<CornerLeftUp size={ICON} className={MENU_ICON} />}
                label="Move out of folder"
                title={move.canOut ? undefined : 'Already at the top level'}
                disabled={!move.canOut}
                onClick={run(move.onOut)}
              />
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Leva o foco para a próxima/anterior/primeira/última linha habilitada do painel. */
function focusIn(panel: HTMLElement | null, where: 1 | -1 | 'first' | 'last') {
  if (!panel) return
  // Só as linhas DESTE painel — o submenu é irmão do painel principal, não filho.
  const rows = Array.from(panel.querySelectorAll<HTMLButtonElement>('button[data-menu-item]:not(:disabled)'))
  if (!rows.length) return
  const current = rows.indexOf(document.activeElement as HTMLButtonElement)
  let next: number
  if (where === 'first') next = 0
  else if (where === 'last') next = rows.length - 1
  else if (current < 0) next = where === 1 ? 0 : rows.length - 1
  else next = (current + where + rows.length) % rows.length
  rows[next].focus({ preventScroll: true })
}
