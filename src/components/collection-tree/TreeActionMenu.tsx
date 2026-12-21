'use client'

import {
  ArrowUpToLine,
  Check,
  ChevronRight,
  Download,
  Edit2,
  FilePlus2,
  FileText,
  Folder,
  Gauge,
  Link,
  MoreHorizontal,
  Palette as PaletteIcon,
  Play,
  Plus,
  Search,
  Settings2,
  Star,
  StickyNote,
  Tag,
  Terminal,
  Trash2,
  Radio, FileCode2, ArrowDownUp, ListChecks } from 'lucide-react'
import { useSyncDiffStrings } from '@/lib/i18n/syncDiffStrings'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { CollectionItem } from '@/app/types/CollectionItem'
import { useEffect, useRef, useState } from 'react'
import type { Marker } from '@/lib/markers'
import { MAX_MARKER_NAME, pickColor } from '@/lib/markers'
import { isMacPlatform } from '@/lib/platform'
import { MarkerGlyph } from './MarkerGlyph'
import { MarkerPalette } from './MarkerPalette'
import { shortcutLabel, type TreeShortcut } from './treeShortcuts'
import {
  CONFIRM_CANCEL_BTN,
  CONFIRM_DELETE_BTN,
  deleteCopy,
  MENU_DANGER,
  MENU_HOVER,
  MENU_ICON,
  MENU_ITEM,
  MENU_SEPARATOR,
  MENU_SURFACE,
  MenuKbd,
  MenuDeleteConfirm,
  MenuLabel,
  MenuViewHeader,
} from './menuStyles'

export type ActionMenuView = 'main' | 'markers' | 'description'

interface Props {
  item: CollectionItem
  onRename: () => void
  onDelete: () => void
  onDuplicate: () => void
  onAddRequest: () => void
  onAddGrpcRequest?: () => void
  onAddFolder: () => void
  onImportCurl?: () => void
  onExport?: () => void
  // Pasta → um .html que mostra e executa os passos no navegador.
  onExportHtml?: () => void
  onRun?: () => void
  onLoadTest?: () => void
  // Pasta → confere se as variáveis das requests existem no environment.
  onCheckVariables?: () => void
  // Envia SÓ esta subpasta ou request pro GitHub (a collection inteira é
  // pela Central de Sincronização).
  onPushCollection?: () => void
  // Abre a Central de Sincronização filtrada na collection deste item.
  onOpenSync?: () => void
  onAddExample?: () => void
  onToggleStar?: () => void
  onCopyUrl?: () => void
  onCopyCurl?: () => void
  onCopyCurlRedacted?: () => void
  // Collection (raiz) -> "Export Collection"; subpasta/request -> "Export".
  isRoot?: boolean
  // Marcadores aplicáveis a ESTE item (ver lib/markers.ts). Diferente do
  // menu de clique direito — que pode mirar uma seleção inteira — aqui o
  // alvo é sempre só o `item` da linha, então o estado nunca é 'partial'.
  markers?: {
    catalog: Marker[]
    state: Record<string, 'on' | 'partial'>
    onToggle: (markerId: string) => void
    onCreate: (name: string, color?: string) => void
    onRecolor?: (markerId: string, color: string) => void
    onManage?: () => void
  }
  // Grava a descrição do item (ver CollectionItem.description).
  onSaveDescription?: (text: string) => void
  // "Docs" abre a aba Docs da request ou o diálogo de Docs da pasta (um
  // editor só pra documentação), em vez da caixinha de texto do menu, e
  // aparece sempre — não só com o item marcado.
  onOpenDocs?: () => void
  // Controlado de fora pra que só um menu da árvore fique aberto por vez —
  // este "..." e o de clique direito (TreeContextMenu) são componentes
  // separados, sem nenhum estado em comum, então abrir um não fechava o
  // outro sozinho. Ausente = descontrolado (abre/fecha por si, como antes).
  open?: boolean
  onOpenChange?: (open: boolean) => void
  // Vista em que o menu abre quando quem abre é o teclado (atalhos M e
  // Shift+M da árvore, ver treeShortcuts) — direto em Markers/descrição.
  requestedView?: ActionMenuView
}

// A tecla do atalho, à direita da ação (a mesma tabela que a árvore usa).
function Kbd({ shortcut, auto = true, tone }: { shortcut: TreeShortcut; auto?: boolean; tone?: 'muted' | 'danger' }) {
  return <MenuKbd label={shortcutLabel(shortcut, isMacPlatform)} auto={auto} tone={tone} />
}

const iconClass = MENU_ICON
const separatorClass = MENU_SEPARATOR
// Campo de texto dentro do menu (busca de marcador, descrição).
const fieldClass =
  'w-full rounded-md border border-pm-border bg-pm-bg px-2 text-[12px] text-pm-text outline-none transition-colors placeholder:text-pm-text-muted/70 focus:border-[#f26b3a]/70 focus:ring-2 focus:ring-[#f26b3a]/15'

export function TreeActionMenu({
  item,
  onRename,
  onDelete,
  onDuplicate,
  onAddFolder,
  onAddRequest,
  onAddGrpcRequest,
  onImportCurl,
  onExport,
  onExportHtml,
  onRun,
  onLoadTest,
  onCheckVariables,
  onPushCollection,
  onOpenSync,
  onAddExample,
  onToggleStar,
  onCopyUrl,
  onCopyCurl,
  onCopyCurlRedacted,
  isRoot,
  markers,
  onSaveDescription,
  onOpenDocs,
  open,
  onOpenChange,
  requestedView,
}: Props) {
  const syncText = useSyncDiffStrings()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const cancelDeleteRef = useRef<HTMLDivElement>(null)
  const deleteRowRef = useRef<HTMLDivElement>(null)
  const wasConfirmingDelete = useRef(false)
  // Cancelar nasce com o foco; desistindo, o foco volta pra linha do Delete.
  useEffect(() => {
    if (confirmingDelete) cancelDeleteRef.current?.focus()
    else if (wasConfirmingDelete.current) deleteRowRef.current?.focus()
    wasConfirmingDelete.current = confirmingDelete
  }, [confirmingDelete])
  // Mesmo truque do menu de clique direito: troca de conteúdo no lugar em
  // vez de submenu (um submenu do Radix dentro de outro populariza um
  // segundo nível de posicionamento que não ganha nada aqui).
  const [view, setView] = useState<ActionMenuView>('main')
  const [draftDescription, setDraftDescription] = useState(item.description ?? '')
  // Um campo só na vista de Markers: filtra a lista enquanto se digita e,
  // se nada tem esse nome, Enter cria (e aplica) o marcador.
  const [markerQuery, setMarkerQuery] = useState('')
  const [newColor, setNewColor] = useState<string | null>(null)
  const [recoloring, setRecoloring] = useState<string | null>(null)
  // Cor que o marcador novo teria se ninguém escolhesse — a mesma que o
  // createMarker usaria, pra que a paleta já nasça mostrando a verdade.
  const suggestedColor = pickColor(markers?.catalog ?? [])

  const appliedMarkers = markers ? markers.catalog.filter(m => markers.state[m.id] === 'on') : []
  const hasDescription = !!item.description?.trim()
  // A descrição acompanha a marcação: só aparece com o item marcado (ou se
  // ele já tiver uma descrição — senão ela ficaria sem como editar/apagar).
  const showDescription = !!onSaveDescription && (appliedMarkers.length > 0 || hasDescription)

  const query = markerQuery.trim()
  const filteredMarkers = markers
    ? markers.catalog.filter(m => !query || m.name.toLowerCase().includes(query.toLowerCase()))
    : []
  const exactMarker = markers?.catalog.find(m => m.name.toLowerCase() === query.toLowerCase())

  const resetViews = () => {
    setConfirmingDelete(false)
    setView('main')
    setMarkerQuery('')
    setNewColor(null)
    setRecoloring(null)
  }

  // Aberto pelo teclado (atalho da árvore): o Radix não chama onOpenChange
  // quando quem abre é o `open` controlado, então a vista pedida e o
  // rascunho da descrição entram aqui.
  useEffect(() => {
    if (!open) return
    setDraftDescription(item.description ?? '')
    if (requestedView && requestedView !== 'main') {
      // Atalho de descrição numa request: vai pra aba Docs.
      if (requestedView === 'description' && onOpenDocs) {
        onOpenDocs()
        onOpenChange?.(false)
        return
      }
      if (requestedView === 'description' && !showDescription) return
      setView(requestedView)
    }
    // Só na abertura; o item e a vista vêm junto com ela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, requestedView])

  const itemClass = MENU_ITEM

  // Grava e fecha. Fechar pelo `open` controlado não passa pelo onOpenChange
  // do Radix (onde mora o resetViews): sem o reset aqui, reabrir o "..."
  // caía de novo no editor de descrição, não na lista.
  const saveDescriptionAndClose = () => {
    onSaveDescription?.(draftDescription)
    resetViews()
    onOpenChange?.(false)
  }

  const submitMarkerQuery = () => {
    if (!markers || !query) return
    if (exactMarker) markers.onToggle(exactMarker.id)
    else markers.onCreate(query, newColor ?? undefined)
    setMarkerQuery('')
    setNewColor(null)
  }

  // Ao fechar, o foco vai pra ÁRVORE, não pro botão "…" (o padrão do Radix):
  // no botão, ↓, Enter e Espaço reabriam o menu — e a árvore, que ouve a
  // mesma tecla, ainda mudava de linha junto.
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closedByOutsideRef = useRef(false)
  // Guardada ao montar: se o menu fecha porque a linha rolou pra fora da
  // tela, o botão já não existe quando o foco volta.
  const treeRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    treeRef.current = triggerRef.current?.closest<HTMLElement>('[role="tree"]') ?? null
  }, [])
  const returnFocusToTree = (e: Event) => {
    // Clique fora: o foco já é de onde a pessoa clicou; segue o Radix.
    if (closedByOutsideRef.current) {
      closedByOutsideRef.current = false
      return
    }
    e.preventDefault()
    // A ação do menu abriu um campo ou uma janela (Rename, Docs…): é de lá.
    const active = document.activeElement
    if (active && active !== document.body && active !== triggerRef.current) return
    treeRef.current?.focus({ preventScroll: true })
  }

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          // Volta pra tela principal, e esquece rascunhos — o menu fica
          // montado entre uma abertura e outra (a linha não desmonta), e
          // sem isto reabrir cairia direto na vista anterior.
          resetViews()
        } else {
          closedByOutsideRef.current = false
          // Reabrindo: o rascunho pode estar desatualizado se a descrição
          // mudou por outro caminho (um pull do GitHub) desde o último
          // fechamento.
          setDraftDescription(item.description ?? '')
        }
        onOpenChange?.(next)
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          tabIndex={-1} // ver os outros botões da linha (TreeNode)
          onClick={(e) => {
            e.stopPropagation()
          }}
          title={`More actions (${shortcutLabel('menu', isMacPlatform)})`}
          className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted transition-colors duration-100 hover:bg-pm-hover hover:text-pm-text data-[state=open]:bg-pm-hover data-[state=open]:text-pm-text"
        >
          <MoreHorizontal size={14} />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        onCloseAutoFocus={returnFocusToTree}
        // Depois dos outros ouvintes: um clique na barra de rolagem do próprio
        // menu chega aqui como "fora" e é cancelado em seguida (dropdown-menu).
        onInteractOutside={e => queueMicrotask(() => { closedByOutsideRef.current = !e.defaultPrevented })}
        onEscapeKeyDown={e => {
          if (confirmingDelete) {
            e.preventDefault()
            setConfirmingDelete(false)
          }
        }}
        align="start"
        sideOffset={6}
        // Distância das bordas da janela: o menu é comprido e, colado no
        // topo ou no rodapé, parecia cortado.
        collisionPadding={16}
        // A margem de cima e de baixo fica na caixa e a rolagem numa área
        // de dentro: com o padding na própria área que rola, ele subia junto
        // com a lista e o item rolado encostava na borda do menu.
        className={`
          z-50 w-auto min-w-[256px] max-w-[320px]
          max-h-(--radix-dropdown-menu-content-available-height)
          flex flex-col overflow-hidden
          ${MENU_SURFACE}
          data-[state=open]:animate-in data-[state=closed]:animate-out
          data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0
          data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95
          duration-100
        `}
      >
        {/* Área que rola. scroll-py: quando o teclado leva o foco a um item
            fora de vista, ele para um pouco antes da borda, não colado nela. */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scroll-py-1">
        {confirmingDelete ? (
          <MenuDeleteConfirm
            {...deleteCopy(item, 1, item.type === 'folder')}
            cancel={
              <DropdownMenuItem
                ref={cancelDeleteRef}
                onSelect={e => {
                  e.preventDefault()
                  setConfirmingDelete(false)
                }}
                className={CONFIRM_CANCEL_BTN}
              >
                Cancel
              </DropdownMenuItem>
            }
            confirm={
              <DropdownMenuItem
                onSelect={e => {
                  e.preventDefault()
                  onDelete()
                  setConfirmingDelete(false)
                }}
                className={CONFIRM_DELETE_BTN}
              >
                <Trash2 size={13} />
                Delete
              </DropdownMenuItem>
            }
          />
        ) : view === 'description' && onSaveDescription ? (
          <>
            {/* "Voltar", e não um X: dentro do dropdown não há pra onde
                fechar além de voltar pra lista — fechar o menu inteiro só
                porque mudou de ideia na descrição seria demais. */}
            <DropdownMenuItem
              onSelect={e => { e.preventDefault(); setView('main') }}
              className={itemClass}
              title="Back"
            >
              <MenuViewHeader title="Description" meta={<span className="block max-w-[150px] truncate">{item.name}</span>} />
            </DropdownMenuItem>

            <DropdownMenuSeparator className={separatorClass} />

            {appliedMarkers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 px-2 pb-1.5">
                {appliedMarkers.map(m => (
                  <span key={m.id} className="inline-flex items-center gap-1 rounded-full bg-pm-hover px-2 py-0.5 text-[10.5px] text-pm-text-secondary">
                    <MarkerGlyph color={m.color} size={8} />
                    {m.name}
                  </span>
                ))}
              </div>
            )}

            <div className="px-1 pb-1">
              <textarea
                autoFocus
                rows={5}
                value={draftDescription}
                onChange={e => setDraftDescription(e.target.value)}
                onKeyDown={e => {
                  // Sem isto, o typeahead do Radix rouba as letras digitadas
                  // (ver o mesmo cuidado no campo de busca de marcador abaixo).
                  // Só pra tecla imprimível solta, sem modificador: atalhos
                  // como Ctrl+Enter e Ctrl+Z precisam continuar subindo até a
                  // janela — é o que CollectionTree.round4 confere.
                  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation()
                  // Enter quebra linha (é texto corrido); Ctrl/Cmd+Enter grava.
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveDescriptionAndClose()
                  if (e.key === 'Escape') {
                    e.nativeEvent.stopImmediatePropagation()
                    setView('main')
                  }
                }}
                placeholder="What this does, what it depends on…"
                spellCheck={false}
                className={`${fieldClass} resize-none py-1.5 leading-snug`}
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <MenuKbd label={isMacPlatform ? '⌘Enter' : 'Ctrl+Enter'} auto={false} />
                <button
                  onClick={saveDescriptionAndClose}
                  className="h-6 rounded-md bg-[#f26b3a] px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#e05a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f26b3a]/40"
                >
                  Save
                </button>
              </div>
            </div>
          </>
        ) : view === 'markers' && markers ? (
          <>
            <DropdownMenuItem
              onSelect={e => { e.preventDefault(); setView('main') }}
              className={itemClass}
              title="Back"
            >
              <MenuViewHeader title="Markers" meta={appliedMarkers.length > 0 ? `${appliedMarkers.length} applied` : undefined} />
            </DropdownMenuItem>

            <DropdownMenuSeparator className={separatorClass} />

            {/* Buscar e criar no mesmo campo: com muitos marcadores, achar o
                certo na lista é o gargalo; e ter que abrir outra tela pra
                criar antes de usar é o caminho que faz ninguém marcar nada. */}
            <div className="relative px-1 pb-1.5">
              <Search size={12} className="pointer-events-none absolute left-3 top-[9px] text-pm-text-muted" />
              <input
                autoFocus
                value={markerQuery}
                maxLength={MAX_MARKER_NAME}
                onChange={e => setMarkerQuery(e.target.value)}
                onKeyDown={e => {
                  // Sem isto, o typeahead do Radix rouba as letras digitadas.
                  e.stopPropagation()
                  if (e.key === 'Enter') submitMarkerQuery()
                  if (e.key === 'Escape') {
                    e.nativeEvent.stopImmediatePropagation()
                    if (markerQuery) setMarkerQuery('')
                    else setView('main')
                  }
                }}
                placeholder="Find or create a marker…"
                spellCheck={false}
                className={`${fieldClass} h-7 pl-7`}
              />
            </div>

            {markers.catalog.length === 0 && !query && (
              <p className="px-2 py-1.5 text-[11px] leading-snug text-pm-text-muted">
                No markers yet. Type a name above and press Enter to create the first one.
              </p>
            )}

            {filteredMarkers.length > 0 && (
              <div className="max-h-[240px] overflow-y-auto">
                {filteredMarkers.map(marker => {
                  const on = markers.state[marker.id] === 'on'
                  if (recoloring === marker.id) {
                    return (
                      <div key={marker.id} className="px-1.5 py-1">
                        <div className="mb-1 truncate text-[10px] text-pm-text-muted">{marker.name}</div>
                        <MarkerPalette
                          selected={marker.color}
                          onPick={color => {
                            markers.onRecolor?.(marker.id, color)
                            setRecoloring(null)
                          }}
                        />
                      </div>
                    )
                  }
                  return (
                    <div key={marker.id} className="group/mk relative flex items-center">
                      <button
                        onClick={() => markers.onToggle(marker.id)}
                        title={on ? `Remove "${marker.name}"` : `Apply "${marker.name}"`}
                        aria-pressed={on}
                        className={`${itemClass} ${MENU_HOVER} min-w-0 flex-1 pr-8`}
                      >
                        {/* Caixinha à esquerda: dá pra ver de relance o que
                            está aplicado, sem procurar o ✓ no fim da linha. */}
                        <span
                          className={`flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                            on ? 'border-[#f26b3a] bg-[#f26b3a] text-white' : 'border-pm-text-muted/60'
                          }`}
                        >
                          {on && <Check size={10} strokeWidth={3} />}
                        </span>
                        <MarkerGlyph color={marker.color} size={12} className="shrink-0" />
                        <span className={`truncate ${on ? 'text-pm-text' : ''}`}>{marker.name}</span>
                      </button>

                      {/* Trocar a cor fica no hover, e não como linha
                          própria: a lista é de MARCAR, e um botão fixo por
                          linha competiria com o alvo principal. */}
                      {markers.onRecolor && (
                        <button
                          onClick={() => setRecoloring(marker.id)}
                          title={`Change the color of "${marker.name}"`}
                          className="absolute right-1 flex size-5 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-pm-hover group-hover/mk:opacity-100"
                        >
                          <PaletteIcon size={12} className="text-pm-text-muted" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Nada com esse nome: Enter cria. A paleta só aparece aqui —
                antes de haver nome não há o que colorir. */}
            {query && !exactMarker && (
              <div className="px-1.5 pt-1">
                <button
                  onClick={submitMarkerQuery}
                  className={`${itemClass} ${MENU_HOVER} w-full text-pm-text`}
                >
                  <Plus size={13} className="shrink-0 text-pm-text-muted" />
                  <span className="truncate">Create “{query}”</span>
                  <MenuKbd label="Enter" />
                </button>
                <div className="px-1 pb-1">
                  <MarkerPalette selected={newColor ?? suggestedColor} onPick={setNewColor} />
                </div>
              </div>
            )}

            {/* Descrição junto da marcação: só com o item marcado. */}
            {showDescription && !onOpenDocs && (
              <>
                <DropdownMenuSeparator className={separatorClass} />
                <DropdownMenuItem
                  onSelect={e => { e.preventDefault(); setView('description') }}
                  className={itemClass}
                >
                  <StickyNote size={14} className={iconClass} />
                  {hasDescription ? 'Edit description' : 'Add description'}
                  <Kbd shortcut="description" />
                </DropdownMenuItem>
              </>
            )}

            {/* Renomear e apagar não cabem aqui: as duas precisam do
                catálogo inteiro à vista (colisão de nome, quantos itens
                perdem a marca). */}
            {markers.onManage && (
              <>
                <DropdownMenuSeparator className={separatorClass} />
                <DropdownMenuItem
                  onClick={() => markers.onManage!()}
                  className={itemClass}
                >
                  <Settings2 size={14} className={iconClass} />
                  Manage markers…
                </DropdownMenuItem>
              </>
            )}
          </>
        ) : (
        <>
        {/* Favoritar vale pra qualquer tipo de item. */}
        {onToggleStar && (
          <>
            <DropdownMenuItem onClick={onToggleStar} className={itemClass}>
              <Star
                size={14}
                className={item.starred ? 'shrink-0 text-amber-400 fill-amber-400' : iconClass}
              />
              {item.starred ? 'Remove from Favorites' : 'Add to Favorites'}
              <Kbd shortcut="favorite" />
            </DropdownMenuItem>
            <DropdownMenuSeparator className={separatorClass} />
          </>
        )}

        {item.type === 'folder' && (
          <>
            {/* GitHub */}
            {(onPushCollection || onOpenSync) && (
              <>
                <MenuLabel>GitHub</MenuLabel>
                {/* Receber/enviar/conflitos: a Central, já filtrada. */}
                {onOpenSync && (
                  <DropdownMenuItem onClick={onOpenSync} className={itemClass} title={syncText.scOpenItemTitle}>
                    <ArrowDownUp size={14} className={iconClass} />
                    {syncText.scOpenItem}
                  </DropdownMenuItem>
                )}
                {onPushCollection && (
                  <DropdownMenuItem onClick={onPushCollection} className={itemClass}>
                    <ArrowUpToLine size={14} className={iconClass} />
                    {syncText.scSendOnlyFolder}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator className={separatorClass} />
              </>
            )}

            {/* Executar */}
            {(onRun || onLoadTest || onCheckVariables) && (
              <>
                <MenuLabel>Run</MenuLabel>
                {onRun && (
                  <DropdownMenuItem onClick={onRun} className={itemClass}>
                    <Play size={14} className={iconClass} />
                    Run
                    <Kbd shortcut="run" />
                  </DropdownMenuItem>
                )}
                {onLoadTest && (
                  <DropdownMenuItem onClick={onLoadTest} className={itemClass}>
                    <Gauge size={14} className={iconClass} />
                    Load Test
                  </DropdownMenuItem>
                )}
                {onCheckVariables && (
                  <DropdownMenuItem onClick={onCheckVariables} className={itemClass}>
                    <ListChecks size={14} className={iconClass} />
                    Check variables
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator className={separatorClass} />
              </>
            )}

            {/* Criar dentro da pasta */}
            <MenuLabel>New</MenuLabel>
            <DropdownMenuItem onClick={onAddRequest} className={itemClass}>
              <Plus size={14} className={iconClass} />
              Request
              <Kbd shortcut="addRequest" />
            </DropdownMenuItem>
            {onAddGrpcRequest && (
              <DropdownMenuItem onClick={onAddGrpcRequest} className={itemClass}>
                <Radio size={14} className={iconClass} />
                gRPC Request
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onAddFolder} className={itemClass}>
              <Folder size={14} className={iconClass} />
              Folder
              <Kbd shortcut="addFolder" />
            </DropdownMenuItem>
            {onImportCurl && (
              <DropdownMenuItem onClick={onImportCurl} className={itemClass}>
                <Terminal size={14} className={iconClass} />
                Import cURL
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator className={separatorClass} />
          </>
        )}

        {item.type === 'request' && (onLoadTest || onAddExample || onCopyUrl || onCopyCurl || onCopyCurlRedacted || onPushCollection) && (
          <>
            {onPushCollection && (
              <>
                <MenuLabel>GitHub</MenuLabel>
                <DropdownMenuItem onClick={onPushCollection} className={itemClass}>
                  <ArrowUpToLine size={14} className={iconClass} />
                  {syncText.scSendOnlyRequest}
                </DropdownMenuItem>
                {(onCopyUrl || onCopyCurl || onCopyCurlRedacted || onLoadTest || onAddExample) && <DropdownMenuSeparator className={separatorClass} />}
              </>
            )}
            {onCopyUrl && (
              <DropdownMenuItem onClick={onCopyUrl} className={itemClass}>
                <Link size={14} className={iconClass} />
                {item.protocol === 'grpc' ? 'Copy address' : 'Copy URL'}
              </DropdownMenuItem>
            )}
            {onCopyCurl && onCopyCurlRedacted ? (
              // Duas variações do mesmo gesto (cURL completo x sem secrets):
              // num submenu, em vez de duas linhas "Copy as cURL…" seguidas.
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className={`${itemClass} [&>svg:last-child]:hidden`}>
                  <Terminal size={14} className={iconClass} />
                  Copy as cURL
                  <ChevronRight size={14} className={`ml-auto ${iconClass}`} />
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent sideOffset={6} alignOffset={-5} collisionPadding={16} className={`min-w-[230px] ${MENU_SURFACE}`}>
                    <DropdownMenuItem onClick={onCopyCurl} className={itemClass}>
                      <Terminal size={14} className={iconClass} />
                      Completo
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={onCopyCurlRedacted} className={itemClass}>
                      <Terminal size={14} className={iconClass} />
                      Sem secrets
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            ) : onCopyCurl ? (
              <DropdownMenuItem onClick={onCopyCurl} className={itemClass}>
                <Terminal size={14} className={iconClass} />
                {item.protocol === 'grpc' ? 'Copy as grpcurl' : 'Copy as cURL'}
              </DropdownMenuItem>
            ) : null}
            {onLoadTest && (
              <DropdownMenuItem onClick={onLoadTest} className={itemClass}>
                <Gauge size={14} className={iconClass} />
                Load Test
              </DropdownMenuItem>
            )}
            {onAddExample && (
              <DropdownMenuItem onClick={onAddExample} className={itemClass}>
                <FilePlus2 size={14} className={iconClass} />
                Add Example
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator className={separatorClass} />
          </>
        )}

        {/* Editar o item */}
        <DropdownMenuItem onClick={onRename} className={itemClass}>
          <Edit2 size={14} className={iconClass} />
          Rename
          <Kbd shortcut="rename" />
        </DropdownMenuItem>

        <DropdownMenuItem onClick={onDuplicate} className={itemClass}>
          <FileText size={14} className={iconClass} />
          Duplicate
          <Kbd shortcut="duplicate" />
        </DropdownMenuItem>

        {/* Abrem uma vista no lugar deste conteúdo, por isso onSelect +
            preventDefault — igual à confirmação de delete logo abaixo: sem
            isso, o próprio Radix fecharia o menu ao "selecionar" o item. */}
        {markers && (
          <DropdownMenuItem
            onSelect={e => { e.preventDefault(); setView('markers') }}
            className={itemClass}
          >
            <Tag size={14} className={iconClass} />
            Markers
            {/* O que já está aplicado, com nome — só as cores não diziam
                qual marcador era qual sem entrar na vista. */}
            {/* Um marcador: o nome. Vários: as cores e quantos são — dois
                nomes lado a lado ficavam cortados ("E…", "U") e não diziam
                nada. A lista completa fica no título. */}
            <span
              title={appliedMarkers.map(m => m.name).join(', ') || undefined}
              className="ml-auto flex min-w-0 items-center gap-1 pl-3"
            >
              {appliedMarkers.length === 1 ? (
                <span className="inline-flex min-w-0 max-w-[110px] items-center gap-1 rounded-full bg-pm-hover px-2 py-0.5 text-[10px] font-normal text-pm-text-secondary group-focus:bg-pm-bg/60 group-data-[highlighted]:bg-pm-bg/60">
                  <MarkerGlyph color={appliedMarkers[0].color} size={8} className="shrink-0" />
                  <span className="truncate">{appliedMarkers[0].name}</span>
                </span>
              ) : appliedMarkers.length > 1 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-pm-hover px-2 py-0.5 text-[10px] font-normal text-pm-text-secondary group-focus:bg-pm-bg/60 group-data-[highlighted]:bg-pm-bg/60">
                  {appliedMarkers.slice(0, 4).map(m => (
                    <MarkerGlyph key={m.id} color={m.color} size={8} className="shrink-0" />
                  ))}
                  <span className="tabular-nums">{appliedMarkers.length}</span>
                </span>
              ) : null}
            </span>
            <Kbd shortcut="markers" auto={false} />
          </DropdownMenuItem>
        )}

        {/* Docs: aba da request / diálogo da pasta — sempre à mão. */}
        {onOpenDocs && (
          <DropdownMenuItem onSelect={() => onOpenDocs()} className={itemClass}>
            <StickyNote size={14} className={iconClass} />
            {hasDescription ? 'Edit docs' : 'Add docs'}
            <Kbd shortcut="description" />
          </DropdownMenuItem>
        )}

        {/* A descrição acompanha a marcação: só com o item marcado (ou
            se já houver uma). Recuada, pra ler como parte de Markers. */}
        {showDescription && !onOpenDocs && (
          <DropdownMenuItem
            onSelect={e => { e.preventDefault(); setView('description') }}
            className={`${itemClass} pl-7`}
          >
            <StickyNote size={13} className={iconClass} />
            {hasDescription ? 'Edit description' : 'Add description'}
            <Kbd shortcut="description" />
          </DropdownMenuItem>
        )}

        {(onExport || onExportHtml) && (
          <>
            <DropdownMenuSeparator className={separatorClass} />
            {onExport && onExportHtml ? (
              // As duas saídas num submenu ao lado: são variações do MESMO
              // gesto, e duas linhas "Export…" seguidas liam como repetição.
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className={`${itemClass} [&>svg:last-child]:hidden`}>
                  <Download size={14} className={iconClass} />
                  Export
                  <ChevronRight size={14} className={`ml-auto ${iconClass}`} />
                </DropdownMenuSubTrigger>
                {/* Portal: dentro da caixa do menu (que rola e corta) o
                    submenu nasceria recortado. */}
                <DropdownMenuPortal>
                  <DropdownMenuSubContent sideOffset={6} alignOffset={-5} collisionPadding={16} className={`min-w-[230px] ${MENU_SURFACE}`}>
                    <DropdownMenuItem onClick={onExport} className={itemClass}>
                      <Download size={14} className={iconClass} />
                      {isRoot ? 'Collection (JSON)' : 'JSON'}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={onExportHtml} className={itemClass}>
                      <FileCode2 size={14} className={iconClass} />
                      HTML runner / HAR
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            ) : onExport ? (
              <DropdownMenuItem onClick={onExport} className={itemClass}>
                <Download size={14} className={iconClass} />
                {isRoot ? 'Export Collection' : 'Export'}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={onExportHtml} className={itemClass}>
                <FileCode2 size={14} className={iconClass} />
                Export flow (HTML runner / HAR)
              </DropdownMenuItem>
            )}
          </>
        )}

        <DropdownMenuSeparator className={separatorClass} />

        {/* Clicar troca o menu pelo cartão de confirmação (no topo). */}
        <DropdownMenuItem
          ref={deleteRowRef}
          onSelect={(e) => {
            e.preventDefault()
            setConfirmingDelete(true)
          }}
          className={`${itemClass} ${MENU_DANGER}`}
        >
          <Trash2 size={14} className="shrink-0" />
          Delete
          <Kbd shortcut="delete" tone="danger" />
        </DropdownMenuItem>
        </>
        )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
