'use client'

import {
  DndContext,
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'

import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'

import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { CollectionItem } from '@/app/types/CollectionItem'
import {
  type Marker,
  applyMarker,
  createMarker,
  filterTreeByMarkers,
  markerCounts,
  markerNote,
  purgeMarker,
  removeMarker,
  setMarkerNote,
  recolorMarker,
  toggleMarker,
} from '@/lib/markers'
import { TreeNode, treeRowDomId } from './TreeNode'
import { methodMeta } from './methodMeta'
import {
  TREE_ROW_HEIGHT,
  flattenVisibleTree,
  visibleRange,
  scrollTopToReveal,
  stickyRoot,
  findTypeAheadMatch,
  keepVisibleSelection,
  rangeIds,
  activeGuide,
} from './utils/treeRows'
import { TreeSearch } from './TreeSearch'
import { MarkersDialog } from './MarkersDialog'
import { MarkerPopover } from './MarkerPopover'
import { applySecretActions, clearOAuth2ClientIds, scanTree } from '@/lib/secretScan'
import { ExportSecretsDialog } from './ExportSecretsDialog'
import { MarkerGlyph } from './MarkerGlyph'
import { TreeContextMenu } from './TreeContextMenu'
import { FolderDocsDialog } from './FolderDocsDialog'
import { useCollectionTree } from './hooks/useCollectionTree'
import {
  moveNode,
  findNodeById,
  findParentId,
  findPathToItem,
  itemPathText,
  projectSiblingDrop,
  DropPosition,
  type RemovedEntry,
  type TreePosition,
  parseTreeQuery,
  setDescription,
  collectAllIds,
  collectExpandableIds,
  collectRequests,
  collectStarred,
  filterTreeByChanged,
  folderRequestCounts,
  firstSearchResult,
  focusAfterRemoval,
  countInside,
  removeNode,
  renameNode,
  canDropAt,
  resolvePasteParent,
  countPlaceable,
  topLevelInTreeOrder,
  moveNodes,
  restoreMoved,
  moveNodesInto,
  movedIds,
  rootIdOf,
  pruneExpandedIds,
  captureRemoval,
  restoreRemoved,
  positionOf,
  restorePosition,
  moveUp,
  moveDown,
  moveToFirst,
  moveToLast,
  moveOut,
  canMoveUp,
  canMoveDown,
  canMoveOut,
  numberFolderChildren,
  pasteNodesBeside,
  cloneItemWithNewIds,
  restoreFields,
  toggleStarNode,
  restoreNames,
} from './utils/tree.utils'
import { buildItemCurl, buildItemGrpcurl, buildItemUrl } from './utils/requestCopy'
import { ChevronRight, FileText, Folder, GripVertical, Layers, Star, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ExportFlowHtmlDialog, type ExportFlowHtmlChoice } from './ExportFlowHtmlDialog'
import { MissingVariablesDialog } from '@/components/MissingVariablesDialog'
import { flattenRequests } from '@/components/CollectionRunner/runCollectionRequest'
import type { ActionMenuView } from './TreeActionMenu'
import { undoShortcut } from '@/lib/requestShortcuts'
import { shortcutFor } from './treeShortcuts'
import { ImportCurlDialog } from '../SlidePanel/ImportCurlDialog'
import { copyItemsToClipboard, cutItemsToClipboard, getCutIds, clearCut, clearClipboard, getClipboardItems, hasClipboardItems } from '@/storage/treeClipboard'
import { useEnvironment } from '@/components/EnvironmentContext'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buildEnvMap } from '@/lib/envMap';


/** Pendência de uma collection desde a última sincronização. */
export interface PendingDetail {
  count: number
  changed: ReadonlySet<string>
  /** Os de `changed` que a última sincronização não tinha. */
  created: ReadonlySet<string>
}

interface Props {
  items: CollectionItem[]
  activeRequestId?: string
  onRequestSelect?: (item: CollectionItem) => void
  // "Edit docs" do menu "…" de uma request: abre a aba Docs dela.
  onOpenRequestDocs?: (item: CollectionItem) => void
  // "Write with AI" sem o Claude Code: abre o painel do Claude com a pergunta.
  onOpenAiPanel?: (prompt: string) => void
  // Abre todas as requests de uma pasta em abas, de uma vez so.
  onOpenAllRequests?: (requests: CollectionItem[]) => void
  onUpdateItems: (items: CollectionItem[]) => void
  onRename?: (id: string, newName: string) => void
  onRunItem?: (item: CollectionItem) => void
  onLoadTestItem?: (item: CollectionItem) => void
  onPushCollection?: (item: CollectionItem) => void
  // Abre a Central de Sincronização filtrada na collection do item.
  onOpenSync?: (item: CollectionItem) => void
  onAddExampleItem?: (item: CollectionItem) => void
  // Modo "escolher pasta" (ver TreeNode.tsx) — usado pelo fluxo de
  // Tab Group -> Flow.
  folderPickMode?: boolean
  onPickFolder?: (id: string) => void
  // Incrementado pelo botão "Collapse all" do Sidebar — cada mudança fecha
  // todas as pastas.
  collapseAllToken?: number
  // Ids de collections raiz com alteração local esperando push (ver
  // storage/pendingPushStore). Por ora só o ponto na linha; enviar a
  // collection isolada vem na etapa seguinte.
  pendingPushIds?: Set<string>
  // Detalhe da pendência por collection: quantas alterações e quais itens
  // (ver lib/syncBase.pendingChanges). Ausente = só o ponto.
  pendingChanges?: Map<string, PendingDetail>
  // Workspace aberto: filtro e rolagem são lembrados por workspace.
  workspaceKey?: string
  // Catalogo de marcadores do workspace (ver lib/markers.ts). Vem de cima
  // porque e do WORKSPACE, nao da arvore: a mesma lista vale pra todas as
  // collections, e quem a persiste e o AppLayout.
  markers?: Marker[]
  onMarkersChange?: (markers: Marker[]) => void
  // Pedido de "abre onde está o item X" vindo de FORA da árvore (ex: um
  // achado clicado no scanner de segredos, em Settings → Security — uma
  // tela que não tem acesso nenhum ao estado interno daqui). O `nonce`
  // garante que pedir o MESMO id de novo (clicar o mesmo achado duas vezes)
  // ainda dispara o efeito — comparar só o id não mudaria.
  focusRequest?: { id: string; nonce: number } | null
  // Collection que o Sidebar acabou de criar ("New Collection"): aparece
  // mesmo com filtro, recebe o foco e entra em rename, como um "New Folder".
  // O `nonce` pelo mesmo motivo do focusRequest. Também vale para uma
  // collection importada, com `rename: false` (ela já chega com nome).
  createdCollection?: { id: string; nonce: number; rename?: boolean } | null
  /** Botões ao lado da busca (vêm do Sidebar). */
  toolbar?: React.ReactNode
}

// Pastas abertas, persistidas entre sessões (antes tudo reabria fechado).
const EXPANDED_STORAGE_KEY = 'devflow_tree_expanded'
const MAX_PERSISTED_EXPANDED = 5000
// Pausa máxima entre teclas pra continuar a mesma busca por digitação.
const TYPE_AHEAD_MS = 800
const VIEW_BY_WORKSPACE_KEY = 'devflow_tree_view_by_workspace'

function loadExpandedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

export interface DropIndicator {
  // Linha contra a qual o traço é desenhado, e de que lado dela.
  id: string
  position: DropPosition
  // Nó de referência passado pro moveNode. Difere de `id` quando o usuário
  // puxa pra esquerda pra tirar o item de nível: o traço continua no ponto de
  // inserção sob o cursor, mas o item vira irmão de um ANCESTRAL dessa linha.
  targetId?: string
  // Lado de targetId em que o item entra, quando difere de `position` (que é
  // o lado da linha em que o traço é desenhado): soltar logo abaixo de uma
  // pasta aberta desenha o traço DEPOIS da pasta e põe o item ANTES do
  // primeiro filho dela.
  targetPosition?: 'before'
  // Recuo do traço, em níveis. Mostra em qual nível o item vai cair.
  indentDepth?: number
}

// Altura, em px, da faixa nas bordas da linha de uma pasta que vale como
// "soltar ao lado" em vez de "soltar dentro". Linha da árvore = 22px.
const FOLDER_EDGE = 5

// Quantos px de arraste pra ESQUERDA valem um nível a menos no ponto de
// inserção. Maior que o recuo visual (INDENT = 10px) de propósito: o gesto
// precisa ser deliberado, senão a mão tremendo na horizontal durante um
// arraste vertical já mudaria o nível de destino.
const OUTDENT_STEP = 20

// True se `id` está na subárvore de `node` (o próprio nó incluído).
/**
 * Avisa quando o colar deixou itens de fora (ver canPlaceNode): antes eles
 * sumiam calados, e colar uma request no espaço vazio não fazia nada.
 */
// Uma ação da árvore que dá pra desfazer, pelo toast ou pelo Ctrl+Z.
interface UndoEntry {
  // O que foi feito: 'Moved "Login"'. É o texto do toast e do "Undone: …".
  label: string
  // Workspace em que foi feito: só se desfaz nele.
  madeIn: string | undefined
  // Desfaz e devolve os itens a mostrar. null = não deu, e já avisou.
  run: () => string[] | null
  // Faz de novo o que o `run` desfez, com o mesmo retorno. Parte da árvore de
  // agora: o que foi salvo entre um e outro continua.
  redo: () => string[] | null
  toastId?: string | number
  // Itens que a ação criou, como nasceram: se mudaram depois, desfazer
  // apagaria essa edição. null = ainda não chegaram na árvore.
  created?: Map<string, CollectionItem | null>
  // Movido com Alt+seta: os passos seguidos do mesmo item são um desfazer só.
  // `to` = onde o último passo o deixou.
  nudged?: { id: string; to: TreePosition }
}
const MAX_UNDO = 50

function reportPasteSkips(total: number, pasted: number, atRoot: boolean) {
  if (pasted === total) return
  const where = atRoot
    ? 'Only folders can be collections: paste requests into a collection.'
    : "Saved examples only go inside a request, and requests can't go inside a request."
  if (pasted === 0) toast.error(`Can't paste here. ${where}`)
  else toast.warning(`Pasted ${pasted} of ${total} items. ${where}`)
}

function isDescendantOf(node: CollectionItem, id: string): boolean {
  if (node.id === id) return true
  return (node.item ?? []).some((child) => isDescendantOf(child, id))
}

export function CollectionTree({
  items,
  activeRequestId,
  onRequestSelect,
  onOpenRequestDocs,
  onOpenAiPanel,
  onOpenAllRequests,
  onUpdateItems,
  onRename,
  onRunItem,
  onLoadTestItem,
  onPushCollection,
  onOpenSync,
  onAddExampleItem,
  folderPickMode,
  onPickFolder,
  collapseAllToken,
  pendingPushIds,
  pendingChanges,
  workspaceKey,
  markers,
  onMarkersChange,
  focusRequest,
  createdCollection,
  toolbar,
}: Props) {
  const { search, setSearch, filteredItems, revealIds, reveal, actions } = useCollectionTree({
    items,
    onUpdateItems,
    onRename
  })

  // Árvore mais recente, pro "Undo" dos toasts: ele é clicado segundos
  // depois, e a closure da ação já teria uma árvore velha.
  const itemsRef = useRef(items)
  const workspaceKeyRef = useRef(workspaceKey)
  // O que o Ctrl+Z desfaz, do mais antigo ao mais novo. Só em memória.
  const undoStackRef = useRef<UndoEntry[]>([])
  // O que o Ctrl+Shift+Z / Ctrl+Y refaz. Uma ação nova esvazia.
  const redoStackRef = useRef<UndoEntry[]>([])
  useEffect(() => {
    itemsRef.current = items
    workspaceKeyRef.current = workspaceKey
    for (const entry of undoStackRef.current) {
      entry.created?.forEach((born, id) => {
        const node = born === null ? findNodeById(items, id) : undefined
        if (node) entry.created!.set(id, node)
      })
    }
  }, [items, workspaceKey])

  // Clique do "Undo" de um toast. O toast sobrevive à troca de workspace, e a
  // árvore "de agora" passa a ser a do outro: a collection apagada lá ia
  // parar aqui (e daqui, no GitHub). Fora do workspace da ação, só avisa — e
  // o toast continua aberto, pra quem voltar a tempo.
  const undoAction = useCallback((entry: UndoEntry) => ({
    label: 'Undo',
    onClick: (e: React.MouseEvent) => {
      if (workspaceKeyRef.current !== entry.madeIn) {
        e.preventDefault()
        toast.info('This was done in another workspace. Go back to it to undo.')
        return
      }
      // Já desfeito pelo Ctrl+Z.
      if (!undoStackRef.current.includes(entry)) return
      undoStackRef.current = undoStackRef.current.filter(x => x !== entry)
      if (entry.run()) redoStackRef.current = [...redoStackRef.current, entry]
    },
  }), [])

  // Depois de uma ação nova, refazer a desfeita antes dela misturaria as duas.
  const clearRedo = useCallback(() => {
    redoStackRef.current = redoStackRef.current.filter(x => x.madeIn !== workspaceKeyRef.current)
  }, [])

  const recordUndo = useCallback((
    label: string,
    run: UndoEntry['run'],
    redo: UndoEntry['redo'],
    extra?: Pick<UndoEntry, 'created' | 'nudged'>
  ): UndoEntry => {
    clearRedo()
    const entry: UndoEntry = { label, run, redo, madeIn: workspaceKeyRef.current, ...extra }
    undoStackRef.current = [...undoStackRef.current, entry].slice(-MAX_UNDO)
    return entry
  }, [clearRedo])

  // Devolver à árvore pelo Undo. A pasta de onde o item saiu pode ter sido
  // apagada depois: aí ele fica onde está, e isso precisa ser dito — o toast
  // some do mesmo jeito que num Undo que funcionou.
  const applyUndo = useCallback((
    restore: (now: CollectionItem[]) => CollectionItem[],
    origins: Array<{ parentId: string | null }>,
    verb: 'undo' | 'redo' = 'undo'
  ): boolean => {
    const now = itemsRef.current
    const next = restore(now)
    if (next !== now) onUpdateItems(next)
    if (origins.some(({ parentId }) => parentId !== null && !findNodeById(next, parentId))) {
      toast.warning(`Couldn't ${verb} everything: the ${verb === 'undo' ? 'original' : 'destination'} folder no longer exists.`)
      return false
    }
    return true
  }, [onUpdateItems])

  // Mover vários (arraste da seleção, recortar e colar): um toast e um Undo
  // pro grupo inteiro, cada item de volta ao lugar de antes (restoreMoved).
  //
  // 'refused': o destino não aceitou nada. 'unchanged': tudo caiu onde já
  // estava (soltar ou colar no mesmo lugar) — nada é gravado nem avisado.
  const moveGroupWithUndo = useCallback((ids: string[], next: CollectionItem[]): 'moved' | 'unchanged' | 'refused' => {
    if (next === items) return 'refused'
    const before = captureRemoval(items, ids)
    const after = captureRemoval(next, ids)
    const changed = new Set(movedIds(items, next, before.map(entry => entry.node.id)))
    if (changed.size === 0) return 'unchanged'
    // O nome é o de um item que mudou de fato: before[0] podia ser um que
    // ficou onde estava.
    const first = before.find(entry => changed.has(entry.node.id))
    onUpdateItems(next)
    const entry = recordUndo(
      changed.size === 1 ? `Moved "${first?.node.name ?? 'Item'}"` : `Moved ${changed.size} items`,
      () => (applyUndo(now => restoreMoved(now, before), before) ? [...changed] : null),
      () => (applyUndo(now => restoreMoved(now, after), after, 'redo') ? [...changed] : null)
    )
    entry.toastId = toast(entry.label, { action: undoAction(entry), duration: 5000 })
    return 'moved'
  }, [items, onUpdateItems, undoAction, recordUndo, applyUndo])

  // Mover com desfazer: menu "Move…" e arraste. O Undo devolve só o item
  // movido ao lugar de antes (restorePosition), sem desfazer o resto.
  //
  // `nudge`: um passo do Alt+seta. Sem toast (o item anda debaixo do olho, e
  // seriam dez deles seguidos), e os passos seguidos contam como um só.
  const moveWithUndo = useCallback((id: string, next: CollectionItem[], nudge = false) => {
    // Soltar onde já estava: o moveNode devolve uma árvore nova mesmo assim,
    // e gravá-la com um "Moved" e um Undo diria que algo mudou.
    if (next === items || movedIds(items, next, [id]).length === 0) return
    const before = positionOf(items, id)
    const name = findNodeById(items, id)?.name ?? 'Item'
    onUpdateItems(next)
    const after = positionOf(next, id)
    if (!before || !after) return
    const last = undoStackRef.current.at(-1)
    if (nudge && last?.nudged?.id === id && last.madeIn === workspaceKeyRef.current) {
      last.nudged.to = after
      clearRedo()
      return
    }
    const entry = recordUndo(
      `Moved "${name}"`,
      () => (applyUndo(now => restorePosition(now, id, before), [before]) ? [id] : null),
      () => {
        const to = entry.nudged?.to ?? after
        return applyUndo(now => restorePosition(now, id, to), [to], 'redo') ? [id] : null
      },
      nudge ? { nudged: { id, to: after } } : undefined
    )
    if (!nudge) entry.toastId = toast(entry.label, { action: undoAction(entry), duration: 5000 })
  }, [items, onUpdateItems, undoAction, recordUndo, applyUndo, clearRedo])
  const { activeEnv, environments, patchEnvironmentVariables } = useEnvironment()
  // Pasta cujo "Export as HTML runner" está com a janela de escolhas aberta.
  // Só o ID, relido da árvore: com busca ou filtro de marcador ativo, o menu
  // entrega uma cópia PODADA da pasta (só os filhos que aparecem), e o
  // runner sairia sem os passos escondidos. Mesmo motivo do pendingExportId.
  const [exportHtmlId, setExportHtmlId] = useState<string | null>(null)
  const exportHtmlItem = useMemo(
    () => (exportHtmlId ? findNodeById(items, exportHtmlId) ?? null : null),
    [items, exportHtmlId]
  )
  // Sumiu da árvore com a janela aberta: o pedido morre junto (senão um
  // Ctrl+Z, que devolve o mesmo ID, reabriria a janela do nada).
  if (exportHtmlId && !exportHtmlItem) setExportHtmlId(null)

  // Pasta com o "Check variables" aberto. Só o ID, relido da árvore, pelo
  // mesmo motivo do exportHtmlId: o menu pode entregar a pasta podada pela
  // busca, e a checagem tem que ver todos os passos.
  const [checkVarsId, setCheckVarsId] = useState<string | null>(null)
  const checkVarsItem = useMemo(
    () => (checkVarsId ? findNodeById(items, checkVarsId) ?? null : null),
    [items, checkVarsId]
  )
  if (checkVarsId && !checkVarsItem) setCheckVarsId(null)
  const checkVarsRequests = useMemo(
    () => (checkVarsItem ? flattenRequests(checkVarsItem.item ?? []) : []),
    [checkVarsItem]
  )

  const [activeItem, setActiveItem] = useState<CollectionItem | null>(null)
  // Os itens arrastados juntos quando o arraste começa numa linha selecionada
  // (vazio = só o activeItem).
  const dragNodesRef = useRef<CollectionItem[]>([])
  const [curlDialogParentId, setCurlDialogParentId] = useState<string | null>(null)
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null)

  // Multi-seleção via Ctrl/Cmd+Click na árvore — usada pra copiar vários
  // itens de uma vez (de pastas/collections diferentes até) e colar em
  // outra collection depois.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    item: CollectionItem | null
    canPaste: boolean
  } | null>(null)

  // Id do item cujo menu "..." (TreeActionMenu) está aberto. Os dois menus
  // da árvore — este e o de clique direito acima — são componentes
  // independentes, sem nada em comum; sem isto, abrir um nunca fechava o
  // outro.
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null)
  // Vista em que o "..." abre: 'main' pelo mouse; Markers/descrição quando
  // quem abre é o atalho M / Shift+M (ver treeShortcuts).
  const [actionMenuView, setActionMenuView] = useState<ActionMenuView>('main')

  const handleActionMenuOpenChange = useCallback((itemId: string, open: boolean) => {
    if (open) {
      // O item do "..." passa a ser o item da árvore. O gatilho do Radix
      // cancela o pointerdown, então o onMouseDown da linha (que faz isso no
      // clique comum) não chega: sem isto, o foco ficava na linha clicada
      // antes, e um Delete/F2 depois do menu agia nela. A seleção segue a
      // regra do clique direito: dentro dela, preserva; fora, limpa.
      setFocusedId(itemId)
      selectionAnchorRef.current = itemId
      setSelectedIds(prev => (prev.has(itemId) || prev.size === 0 ? prev : new Set()))
      // O "..." vai abrir: o de clique direito não pode continuar na tela.
      setContextMenu(null)
      setActionMenuView('main')
      setOpenActionMenuId(itemId)
    } else {
      // Só fecha se for ESTE que estava aberto — evita a corrida em que o
      // onOpenChange(false) de um item antigo chega depois do onOpenChange
      // (true) de um novo e apaga o que acabou de abrir.
      setOpenActionMenuId(prev => (prev === itemId ? null : prev))
    }
  }, [])

  // De onde o Shift+Click / Shift+seta conta o intervalo: o último item
  // escolhido com Ctrl+Click ou clique comum.
  const selectionAnchorRef = useRef<string | null>(null)
  // Linhas visíveis atuais, pros handlers estáveis abaixo (flatRows vem
  // depois no corpo do componente).
  const visibleIdsRef = useRef<Array<{ id: string }>>([])

  const handleRangeSelect = useCallback((id: string) => {
    const range = rangeIds(visibleIdsRef.current, selectionAnchorRef.current, id)
    if (range.length === 0) return
    selectionAnchorRef.current ??= id
    setSelectedIds(new Set(range))
  }, [])

  const handleToggleSelect = useCallback((id: string) => {
    selectionAnchorRef.current = id
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleClearSelection = useCallback(() => {
    setSelectedIds(prev => (prev.size > 0 ? new Set() : prev))
  }, [])

  // Esc limpa a seleção múltipla (Ctrl/Cmd+Click) — só registra o listener
  // enquanto há algo selecionado, pra não interferir com outros usos de Esc
  // (fechar popovers, etc.) no resto do app.
  //
  // Com um menu ou a confirmação de exclusão aberta, o Esc é DELES: fechar o
  // menu de clique direito (ou cancelar o "Delete 3 items") com Esc também
  // apagava a seleção em que eles iam agir.
  const escOwnedElsewhere = !!contextMenu || !!openActionMenuId
  useEffect(() => {
    if (selectedIds.size === 0 || escOwnedElsewhere) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      handleClearSelection()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [selectedIds.size, escOwnedElsewhere, handleClearSelection])

  const handleRowContextMenu = useCallback((e: React.MouseEvent, item: CollectionItem) => {
    e.preventDefault()
    e.stopPropagation()

    // O clique direito não pinta a linha: ela fica igual ao que o clique
    // esquerdo deixa. Quem diz em quem o menu manda é o próprio alvo do
    // clique, via o fallback do deleteTargets/copyItems.
    //
    // Só a seleção que JÁ existe importa: clicar dentro dela preserva (o
    // menu age sobre as N linhas); clicar fora dela limpa, senão o menu
    // mostraria "Delete (3)" para uma linha que não é nenhuma das três.
    setSelectedIds(prev => {
      if (prev.has(item.id)) return prev
      return prev.size === 0 ? prev : new Set()
    })
    // O de clique direito vai abrir: fecha o "..." que porventura esteja
    // aberto em outra linha — mesma regra do sentido contrário, em
    // handleActionMenuOpenChange.
    setOpenActionMenuId(null)
    setContextMenu({ x: e.clientX, y: e.clientY, item, canPaste: hasClipboardItems() })
  }, [])

  const handleBackgroundContextMenu = useCallback((e: React.MouseEvent) => {
    // Só dispara quando o clique é realmente no espaço vazio (não veio de
    // uma linha da árvore, que já dá stopPropagation no próprio handler).
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    // Escolhendo uma pasta, a árvore não se edita (como no clique na linha).
    if (folderPickMode) return
    setOpenActionMenuId(null)
    setContextMenu({ x: e.clientX, y: e.clientY, item: null, canPaste: hasClipboardItems() })
  }, [folderPickMode])

  // Copia os itens selecionados (Ctrl/Cmd+Click) — ou, sem seleção, o
  // `fallbackId` (linha com foco de teclado). Retorna quantos copiou.
  const copyItems = useCallback((fallbackId?: string | null): number => {
    const ids = selectedIds.size > 0 ? Array.from(selectedIds) : fallbackId ? [fallbackId] : []
    // Na ordem da árvore e sem o que já vem dentro de outro escolhido: uma
    // pasta e um filho dela selecionados colavam o filho duas vezes.
    const nodes = topLevelInTreeOrder(items, ids)
    if (nodes.length === 0) return 0
    copyItemsToClipboard(nodes)
    setCutIds(prev => (prev.size === 0 ? prev : new Set()))
    return nodes.length
  }, [items, selectedIds])

  // Recortar (Ctrl+X): o próximo colar MOVE estes itens (ver pasteCut). As
  // linhas recortadas ficam esmaecidas até lá.
  const [cutIds, setCutIds] = useState<ReadonlySet<string>>(() =>
    typeof window === 'undefined' ? new Set() : new Set(getCutIds())
  )
  const cutItems = useCallback((fallbackId?: string | null): number => {
    const ids = selectedIds.size > 0 ? Array.from(selectedIds) : fallbackId ? [fallbackId] : []
    const nodes = topLevelInTreeOrder(items, ids)
    if (nodes.length === 0) return 0
    cutItemsToClipboard(nodes)
    setCutIds(new Set(nodes.map(n => n.id)))
    toast.success(`${nodes.length} item${nodes.length === 1 ? '' : 's'} cut. Paste to move.`)
    return nodes.length
  }, [items, selectedIds])
  // Esc na árvore (ver handleTreeKeyDown).
  const cancelCut = useCallback(() => {
    clearClipboard()
    setCutIds(new Set())
  }, [setCutIds])

  // Itens recém-colados (cópias ou recorte), à espera de serem revelados e
  // focados (ver o tratamento logo depois do afterCreate, mais abaixo).
  // Sem `parentId`, o pai é procurado na hora (o que o Ctrl+Z devolveu).
  const [pasted, setPasted] = useState<{ parentId?: string | null; ids: string[] } | null>(null)

  // Desfazer o que CRIOU itens (novo, duplicar, colar) tira eles da árvore —
  // a não ser que tenham sido editados depois: a edição iria junto, sem volta.
  const recordCreated = useCallback((
    verb: string,
    ids: string[],
    focusAfter: string | null,
    what = ids.length === 1 ? 'an item' : `${ids.length} items`
  ) => {
    const created = new Map(ids.map(id => [id, findNodeById(itemsRef.current, id) ?? null]))
    const label = `${verb} ${what}`
    // Como estavam ao serem desfeitos: é o que o refazer devolve.
    let removed: RemovedEntry[] = []
    recordUndo(label, () => {
      const now = itemsRef.current
      const present = ids.filter(id => findNodeById(now, id))
      if (present.some(id => JSON.stringify(findNodeById(now, id)) !== JSON.stringify(created.get(id)))) {
        toast.warning(`Not undone: ${label.toLowerCase()}, but it was edited since. Delete it if you don't want it.`)
        return null
      }
      removed = captureRemoval(now, present)
      onUpdateItems(present.reduce((acc, id) => removeNode(acc, id), now))
      setFocusedId(focusAfter ?? focusAfterRemoval(now, present))
      return []
    }, () => (applyUndo(now => restoreRemoved(now, removed), removed, 'redo') ? removed.map(r => r.node.id) : null), { created })
  }, [onUpdateItems, recordUndo, applyUndo])

  // Grava uma edição de campos (marcadores, nota, descrição) com desfazer. Só
  // volta o que continua como a edição deixou: o que mudou depois fica.
  const updateFieldsWithUndo = useCallback((
    label: string,
    next: CollectionItem[],
    ids: string[],
    fields: Array<'markers' | 'markerNotes' | 'description'>,
    also?: { undo: () => void; redo: () => void }
  ) => {
    if (next === items) return
    const read = (tree: CollectionItem[], id: string) => {
      const node = findNodeById(tree, id)
      return Object.fromEntries(fields.map(f => [f, node?.[f]])) as Partial<CollectionItem>
    }
    const edits = ids
      .map(id => ({ id, before: read(items, id), after: read(next, id) }))
      .filter(edit => JSON.stringify(edit.before) !== JSON.stringify(edit.after))
    onUpdateItems(next)
    if (edits.length === 0 && !also) return
    const swap = (from: 'before' | 'after', to: 'before' | 'after') => {
      const now = itemsRef.current
      const back = edits.filter(edit => JSON.stringify(read(now, edit.id)) === JSON.stringify(edit[from]))
      if (back.length === 0 && edits.length > 0) {
        toast.warning(`Not ${to === 'before' ? 'undone' : 'redone'}: ${label}. It was changed again or deleted.`)
        return null
      }
      onUpdateItems(back.reduce((tree, edit) => restoreFields(tree, edit.id, edit[to]), now))
      also?.[to === 'before' ? 'undo' : 'redo']()
      return back.length === 1 ? [back[0].id] : []
    }
    recordUndo(label, () => swap('after', 'before'), () => swap('before', 'after'))
  }, [items, onUpdateItems, recordUndo])

  // Favoritar também muda o item de lugar: o desfazer devolve a estrela e a
  // posição.
  const toggleStarWithUndo = useCallback((id: string) => {
    const next = toggleStarNode(items, id)
    const stateIn = (tree: CollectionItem[]) => {
      const node = findNodeById(tree, id)
      const at = positionOf(tree, id)
      return node && at ? { at, starred: node.starred, starredAfterId: node.starredAfterId } : null
    }
    const before = stateIn(items)
    const after = stateIn(next)
    if (!before || !after) return
    const name = findNodeById(items, id)?.name
    onUpdateItems(next)
    const put = (state: typeof before, verb: 'undone' | 'redone') => {
      const now = itemsRef.current
      const current = findNodeById(now, id)
      if (!current || !!current.starred === !!state.starred) {
        toast.warning(`Not ${verb}: "${name}" was changed again or deleted.`)
        return null
      }
      // Levado pra outra pasta depois: só a estrela volta.
      const placed = positionOf(now, id)?.parentId === state.at.parentId ? restorePosition(now, id, state.at) : now
      onUpdateItems(restoreFields(placed, id, { starred: state.starred, starredAfterId: state.starredAfterId }))
      return [id]
    }
    recordUndo(
      before.starred ? `Removed "${name}" from Favorites` : `Added "${name}" to Favorites`,
      () => put(before, 'undone'),
      () => put(after, 'redone')
    )
  }, [items, onUpdateItems, recordUndo])

  // Colar de um recorte: move os originais em vez de copiar. null = não há
  // recorte valendo (nada recortado, ou os originais não estão nesta
  // árvore — aí o colar segue como cópia, do que ficou no clipboard).
  const pasteCut = useCallback((into: string | null, place: (ids: string[]) => CollectionItem[]): boolean | null => {
    const present = getCutIds().filter(id => findNodeById(items, id))
    if (present.length === 0) {
      clearCut()
      setCutIds(prev => (prev.size === 0 ? prev : new Set()))
      return null
    }
    const next = place(present)
    const outcome = moveGroupWithUndo(present, next)
    if (outcome === 'refused') {
      const intoItself = into !== null && present.some(id => {
        const node = findNodeById(items, id)
        return !!node && isDescendantOf(node, into)
      })
      toast.error(
        intoItself
          ? "Can't move a folder into itself. Select another folder to paste."
          : "Can't move here. Collections only hold folders, and requests can't go inside a request."
      )
      return false
    }
    // Colado onde já estava: nada mudou, e o recorte continua valendo pra
    // ser colado em outro lugar.
    if (outcome === 'unchanged') return true
    // Recorte é de uso único, como no Explorer: depois de colado o
    // clipboard esvazia. Antes só o recorte saía e as CÓPIAS guardadas
    // ficavam — o Ctrl+V seguinte colava duplicatas do que foi movido.
    clearClipboard()
    setCutIds(new Set())
    // Não coube no destino = acabou fora do pai onde os outros caíram. "Não
    // mudou de lugar" não serve: colar acima de um item que já está ali
    // deixa ele parado, e ele está no destino.
    const moved = movedIds(items, next, present)
    const destination = positionOf(next, moved[0])?.parentId
    // Como nas cópias: numa pasta fechada, o colar não dava sinal de onde
    // os itens foram parar.
    setPasted({ parentId: destination ?? null, ids: moved })
    const left = present.filter(id => positionOf(next, id)?.parentId !== destination).length
    if (left > 0) toast.warning(`${left} item${left === 1 ? '' : 's'} couldn't go there and stayed where ${left === 1 ? 'it was' : 'they were'}.`)
    return true
  }, [items, moveGroupWithUndo])

  // Reordenar pelo menu de contexto. O que pode ser feito é calculado na
  // abertura do menu, pra que as entradas impossíveis nasçam desabilitadas em
  // vez de não fazer nada ao serem clicadas.
  //
  // `shown` é a árvore da tela: com busca ou marcador, subir/descer passa o
  // vizinho VISÍVEL (ver o comentário de "Mover pelo menu" em tree.utils).
  const buildMoveActions = useCallback((id: string, shown: CollectionItem[]) => ({
    // canMoveUp/canMoveDown servem tanto pro passo único quanto pro pulo
    // direto (ver moveToFirst/moveToLast): a condição de habilitar é a
    // mesma, "não está já na ponta" — só o destino do pulo muda.
    canUp: canMoveUp(items, id, shown),
    canDown: canMoveDown(items, id, shown),
    canOut: canMoveOut(items, id),
    onUp: () => moveWithUndo(id, moveUp(items, id, shown)),
    onDown: () => moveWithUndo(id, moveDown(items, id, shown)),
    onToFirst: () => moveWithUndo(id, moveToFirst(items, id, shown)),
    onToLast: () => moveWithUndo(id, moveToLast(items, id, shown)),
    onOut: () => moveWithUndo(id, moveOut(items, id)),
  }), [items, moveWithUndo])

  /**
   * Renumera os filhos diretos da pasta: "01 - ", "02 - ".
   *
   * Oferece desfazer no toast em vez de pedir confirmação antes: são muitos
   * renomes de uma vez, o app não tem undo, e perguntar antes atrasaria a
   * ação comum para proteger do caso raro. Com o desfazer ali, o caso raro
   * custa um clique.
   */
  const handleNumberChildren = useCallback((folderId: string) => {
    const { items: next, previous } = numberFolderChildren(items, folderId)
    if (previous.length === 0) {
      toast.info('Already numbered.')
      return
    }

    onUpdateItems(next)
    // As abas abertas acompanham, como num rename: com o nome antigo, o Save
    // delas gravava ele de volta e desfazia a numeração.
    const numbered = new Map(previous.map(({ id }) => [id, findNodeById(next, id)?.name ?? '']))
    numbered.forEach((name, id) => onRename?.(id, name))
    const original = new Map(previous.map(({ id, name }) => [id, name]))
    // Sobre a árvore de AGORA, como os outros Undo: a de antes de numerar
    // apagaria o que foi editado depois. Quem foi renomeado nesse meio-tempo
    // fica com o nome novo.
    const swapNames = (from: Map<string, string>, to: Map<string, string>) => {
      const now = itemsRef.current
      const back = [...to]
        .filter(([id]) => findNodeById(now, id)?.name === from.get(id))
        .map(([id, name]) => ({ id, name }))
      onUpdateItems(restoreNames(now, back))
      back.forEach(({ id, name }) => onRename?.(id, name))
      return []
    }
    const entry = recordUndo(
      `Numbered ${previous.length} item${previous.length === 1 ? '' : 's'}`,
      () => swapNames(numbered, original),
      () => swapNames(original, numbered)
    )
    entry.toastId = toast.success(`${entry.label}.`, { action: undoAction(entry), duration: 8000 })
  }, [items, onUpdateItems, undoAction, recordUndo, onRename])

  /**
   * O que a ação de apagar atinge: a seleção, ou o item clicado quando não
   * há seleção.
   *
   * Mesma regra da tecla Delete — eram dois caminhos para o mesmo gesto, e
   * duas regras divergiriam.
   */
  const deleteTargets = useCallback((fallback: CollectionItem | null): CollectionItem[] => {
    // Sem o que está dentro de outro selecionado: some junto com ele, e
    // contado à parte dava "Delete 2 items" pra uma pasta e um filho dela.
    if (selectedIds.size > 0) return topLevelInTreeOrder(items, selectedIds)
    return fallback ? [fallback] : []
  }, [selectedIds, items])

  // O que o menu mostra em "Copy (N)" / "Delete (N)": o mesmo que as ações
  // vão atingir.
  const selectionCount = useMemo(
    () => (selectedIds.size > 0 ? topLevelInTreeOrder(items, selectedIds).length : 0),
    [selectedIds, items]
  )

  /*
   * ============================================================
   * MARCADORES
   * ============================================================
   */
  const markerCatalog = useMemo(() => markers ?? [], [markers])
  const markerCatalogRef = useRef(markerCatalog)
  useEffect(() => {
    markerCatalogRef.current = markerCatalog
  }, [markerCatalog])

  const markerMap = useMemo(
    () => new Map(markerCatalog.map(m => [m.id, { name: m.name, color: m.color }])),
    [markerCatalog]
  )

  // Marcar mora só no menu "…" (TreeActionMenu) agora — um menu por LINHA,
  // então o alvo é sempre o próprio item dessa linha, nunca uma seleção.
  // Isso simplificou o que era "alguns dos selecionados têm" (estado
  // 'partial'): aqui só existe 'on' ou ausente.
  const handleToggleMarker = useCallback(
    (itemId: string, markerId: string) => {
      updateFieldsWithUndo(
        `Changed the markers of "${findNodeById(items, itemId)?.name ?? 'item'}"`,
        toggleMarker(items, [itemId], markerId), [itemId], ['markers', 'markerNotes']
      )
    },
    [items, updateFieldsWithUndo]
  )

  // Cria e já aplica, no mesmo gesto. Nome repetido reaproveita o marcador
  // existente (createMarker devolve o que já havia), então digitar "flaky"
  // de novo marca com o "flaky" do time em vez de criar um segundo.
  const handleCreateMarker = useCallback(
    (itemId: string, name: string, color?: string) => {
      if (!onMarkersChange) return
      let result
      try {
        result = createMarker(markerCatalog, name, { color })
      } catch {
        return
      }
      if (!result.existed) onMarkersChange(result.catalog)
      updateFieldsWithUndo(
        `Changed the markers of "${findNodeById(items, itemId)?.name ?? 'item'}"`,
        applyMarker(items, [itemId], result.marker.id), [itemId], ['markers', 'markerNotes']
      )
    },
    [markerCatalog, onMarkersChange, items, updateFieldsWithUndo]
  )

  const handleRecolorMarker = useCallback(
    (markerId: string, color: string) => {
      onMarkersChange?.(recolorMarker(markerCatalog, markerId, color))
    },
    [markerCatalog, onMarkersChange]
  )

  // Marcadores escolhidos na barra de filtro. Só ids — o catálogo pode mudar
  // (um marcador apagado por um colega chega no pull), e guardar o objeto
  // deixaria o filtro preso numa cor/nome que já não existe.
  const [filterMarkerIds, setFilterMarkerIds] = useState<string[]>([])

  const toggleFilterMarker = useCallback((markerId: string) => {
    // Zera os "revelados" só ao LIGAR o primeiro filtro: item criado ou
    // renomeado ANTES do filtro ficava na lista sem ter o marcador. Fazer
    // isso em QUALQUER troca (somar/tirar marcador já filtrando) apagava o
    // que acabou de ser colado/revelado sob o filtro que já estava ligado.
    if (filterMarkerIds.length === 0) setSearch(search)
    setFilterMarkerIds(prev =>
      prev.includes(markerId) ? prev.filter(id => id !== markerId) : [...prev, markerId]
    )
  }, [search, setSearch, filterMarkerIds])

  // Marcador que sumiu do catálogo não pode continuar filtrando a árvore em
  // silêncio: sem isto o usuário veria a árvore recortada sem nenhum chip
  // aceso explicando por quê.
  const activeFilterIds = useMemo(
    () => filterMarkerIds.filter(id => markerMap.has(id)),
    [filterMarkerIds, markerMap]
  )

  // "Changed": só o que ainda não foi enviado ao GitHub. Sem nada pendente
  // (tudo enviado) o filtro se desliga de vez — senão a árvore ficaria vazia
  // sem chip aceso, ou se recortaria sozinha na próxima edição.
  const hasPending = (pendingPushIds?.size ?? 0) > 0
  const [changedOnly, setChangedOnly] = useState(false)
  if (changedOnly && !hasPending) setChangedOnly(false)
  const toggleChangedOnly = () => {
    // Zera os "revelados" (itens criados ou focados antes): eles ficariam na
    // lista de alterados sem ter mudado.
    setSearch(search)
    setChangedOnly(on => !on)
  }

  // Só os marcadores em uso aparecem na barra: um catálogo de 20 com 3 em
  // uso viraria uma parede de chips que não filtram nada.
  const filterBarMarkers = useMemo(() => {
    const counts = markerCounts(items)
    return markerCatalog.filter(m => (counts.get(m.id) ?? 0) > 0 || activeFilterIds.includes(m.id))
  }, [markerCatalog, items, activeFilterIds])

  // Docs de uma pasta (diálogo) — request vai pra aba Docs dela.
  const [docsFolderId, setDocsFolderId] = useState<string | null>(null)
  const handleOpenDocs = useCallback(
    (item: CollectionItem) => {
      if (item.type === 'folder') setDocsFolderId(item.id)
      else onOpenRequestDocs?.(item)
    },
    [onOpenRequestDocs]
  )

  const handleSaveDescription = useCallback(
    (nodeId: string, text: string) => {
      updateFieldsWithUndo(
        `Edited the docs of "${findNodeById(items, nodeId)?.name ?? 'item'}"`,
        setDescription(items, nodeId, text), [nodeId], ['description']
      )
    },
    [items, updateFieldsWithUndo]
  )

  // Requests da pasta clicada, recursivo. Calculado na abertura do menu pra
  // que o número já apareça no rótulo, antes do clique. Com busca ou filtro
  // de marcador, o menu recebe a cópia podada: vale a pasta inteira, como no
  // Export e no Load Test.
  const contextOpenAll = useMemo(() => {
    const shown = contextMenu?.item
    if (shown?.type !== 'folder') return []
    const folder = findNodeById(items, shown.id) ?? shown
    return collectRequests(folder.item ?? [])
  }, [contextMenu, items])

  const [managingMarkers, setManagingMarkers] = useState(false)

  // Marca aberta pelo clique no quadradinho da linha: o par (item, marcador)
  // mais a posição, porque o popover nasce colado no quadradinho clicado.
  const [openMarker, setOpenMarker] = useState<{
    itemId: string
    itemName: string
    markerId: string
    x: number
    y: number
  } | null>(null)

  const handleMarkerClick = useCallback(
    (node: CollectionItem, markerId: string, x: number, y: number) => {
      setOpenMarker({ itemId: node.id, itemName: node.name, markerId, x, y })
    },
    []
  )

  const handleSaveMarkerNote = useCallback(
    (nodeId: string, markerId: string, text: string) => {
      updateFieldsWithUndo(
        `Edited a marker note of "${findNodeById(items, nodeId)?.name ?? 'item'}"`,
        setMarkerNote(items, nodeId, markerId, text), [nodeId], ['markers', 'markerNotes']
      )
    },
    [items, updateFieldsWithUndo]
  )

  const handleRemoveMarkerHere = useCallback(
    (nodeId: string, markerId: string) => {
      updateFieldsWithUndo(
        `Changed the markers of "${findNodeById(items, nodeId)?.name ?? 'item'}"`,
        removeMarker(items, [nodeId], markerId), [nodeId], ['markers', 'markerNotes']
      )
      setOpenMarker(null)
    },
    [items, updateFieldsWithUndo]
  )

  const markerUsage = useMemo(() => markerCounts(items), [items])

  // Apagar do catálogo tem que tirar da árvore junto: deixar o id nos nós
  // viraria uma marca invisível, que nenhum filtro alcança e nenhuma tela
  // mostra — e que voltaria a aparecer se alguém criasse outro marcador
  // reaproveitando o id.
  const handleDeleteMarker = useCallback(
    (markerId: string) => {
      const marker = markerCatalog.find(m => m.id === markerId)
      const next = purgeMarker(items, markerId)
      // O desfazer devolve o marcador ao catálogo junto com as marcas: sem
      // ele, elas voltariam invisíveis.
      const catalog = {
        undo: () => {
          const now = markerCatalogRef.current
          if (marker && !now.some(m => m.id === markerId)) onMarkersChange?.([...now, marker])
        },
        redo: () => onMarkersChange?.(markerCatalogRef.current.filter(m => m.id !== markerId)),
      }
      updateFieldsWithUndo(
        `Deleted the marker "${marker?.name ?? ''}"`,
        next === items ? [...items] : next, [...collectAllIds(items)], ['markers', 'markerNotes'], catalog
      )
      setFilterMarkerIds(prev => prev.filter(id => id !== markerId))
    },
    [items, markerCatalog, onMarkersChange, updateFieldsWithUndo]
  )

  // Alvos do delete do menu de contexto. Fixados aqui porque o menu lê isso
  // duas vezes (o rótulo da confirmação e a ação), e a seleção não muda
  // enquanto ele está aberto.
  const contextDeleteTargets = useMemo(
    () => (contextMenu ? deleteTargets(contextMenu.item) : []),
    [contextMenu, deleteTargets]
  )

  // Copia pelo menu: a seleção, ou a linha clicada quando não há seleção.
  // O toast é o único retorno — o clique direito não acende mais a linha,
  // então sem ele a cópia não dá sinal nenhum de que aconteceu.
  const handleCopySelected = useCallback((fallbackId?: string | null) => {
    const count = copyItems(fallbackId)
    if (count > 0) toast.success(`${count} item${count === 1 ? '' : 's'} copied`)
  }, [copyItems])

  // Cola o clipboard da árvore: numa pasta -> dentro dela; num request ->
  // como irmão (mesmo pai, ou raiz); sem alvo -> na raiz.
  const pasteInto =useCallback((target: CollectionItem | null): boolean => {
    const clipboardItems = getClipboardItems()
    if (clipboardItems.length === 0) return false
    // Sobre um example, "o pai" é a request dona — colar requests ali as
    // punha entre os examples (ver resolvePasteParent).
    const parentId = resolvePasteParent(items, target, clipboardItems)
    if (pasteCut(parentId, ids => moveNodesInto(items, ids, parentId)) !== null) return true
    const fits = countPlaceable(items, parentId, clipboardItems)
    if (fits > 0) {
      const ids = actions.pasteItems(parentId, clipboardItems)
      if (ids.length > 0) {
        recordCreated('Pasted', ids, target?.id ?? null)
        setPasted({ parentId, ids })
      }
    }
    reportPasteSkips(clipboardItems.length, fits, parentId === null)
    return true
  }, [items, actions, pasteCut, recordCreated])

  const handlePaste = useCallback(() => {
    if (!contextMenu) return
    pasteInto(contextMenu.item)
  }, [contextMenu, pasteInto])

  // Cola como irmão de `target`, logo antes ou logo depois dele — em vez de
  // sempre no fim da lista do pai (que é o que pasteInto faz pra requests).
  // Só faz sentido com um alvo de verdade: sem ele não há "ao lado de quem".
  const pasteBeside = useCallback((target: CollectionItem, position: 'before' | 'after'): boolean => {
    const clipboardItems = getClipboardItems()
    if (clipboardItems.length === 0) return false
    // Requests coladas "ao lado" de um example vão pro lado da request dona:
    // ao lado do example seria dentro da request.
    let anchorId = target.id
    if (target.type === 'example' && !clipboardItems.every(n => n.type === 'example')) {
      anchorId = findParentId(items, target.id) ?? target.id
    }
    const parentId = findParentId(items, anchorId)
    if (parentId === undefined) return false
    if (pasteCut(parentId, ids => moveNodes(items, ids, anchorId, position)) !== null) return true
    const fits = countPlaceable(items, parentId, clipboardItems)
    if (fits > 0) {
      const ids = actions.pasteItemsBeside(anchorId, clipboardItems, position)
      if (ids.length > 0) {
        recordCreated('Pasted', ids, target.id)
        setPasted({ parentId, ids })
      }
    }
    reportPasteSkips(clipboardItems.length, fits, parentId === null)
    return true
  }, [items, actions, pasteCut, recordCreated])

  const handlePasteBeside = useCallback((position: 'before' | 'after') => {
    if (!contextMenu?.item) return
    pasteBeside(contextMenu.item, position)
  }, [contextMenu, pasteBeside])

  // Posição Y real do ponteiro durante o drag — mais preciso que o centro do
  // elemento "fantasma" arrastado (que fica deslocado do cursor dependendo
  // de onde dentro da linha o usuário agarrou pra arrastar). Isso deixa o
  // cálculo de "antes/depois/dentro" fiel ao que o usuário está vendo.
  const pointerYRef = useRef<number | null>(null)
  // X do ponteiro e X onde o arraste começou — a diferença entre os dois é o
  // que define quantos níveis o item sobe (ver OUTDENT_STEP).
  const pointerXRef = useRef<number | null>(null)
  const dragStartXRef = useRef<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!activeItem) return
    const onPointerMove = (e: PointerEvent) => {
      pointerYRef.current = e.clientY
      pointerXRef.current = e.clientX
      updateDropIndicator()
    }
    window.addEventListener('pointermove', onPointerMove)
    return () => window.removeEventListener('pointermove', onPointerMove)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem])

  const envMap = useMemo(
    () =>
      buildEnvMap(activeEnv?.values) as Record<string, string>,
    [activeEnv]
  )

  const copyText = useCallback(async (text: string, label: string) => {
    if (!text) {
      toast.info(`This request has no ${label} yet`)
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error(`Couldn't copy ${label}`)
    }
  }, [])

  // Achados de credencial literal (JWT, Bearer...) antes de um Export —
  // avisa e deixa escolher, em vez de simplesmente incluir no arquivo
  // (ver scanTree/secretScan.ts). `null` = nenhum export pendente.
  //
  // Guarda só o ID: o item é relido da árvore a cada render, e o diálogo
  // refaz a varredura em cima dele — corrigir uma request com o diálogo
  // aberto tira o achado da lista na hora (ver ExportSecretsDialog).
  const [pendingExportId, setPendingExportId] = useState<string | null>(null)
  const pendingExportItem = useMemo(
    () => (pendingExportId ? findNodeById(items, pendingExportId) ?? null : null),
    [items, pendingExportId]
  )
  const closeExportSecrets = useCallback(() => setPendingExportId(null), [])
  // O item sumiu da árvore com o diálogo aberto (apagado, pull do GitHub):
  // o diálogo fecha e o pedido morre junto. Sem isto o ID ficava guardado e
  // um Ctrl+Z (que devolve o mesmo ID) reabria o diálogo do nada.
  if (pendingExportId && !pendingExportItem) setPendingExportId(null)

  // Antes de escrever o arquivo, checa por credencial literal (header,
  // auth, resposta salva) — exportar sem avisar é o jeito mais fácil de
  // mandar um JWT/Bearer de verdade pra quem importar. Sem achado, segue
  // direto pro export de sempre.
  //
  // Precisa ser um useCallback À PARTE, referenciado por nome dentro de
  // actionsWithImport (não um closure escrito ali dentro): um closure
  // inline chamando setPendingExportSecrets direto no objeto fazia o React
  // Compiler desistir de memoizar uma dúzia de outros callbacks do
  // componente, sem relação nenhuma com isto — confirmado comparando o lint
  // com/sem essa única mudança.
  // Grava e diz o resultado: sucesso, falha ao gravar, gRPC que ficaram de
  // fora. Os dois caminhos (direto e "Export anyway") passam por aqui.
  const runExport = useCallback(async (item: CollectionItem) => {
    try {
      const result = await actions.export(item)
      if (!result.saved) return
      toast.success(`"${item.name}" exported`, {
        description: result.skippedGrpc > 0
          ? `${result.skippedGrpc} gRPC request${result.skippedGrpc === 1 ? ' was' : 's were'} left out: the Postman format has no gRPC.`
          : undefined,
      })
    } catch (e) {
      toast.error(`Could not export "${item.name}"`, { description: (e as Error)?.message ?? String(e) })
    }
  }, [actions])

  const exportWithSecretCheck = useCallback(async (shown: CollectionItem) => {
    // Com busca ou filtro de marcador ativo, a árvore desenha CÓPIAS podadas
    // das pastas (só os filhos que casam) — e é essa cópia que o menu passa.
    // Exportar a cópia gravava uma coleção pela metade, e a varredura não
    // via os segredos dos filhos escondidos. Vale sempre o item inteiro.
    const item = findNodeById(items, shown.id) ?? shown
    if (scanTree([item]).length > 0) {
      setPendingExportId(item.id)
      return
    }
    await runExport(item)
  }, [items, runExport])

  // Do diálogo: exporta o item como está AGORA (relido da árvore), não o de
  // quando o export foi pedido — senão o que foi corrigido com o diálogo
  // aberto sairia com o valor antigo.
  const exportDespiteSecrets = useCallback((item: CollectionItem) => {
    setPendingExportId(null)
    void runExport(item)
  }, [runExport])

  // Esvazia cada achado (mesma ação 'clear' do Settings → Security) antes de
  // exportar — sem criar variável nem mexer no environment, só pra zerar o
  // arquivo que vai sair.
  const exportWithoutSecrets = useCallback((shown: CollectionItem) => {
    const item = findNodeById(items, shown.id) ?? shown
    const decisions = scanTree([item]).map(finding => ({ finding, action: { type: 'clear' as const } }))
    const { roots } = applySecretActions([item], decisions)
    setPendingExportId(null)
    void runExport(clearOAuth2ClientIds(roots)[0])
  }, [items, runExport])

  // "Export as HTML runner": o flow vira um .html que roda os passos no
  // navegador (lib/flowHtml). Primeiro abre a janela de escolhas
  // (environments, segredos — ExportFlowHtmlDialog); o export roda no OK.
  // useCallback à parte pelo mesmo motivo do exportWithSecretCheck acima.
  const exportFlowAsHtml = useCallback(async (item: CollectionItem) => {
    setExportHtmlId(item.id)
  }, [])

  const runExportFlowHtml = useCallback(async (item: CollectionItem, choice: ExportFlowHtmlChoice) => {
    setExportHtmlId(null)
    const pathOf = (list: CollectionItem[], trail: string[]): string[] | null => {
      for (const node of list) {
        const here = [...trail, node.name]
        if (node.id === item.id) return here
        const inner = node.item ? pathOf(node.item, here) : null
        if (inner) return inner
      }
      return null
    }
    try {
      const { exportFlowHtml } = await import('@/lib/flowHtml/exportFlowHtml')
      const result = await exportFlowHtml(item, { path: pathOf(items, []) ?? [item.name], ...choice })
      if (!result.saved) return
      toast.success(`"${item.name}" exported as ${choice.format === 'har' ? 'HAR' : 'an HTML runner'}`, {
        description:
          `${result.steps} step(s), ${result.environments} environment(s).` +
          (result.secrets === 0
            ? ''
            : result.secretsIncluded
            ? ` It contains ${result.secrets} secret value(s) — share it only within the team.`
            : ` ${result.secrets} secret value(s) were left out — whoever opens it pastes them in.`),
      })
    } catch (e) {
      toast.error('Could not export the flow', { description: (e as Error)?.message ?? String(e) })
    }
  }, [items])

  const openManageMarkers = useCallback(() => setManagingMarkers(true), [])

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  )

  const uniqueFilteredItems = useMemo(() => {
    // Marcador DEPOIS da busca: os dois recortam, e encadear deixa "@flaky
    // + quote" significar o óbvio — entre os marcados, os que casam com a
    // busca. A ordem inversa daria o mesmo conjunto, mas a busca é a que o
    // usuário digitou por último e recortar primeiro por ela é mais barato.
    const byChange = changedOnly
      ? filterTreeByChanged(filteredItems, pendingPushIds, pendingChanges, revealIds)
      : filteredItems
    const byMarker = filterTreeByMarkers(byChange, activeFilterIds, 'any', revealIds)
    const seen = new Set<string>()
    const deduped = byMarker.filter((item) => {
      if (!item.id || seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    // A árvore mostra exatamente a ordem guardada no estado. Antes, itens que
    // continham uma pasta favoritada eram ancorados no topo na hora de
    // desenhar, o que desfazia silenciosamente qualquer drag-and-drop: com
    // "Order" favoritada, nada conseguia ficar acima de "Barramento B2B -
    // Dev". As favoritas continuam acessíveis pelo dropdown de Favorites.
    return deduped
  }, [filteredItems, activeFilterIds, revealIds, changedOnly, pendingPushIds, pendingChanges])

  const rootIds = useMemo(() => {
    return uniqueFilteredItems.map((item) => item.id)
  }, [uniqueFilteredItems])

  /*
   * ============================================================
   * ABERTO / FECHADO
   * ============================================================
   * Fora da busca: `expandedIds`, persistido no localStorage.
   * Durante a busca: tudo que tem resultado fica aberto (antes os achados
   * ficavam escondidos dentro de pastas fechadas); o usuário ainda pode
   * fechar pastas, e isso vale só enquanto a busca não muda — não mexe no
   * estado salvo de fora da busca.
   */
  const [expandedIds, setExpandedIds] = useState<Set<string>>(loadExpandedIds)
  const [searchCollapsedIds, setSearchCollapsedIds] = useState<Set<string>>(new Set())
  const searchTokens = useMemo(() => parseTreeQuery(search), [search])
  // Filtrar por marcador tambem abre as pastas: o resultado costuma estar
  // tres niveis abaixo, e deixar tudo fechado esconde justamente o que o
  // filtro acabou de encontrar.
  const isSearching = searchTokens.length > 0 || activeFilterIds.length > 0 || changedOnly

  useEffect(() => {
    setSearchCollapsedIds(new Set())
  }, [search, activeFilterIds, changedOnly])

  // Descarta pastas que sumiram da árvore (apagadas aqui ou num pull). A poda
  // compara a árvore anterior com a nova em vez de "o que não está na atual":
  // a atual é só a do workspace aberto, e aquela regra apagava do disco as
  // pastas abertas de todos os outros workspaces (ver pruneExpandedIds).
  const prevItemsRef = useRef(items)
  useEffect(() => {
    const prev = prevItemsRef.current
    prevItemsRef.current = items
    if (prev === items) return
    setExpandedIds(current => pruneExpandedIds(current, prev, items))
  }, [items])

  useEffect(() => {
    try {
      // Os mais recentes ficam (Set guarda a ordem de inserção): ids de itens
      // apagados por fora do app não podem fazer isto crescer sem limite.
      const ids = Array.from(expandedIds).slice(-MAX_PERSISTED_EXPANDED)
      localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(ids))
    } catch {}
  }, [expandedIds])

  const searchExpandableIds = useMemo(
    () => (isSearching ? collectExpandableIds(uniqueFilteredItems) : new Set<string>()),
    [isSearching, uniqueFilteredItems]
  )

  const effectiveExpandedIds = useMemo(() => {
    if (!isSearching) return expandedIds
    return new Set(Array.from(searchExpandableIds).filter(id => !searchCollapsedIds.has(id)))
  }, [isSearching, expandedIds, searchExpandableIds, searchCollapsedIds])

  const setExpanded = useCallback((id: string, open: boolean) => {
    const apply = (prev: Set<string>, add: boolean) => {
      if (prev.has(id) === add) return prev
      const next = new Set(prev)
      if (add) next.add(id)
      else next.delete(id)
      return next
    }
    if (isSearching) setSearchCollapsedIds(prev => apply(prev, !open))
    else setExpandedIds(prev => apply(prev, open))
  }, [isSearching])

  // Fecha o nó e tudo o que está aberto dentro dele (Shift+←).
  const collapseSubtree = useCallback((id: string) => {
    const node = findNodeById(items, id)
    if (!node) return
    const inside = collectExpandableIds([node])
    inside.add(id)
    if (isSearching) {
      setSearchCollapsedIds(prev => {
        const next = new Set(prev)
        inside.forEach(x => next.add(x))
        return next
      })
    } else {
      setExpandedIds(prev => {
        if (![...inside].some(x => prev.has(x))) return prev
        const next = new Set(prev)
        inside.forEach(x => next.delete(x))
        return next
      })
    }
  }, [items, isSearching])

  // O que está visível, achatado na ordem da tela (ver treeRows).
  const flatRows = useMemo(
    () => flattenVisibleTree(uniqueFilteredItems, effectiveExpandedIds),
    [uniqueFilteredItems, effectiveExpandedIds]
  )
  const rowIndexById = useMemo(
    () => new Map(flatRows.map((row, i) => [row.item.id, i])),
    [flatRows]
  )

  // A linha do "…" aberto saiu da árvore (filtro, pasta fechada, apagada): o
  // menu foi junto. Sem isto o id ficava preso — o menu reabria sozinho se a
  // linha voltasse, e o Esc não limpava mais a seleção.
  if (openActionMenuId && !rowIndexById.has(openActionMenuId)) setOpenActionMenuId(null)

  // Selecionado é só o que está na tela (ver keepVisibleSelection).
  useEffect(() => {
    visibleIdsRef.current = flatRows.map(r => ({ id: r.item.id }))
    setSelectedIds(prev => keepVisibleSelection(prev, rowIndexById) as Set<string>)
  }, [rowIndexById])

  const expandPath = useCallback((ids: string[]) => {
    if (ids.length === 0) return
    setExpandedIds(prev => {
      if (ids.every(id => prev.has(id))) return prev
      const next = new Set(prev)
      ids.forEach(id => next.add(id))
      return next
    })
    // Durante a busca quem manda é o searchCollapsedIds: sem isto, revelar
    // um item (aba trocada, achado do scanner de segredos) não abria uma
    // pasta que o usuário tinha fechado nos resultados.
    setSearchCollapsedIds(prev => {
      if (!ids.some(id => prev.has(id))) return prev
      const next = new Set(prev)
      ids.forEach(id => next.delete(id))
      return next
    })
  }, [])

  // Abre as pastas ancestrais do item ativo (a aba selecionada) — trocar de
  // aba revela o item mesmo dentro de uma pasta fechada. Só abre, nunca
  // fecha, então não briga com o usuário fechando depois.
  useEffect(() => {
    if (!activeRequestId) return
    const path = findPathToItem(items, activeRequestId)
    if (path) expandPath(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRequestId])

  // "Collapse all" (botão no cabeçalho do Sidebar).
  const firstCollapseToken = useRef(collapseAllToken)
  useEffect(() => {
    if (collapseAllToken === firstCollapseToken.current) return
    setExpandedIds(new Set())
    setSearchCollapsedIds(collectExpandableIds(uniqueFilteredItems))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseAllToken])

  /*
   * ============================================================
   * TECLADO
   * ============================================================
   */
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [treeFocused, setTreeFocused] = useState(false)
  // Linha que tem o foco DO NAVEGADOR dentro dela (o nome clicado, o campo do
  // rename) — não confundir com focusedId, a linha atual da árvore.
  const [domFocusRowId, setDomFocusRowId] = useState<string | null>(null)

  // A linha atual de fato. Quando o focusedId some dentro de uma pasta
  // fechada ("Collapse all", item solto nela), vale a pasta visível mais
  // próxima: sem linha atual, a seta seguinte recomeçava do topo.
  const currentRowId = useMemo(() => {
    if (!focusedId || rowIndexById.has(focusedId)) return focusedId
    const path = findPathToItem(items, focusedId) ?? []
    return path.reverse().find(id => rowIndexById.has(id)) ?? null
  }, [focusedId, rowIndexById, items])

  // Guia realçada: a da pasta da linha com foco (ou da aba ativa).
  const guide = useMemo(() => {
    // Com a árvore sem foco vale a aba ativa: o foco que ficou pra trás
    // não diz mais onde a pessoa está.
    const id = (treeFocused ? currentRowId : null) ?? activeRequestId ?? currentRowId
    const index = id ? rowIndexById.get(id) ?? -1 : -1
    return activeGuide(flatRows, index)
  }, [currentRowId, treeFocused, activeRequestId, rowIndexById, flatRows])

  // Caminho até a PASTA da aba ativa (sem a request em si — o nome dela já
  // aparece, editável, no cabeçalho da aba). Cada parte leva ao item na
  // árvore.
  const breadcrumb = useMemo(() => {
    if (!activeRequestId) return null
    const path = findPathToItem(items, activeRequestId)
    if (!path) return null
    return path
      .map(id => findNodeById(items, id))
      .filter((n): n is CollectionItem => !!n)
  }, [items, activeRequestId])
  const showBreadcrumb = !!breadcrumb && breadcrumb.length > 0 && !folderPickMode
  // A collection da aba aberta: é a única com o nome em destaque.
  const activeRootId = breadcrumb?.[0]?.id

  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<CollectionItem[] | null>(null)

  const handleRenameHandled = useCallback(() => setRenamingId(null), [])
  // Clique comum (sem Ctrl/Cmd) numa linha desfaz a seleção, como no
  // Explorer. Antes ela ficava: clicar numa request e apertar Delete apagava
  // os itens selecionados lá atrás, não a linha recém-clicada.
  const handleRowFocus = useCallback((id: string, plainClick?: boolean) => {
    setFocusedId(id)
    if (plainClick) selectionAnchorRef.current = id
    if (plainClick) setSelectedIds(prev => (prev.size > 0 ? new Set() : prev))
  }, [])
  const typeAheadRef = useRef({ buffer: '', at: 0 })

  // Linhas visíveis na ordem da tela — da lista achatada, não do DOM: só a
  // janela do scroll está desenhada.
  const getVisibleRows = useCallback(
    () => flatRows.map(r => ({ id: r.item.id, depth: r.depth, name: r.item.name })),
    [flatRows]
  )

  /*
   * ============================================================
   * JANELA DO SCROLL (virtualização)
   * ============================================================
   * Só as linhas que cabem na tela (mais uma folga) existem no DOM. O estado
   * guarda a FAIXA, não o scrollTop: rolar dentro da mesma faixa não
   * re-renderiza nada.
   */
  const [range, setRange] = useState({ start: 0, end: 60 })
  const updateRange = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const next = visibleRange(el.scrollTop, el.clientHeight, flatRows.length)
    setRange(prev => (prev.start === next.start && prev.end === next.end ? prev : next))
  }, [flatRows.length])

  // Collection presa no topo ao rolar (ver stickyRoot): dentro de uma
  // collection de 500 requests, dizia-se onde se estava só subindo até ela.
  const [sticky, setSticky] = useState<{ index: number; offset: number } | null>(null)
  const updateSticky = useCallback(() => {
    const next = stickyRoot(flatRows, scrollRef.current?.scrollTop ?? 0)
    setSticky(prev =>
      prev === next || (prev && next && prev.index === next.index && prev.offset === next.offset) ? prev : next
    )
  }, [flatRows])
  useEffect(() => {
    updateSticky()
  }, [updateSticky])

  // Itens mudados desde a última sincronização, de todas as collections.
  const changedIds = useMemo(() => {
    const all = new Set<string>()
    pendingChanges?.forEach(detail => detail.changed.forEach(id => all.add(id)))
    return all
  }, [pendingChanges])
  // Pasta (ou request com examples) → quantos mudados há dentro dela.
  const changedInside = useMemo(() => countInside(items, changedIds), [items, changedIds])
  const createdIds = useMemo(() => {
    const all = new Set<string>()
    pendingChanges?.forEach(detail => detail.created.forEach(id => all.add(id)))
    return all
  }, [pendingChanges])

  // Filtro e rolagem por workspace: trocar de workspace e voltar devolve a
  // árvore como estava. Guardado no localStorage (uma entrada por
  // workspace); sem storage, só não lembra.
  const pendingScrollRef = useRef<number | null>(null)
  const applyPendingScroll = () => {
    const el = scrollRef.current
    const top = pendingScrollRef.current
    if (!el || top === null || (top > 0 && el.scrollHeight <= el.clientHeight)) return
    pendingScrollRef.current = null
    el.scrollTop = top
    updateRange()
  }
  const viewByWorkspaceRef = useRef<Record<string, { search: string; scrollTop: number }> | null>(null)
  const shownWorkspaceRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (viewByWorkspaceRef.current === null) {
      try {
        viewByWorkspaceRef.current = JSON.parse(localStorage.getItem(VIEW_BY_WORKSPACE_KEY) ?? '{}') ?? {}
      } catch {
        viewByWorkspaceRef.current = {}
      }
    }
    const views = viewByWorkspaceRef.current!
    const previous = shownWorkspaceRef.current
    if (previous === workspaceKey) return
    if (previous) {
      views[previous] = { search, scrollTop: scrollRef.current?.scrollTop ?? 0 }
      try {
        localStorage.setItem(VIEW_BY_WORKSPACE_KEY, JSON.stringify(views))
      } catch {
        // sem storage: só não lembra
      }
    }
    shownWorkspaceRef.current = workspaceKey
    if (!workspaceKey) return
    const saved = views[workspaceKey]
    setSearch(saved?.search ?? '')
    // A rolagem só vale depois que as linhas do workspace novo estão lá: as
    // collections dele chegam do disco depois da troca (ver o efeito em
    // `items` abaixo). O rAF cobre o caso de elas já estarem carregadas.
    pendingScrollRef.current = saved?.scrollTop ?? 0
    requestAnimationFrame(() => requestAnimationFrame(applyPendingScroll))
    // Só a troca de workspace dispara: search/updateRange mudam o tempo todo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceKey])

  useEffect(() => {
    if (items.length > 0) requestAnimationFrame(applyPendingScroll)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // Ao fechar o app (ou a árvore desmontar), grava a vista do workspace atual.
  const searchRef = useRef(search)
  searchRef.current = search
  useEffect(() => {
    const save = () => {
      const key = shownWorkspaceRef.current
      const views = viewByWorkspaceRef.current
      if (!key || !views) return
      views[key] = { search: searchRef.current, scrollTop: scrollRef.current?.scrollTop ?? 0 }
      try {
        localStorage.setItem(VIEW_BY_WORKSPACE_KEY, JSON.stringify(views))
      } catch {
        // sem storage: só não lembra
      }
    }
    window.addEventListener('beforeunload', save)
    return () => {
      save()
      window.removeEventListener('beforeunload', save)
    }
  }, [])

  useEffect(() => {
    updateRange()
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateRange)
    observer.observe(el)
    return () => observer.disconnect()
  }, [updateRange])

  // Índices desenhados: a janela, mais as linhas que não podem ser
  // desmontadas mesmo fora da tela. A sendo arrastada, senão o dnd-kit perde
  // o arraste; a que tem o foco do navegador, senão ele cai no body — rolar
  // com a roda matava o teclado da árvore e jogava fora um rename no meio.
  const renderedIndexes = useMemo(() => {
    const start = Math.min(range.start, flatRows.length)
    const end = Math.min(range.end, flatRows.length)
    const out: number[] = []
    for (let i = start; i < end; i++) out.push(i)
    for (const id of new Set([activeItem?.id, domFocusRowId])) {
      const index = id ? rowIndexById.get(id) : undefined
      if (index !== undefined && (index < start || index >= end)) out.push(index)
    }
    return out
  }, [range, flatRows.length, activeItem, domFocusRowId, rowIndexById])

  // Total de requests de cada pasta SEM filtro, e do que está à vista: o
  // contador mostra "achadas / total" durante a busca.
  const requestTotals = useMemo(() => folderRequestCounts(items), [items])
  const shownRequestCounts = useMemo(
    () => (isSearching ? folderRequestCounts(uniqueFilteredItems) : requestTotals),
    [isSearching, uniqueFilteredItems, requestTotals]
  )

  const scrollRowIntoView = useCallback((id: string, smooth = false): boolean => {
    const el = scrollRef.current
    const index = rowIndexById.get(id)
    if (!el || index === undefined) return false
    const top = scrollTopToReveal(index, el.scrollTop, el.clientHeight)
    if (top !== null) {
      el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
      // Sem esperar o evento de scroll: ele chega depois (ou nem chega, com
      // a janela em segundo plano) e, até lá, a linha alvo não estaria
      // desenhada — o aria-activedescendant apontaria pra um id inexistente.
      // No smooth, a animação dispara os scrolls que faltam.
      if (!smooth) updateRange()
    }
    return true
  }, [rowIndexById, updateRange])

  // Mantém a linha com foco visível ao navegar. Rola uma vez por id: a
  // linha pode ainda não existir (pasta abrindo), então tenta de novo quando
  // as linhas mudam — mas, achada, não puxa mais o scroll de volta enquanto
  // o usuário rola com o mouse e abre/fecha pastas.
  const scrolledFocusRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusedId || scrolledFocusRef.current === focusedId) return
    if (scrollRowIntoView(focusedId)) scrolledFocusRef.current = focusedId
  }, [focusedId, treeFocused, scrollRowIntoView])

  // Rola até o item ativo (a aba selecionada) quando ele muda — também uma
  // vez por id, pelo mesmo motivo. Pula quando a troca veio de um clique na
  // própria linha: o primeiro clique de um duplo-clique rolaria a lista
  // embaixo do cursor e o segundo acertaria outra linha (comum com nomes
  // repetidos, como vários "01 - Token v1" em flows diferentes).
  const scrolledActiveRef = useRef<string | null>(null)
  const selfClickRef = useRef<string | null>(null)
  useEffect(() => {
    if (!activeRequestId || scrolledActiveRef.current === activeRequestId) return
    // Vale pra UMA troca: guardado, voltar mais tarde a essa aba (por outra
    // via que não o clique na linha) também não rolava.
    const clickedHere = selfClickRef.current === activeRequestId
    selfClickRef.current = null
    if (clickedHere) {
      scrolledActiveRef.current = activeRequestId
      return
    }
    if (scrollRowIntoView(activeRequestId, true)) scrolledActiveRef.current = activeRequestId
  }, [activeRequestId, scrollRowIntoView])

  const handleRowSelect = useCallback((item: CollectionItem) => {
    selfClickRef.current = item.id
    onRequestSelect?.(item)
  }, [onRequestSelect])

  const focusTree = useCallback(() => {
    const rows = getVisibleRows()
    if (rows.length === 0) return
    setFocusedId(current =>
      current && rows.some(r => r.id === current) ? current : rows[0].id
    )
    scrollRef.current?.focus({ preventScroll: true })
  }, [getVisibleRows])

  // Elemento da árvore que tinha o foco quando a JANELA o perdeu (alt-tab).
  const focusAwayRef = useRef<EventTarget | null>(null)
  const handleTreeFocus = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    // A janela voltou e devolveu o foco a quem o tinha: nada mudou aqui.
    // Tratar como uma entrada nova rolava a árvore de volta pra linha atual.
    const sameAsBefore = focusAwayRef.current === e.target
    focusAwayRef.current = null
    if (sameAsBefore) return
    setTreeFocused(true)
    setDomFocusRowId(e.target.closest<HTMLElement>('[data-tree-row]')?.dataset.treeRow ?? null)
    // Voltando pra árvore, a linha com foco pode ter rolado pra fora da
    // tela: traz de volta (o efeito de foco só rola uma vez por id).
    scrolledFocusRef.current = null
    setFocusedId(current => {
      if (current) return current
      if (activeRequestId && findNodeById(items, activeRequestId)) return activeRequestId
      return getVisibleRows()[0]?.id ?? null
    })
  }, [activeRequestId, items, getVisibleRows])

  const handleTreeBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    // Quem perdeu o foco foi a janela, não a árvore: o elemento ativo
    // continua sendo daqui e recebe o foco de volta. Dar a árvore por sem
    // foco desmontava a linha dele, se fora da tela, e o teclado morria.
    if (e.currentTarget.contains(document.activeElement)) {
      focusAwayRef.current = e.target
      return
    }
    setTreeFocused(false)
    setDomFocusRowId(null)
  }, [])

  // Apaga de fato. Os dois gestos (tecla Delete e menu de contexto) passam
  // por aqui — cada um com a sua confirmação, mas com uma única regra de
  // remoção e de para onde o foco vai.
  const deleteNodes = useCallback((nodes: CollectionItem[]) => {
    if (nodes.length === 0) return
    // Guardado ANTES de apagar: o Undo reinsere cada um no lugar de onde
    // saiu (restoreRemoved), sem desfazer o que foi editado depois.
    let removed = captureRemoval(items, nodes.map(n => n.id))
    const updated = nodes.reduce((acc, node) => removeNode(acc, node.id), items)
    onUpdateItems(updated)
    const entry = recordUndo(
      nodes.length === 1 ? `Deleted "${nodes[0].name}"` : `Deleted ${nodes.length} items`,
      () => (applyUndo(now => restoreRemoved(now, removed), removed) ? removed.map(r => r.node.id) : null),
      () => {
        const now = itemsRef.current
        // Relidos: o que foi salvo neles depois do Ctrl+Z volta no próximo.
        const again = captureRemoval(now, removed.map(r => r.node.id))
        if (again.length === 0) {
          toast.warning('Not redone: the items are no longer in the tree.')
          return null
        }
        removed = again
        const ids = again.map(r => r.node.id)
        onUpdateItems(ids.reduce((acc, id) => removeNode(acc, id), now))
        setFocusedId(focusAfterRemoval(now, ids))
        return []
      }
    )
    entry.toastId = toast(entry.label, { action: undoAction(entry), duration: 8000 })
    setSelectedIds(new Set())
    // Foco vai pra linha anterior visível (a apagada some).
    const rows = getVisibleRows()
    const idx = rows.findIndex(r => r.id === currentRowId)
    // Tudo o que sai, descendentes incluídos (pela árvore inteira: com busca
    // o nó recebido pode ser a cópia podada). Antes só os ids clicados
    // contavam, e com o foco num item de dentro da pasta apagada ele caía
    // num irmão apagado junto — e a seta ↓ voltava pro topo da árvore.
    const deletedIds = new Set(
      nodes.flatMap(n => [...collectAllIds([findNodeById(items, n.id) ?? n])])
    )
    // Nada acima (era a primeira linha): a de baixo. Sem linha nenhuma, o
    // foco pulava pra da aba aberta, longe dali.
    const fallback =
      rows.slice(0, Math.max(idx, 0)).reverse().find(r => !deletedIds.has(r.id)) ??
      (idx >= 0 ? rows.slice(idx).find(r => !deletedIds.has(r.id)) : undefined)
    setFocusedId(fallback?.id ?? null)
    requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }))
  }, [items, onUpdateItems, getVisibleRows, currentRowId, undoAction, recordUndo, applyUndo])

  const confirmDelete = useCallback(() => {
    if (!pendingDelete) return
    deleteNodes(pendingDelete)
    setPendingDelete(null)
  }, [pendingDelete, deleteNodes])

  // Item recém-criado: aparece mesmo com filtro ativo (reveal), abre as
  // pastas até ele, recebe o foco e — pra pasta/request em branco — já entra
  // em rename. Antes o "New Request" nascia sem pedir nome e, com filtro,
  // sumia no próprio clique.
  //
  // Também vale pra duplicar (a cópia tem o mesmo nome — o foco diz qual é
  // ela), importar um cURL e criar uma collection (parentId null = raiz).
  const afterCreate = useCallback((parentId: string | null, newId: string, rename: boolean) => {
    reveal(newId)
    if (parentId !== null) expandPath([...(findPathToItem(items, parentId) ?? []), parentId])
    setFocusedId(newId)
    if (rename) setRenamingId(newId)
  }, [items, reveal, expandPath])

  // Collection criada fora da árvore (botão "New Collection" do Sidebar):
  // cada nonce novo é tratado uma vez, no próprio render que já tem a
  // collection nova — o mesmo ajuste-no-render do exportHtmlId, sem efeito.
  const [handledCreatedNonce, setHandledCreatedNonce] = useState(createdCollection?.nonce)
  if (createdCollection && createdCollection.nonce !== handledCreatedNonce) {
    setHandledCreatedNonce(createdCollection.nonce)
    afterCreate(null, createdCollection.id, createdCollection.rename ?? true)
  }
  const recordedNonceRef = useRef(createdCollection?.nonce)
  useEffect(() => {
    if (!createdCollection || createdCollection.nonce === recordedNonceRef.current) return
    recordedNonceRef.current = createdCollection.nonce
    recordCreated(createdCollection.rename === false ? 'Imported' : 'Created', [createdCollection.id], null, 'a collection')
  }, [createdCollection, recordCreated])

  // Cópia colada (Ctrl+V / Paste): abre a pasta, aparece mesmo com busca e
  // recebe o foco — a primeira, quando são várias. Antes, colar numa pasta
  // fechada não dava sinal nenhum e convidava a colar de novo.
  if (pasted) {
    setPasted(null)
    const ids = pasted.ids.filter(id => findNodeById(items, id))
    if (ids.length > 0) {
      ids.slice(1).forEach(id => reveal(id))
      afterCreate(pasted.parentId !== undefined ? pasted.parentId : findParentId(items, ids[0]) ?? null, ids[0], false)
    }
  }

  // Ctrl+Z: a última ação da árvore feita neste workspace (o toast dela, se
  // ainda está na tela, sai junto). Ctrl+Shift+Z / Ctrl+Y: a última desfeita.
  const travelHistory = useCallback((verb: 'undo' | 'redo') => {
    const [from, to] = verb === 'undo' ? [undoStackRef, redoStackRef] : [redoStackRef, undoStackRef]
    const entry = from.current.findLast(x => x.madeIn === workspaceKeyRef.current)
    if (!entry) {
      toast.info(`Nothing to ${verb} in the tree`)
      return
    }
    from.current = from.current.filter(x => x !== entry)
    // O foco sai da linha ANTES de desfazer: se for ela que some (o item
    // recém-criado), o foco ia pro body, o teclado da árvore parava e o
    // Ctrl+Z seguinte desfazia a request aberta.
    scrollRef.current?.focus({ preventScroll: true })
    if (entry.toastId !== undefined) toast.dismiss(entry.toastId)
    scrolledFocusRef.current = null // o item pode voltar pra fora da tela
    const ids = verb === 'undo' ? entry.run() : entry.redo()
    if (!ids) return
    to.current = [...to.current, entry]
    toast(`${verb === 'undo' ? 'Undone' : 'Redone'}: ${entry.label}`, { duration: 3000 })
    if (ids.length > 0) setPasted({ ids })
  }, [])

  // Memoizado pelo mesmo motivo do `actions` do hook: desce pra todo TreeNode.
  const actionsWithImport = useMemo(() => ({
    ...actions,
    toggleStar: toggleStarWithUndo,
    // Com a busca ativa, um nome novo que não casa mais fazia a linha sumir
    // no Enter (e o foco ir junto). Fica à vista até a busca mudar, como um
    // item recém-criado.
    rename: (id: string, name: string) => {
      reveal(id)
      const before = findNodeById(items, id)?.name
      actions.rename(id, name)
      if (before === undefined) return
      const swapName = (from: string, to: string, verb: 'undone' | 'redone') => {
        if (findNodeById(itemsRef.current, id)?.name !== from) {
          toast.warning(`Not ${verb}: "${from}" was renamed again or deleted.`)
          return null
        }
        onUpdateItems(renameNode(itemsRef.current, id, to))
        onRename?.(id, to)
        return [id]
      }
      recordUndo(`Renamed "${before}"`, () => swapName(name, before, 'undone'), () => swapName(before, name, 'redone'))
    },
    createRequest: (parentId: string) => {
      const id = actions.createRequest(parentId)
      recordCreated('Created', [id], parentId)
      afterCreate(parentId, id, true)
      return id
    },
    createGrpcRequest: (parentId: string) => {
      const id = actions.createGrpcRequest(parentId)
      recordCreated('Created', [id], parentId)
      afterCreate(parentId, id, true)
      return id
    },
    createFolder: (parentId: string) => {
      const id = actions.createFolder(parentId)
      recordCreated('Created', [id], parentId)
      afterCreate(parentId, id, true)
      return id
    },
    duplicate: (id: string) => {
      const copyId = actions.duplicate(id)
      if (copyId) {
        recordCreated('Duplicated', [copyId], id)
        afterCreate(findParentId(items, id) ?? null, copyId, false)
      }
      return copyId
    },
    // Excluir pelo menu "…" passa pela mesma regra (e pelo mesmo Undo) da
    // tecla Delete e do clique direito.
    remove: (id: string) => {
      const node = findNodeById(items, id)
      if (node) deleteNodes([node])
    },
    export: exportWithSecretCheck,
    exportHtml: exportFlowAsHtml,
    copyUrl: (item: CollectionItem) => copyText(buildItemUrl(item, envMap), item.protocol === 'grpc' ? 'address' : 'URL'),
    copyCurl: (item: CollectionItem) =>
      item.protocol === 'grpc'
        ? copyText(buildItemGrpcurl(item, envMap), 'grpcurl command')
        : copyText(buildItemCurl(item, envMap), 'cURL'),
    copyCurlRedacted: (item: CollectionItem) => copyText(buildItemCurl(item, envMap, true), 'cURL sem secrets'),
    importCurl: (parentId: string) => setCurlDialogParentId(parentId),
    run: onRunItem ? (item: CollectionItem) => onRunItem(item) : undefined,
    // Com busca ou filtro de marcador, o menu passa a cópia podada da pasta:
    // o teste rodaria só as requests visíveis e gravaria o histórico como se
    // fosse da pasta inteira.
    loadTest: onLoadTestItem
      ? (item: CollectionItem) => onLoadTestItem(findNodeById(items, item.id) ?? item)
      : undefined,
    checkVariables: (item: CollectionItem) => setCheckVarsId(item.id),
    pushCollection: onPushCollection ? (item: CollectionItem) => onPushCollection(item) : undefined,
    openSync: onOpenSync ? (item: CollectionItem) => onOpenSync(item) : undefined,
    addExample: onAddExampleItem
      ? (item: CollectionItem) => {
          const example = actions.createExample(item)
          recordCreated('Created', [example.id], item.id, 'an example')
          onAddExampleItem(example)
        }
      : undefined,
  }), [
    actions, afterCreate, items, deleteNodes, exportWithSecretCheck, exportFlowAsHtml, copyText,
    envMap, onRunItem, onLoadTestItem, onPushCollection, onOpenSync, onAddExampleItem, reveal,
    recordUndo, recordCreated, onUpdateItems, onRename, toggleStarWithUndo,
  ])

  // Ctrl+D com seleção: cada cópia logo abaixo do seu original, num desfazer
  // só. As cópias ficam selecionadas: têm o mesmo nome, e é a seleção que diz
  // quais são elas. false = não há seleção.
  const duplicateSelection = useCallback((): boolean => {
    const originals = topLevelInTreeOrder(items, selectedIds)
    if (originals.length === 0) return false
    const copies = originals.map(cloneItemWithNewIds)
    const ids = copies.map(copy => copy.id)
    onUpdateItems(originals.reduce((tree, node, i) => pasteNodesBeside(tree, node.id, [copies[i]], 'after'), items))
    recordCreated('Duplicated', ids, originals[0].id)
    setPasted({ ids })
    setSelectedIds(new Set(ids))
    selectionAnchorRef.current = ids[0]
    if (ids.length > 1) toast.success(`${ids.length} items duplicated`)
    return true
  }, [items, selectedIds, onUpdateItems, recordCreated])

  const handleTreeKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isTextInput(e.target)) return

    // Esc desfaz um Ctrl+X, como no Explorer: as linhas voltam ao normal e o
    // clipboard esvazia (deixar só as cópias faria o Ctrl+V seguinte colar
    // duplicatas do que o usuário desistiu de mover). Não para o evento: o
    // mesmo Esc também limpa a seleção múltipla.
    if (e.key === 'Escape' && cutIds.size > 0) {
      cancelCut()
      return
    }

    // Antes de olhar as linhas: apagada a única collection, ainda vale.
    const history = folderPickMode ? null : undoShortcut(e)
    if (history) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) travelHistory(history)
      return
    }

    const rows = getVisibleRows()
    if (rows.length === 0) return
    const idx = rows.findIndex(r => r.id === currentRowId)
    const current = idx >= 0 ? rows[idx] : null
    const node = current ? findNodeById(uniqueFilteredItems, current.id) ?? null : null
    const isOpen = !!node && effectiveExpandedIds.has(node.id)
    const canExpand = !!node && (node.type === 'folder' || (node.item?.length ?? 0) > 0)
    const mod = e.ctrlKey || e.metaKey

    // Andar sem Shift muda de onde o próximo Shift+seta/Shift+Click conta:
    // da linha a que se chegou, não de um clique antigo.
    const move = (to: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, to))].id
      selectionAnchorRef.current = target
      setFocusedId(target)
    }

    // Busca por digitação (como no Explorer/VS Code): letras pulam pro item
    // cujo nome começa com o que foi digitado. F, R, N e M sozinhos são
    // atalhos da árvore (treeShortcuts), então uma sequência não começa
    // neles — mas, já começada, qualquer letra continua a sequência.
    const printable = e.key.length === 1 && !mod && !e.altKey && e.key !== ' '
    const typeAhead = typeAheadRef.current
    const typing = typeAhead.buffer !== '' && Date.now() - typeAhead.at < TYPE_AHEAD_MS
    const runTypeAhead = () => {
      const buffer = (typing ? typeAhead.buffer : '') + e.key
      typeAheadRef.current = { buffer, at: Date.now() }
      const found = findTypeAheadMatch(rows, idx, buffer)
      if (found >= 0) move(found)
    }

    // Shift+seta: estende a seleção da âncora até a linha nova.
    const moveAndExtend = (to: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, to))]
      if (!target) return
      // Sem nada selecionado a seleção começa na linha atual. A âncora podia
      // ser de um clique antigo: ← e favorito mudam de linha sem passar por
      // ela, e o Shift+seta selecionava a partir de lá.
      const anchor = (selectedIds.size > 0 ? selectionAnchorRef.current : null) ?? current?.id ?? target.id
      selectionAnchorRef.current = anchor
      setFocusedId(target.id)
      setSelectedIds(new Set(rangeIds(rows, anchor, target.id)))
    }

    // Home, End, PageUp e PageDown: com Shift, selecionam até lá.
    const walk = (to: number) => (e.shiftKey && !folderPickMode ? moveAndExtend(to) : move(to))

    // Alt+seta: muda o item de lugar entre os irmãos à vista, como o "Move
    // up/down" do menu. Só um item: com vários selecionados, moveria só o
    // atual e separaria a seleção.
    const nudge = (step: typeof moveUp) => {
      if (!node || folderPickMode) return
      if (selectedIds.size > 1) {
        toast.info('Select a single item to move it with the keyboard.')
        return
      }
      scrolledFocusRef.current = null // segue o item se ele sair da tela
      moveWithUndo(node.id, step(items, node.id, uniqueFilteredItems), true)
    }

    // Tecla segurada só repete o que anda (setas, Home, End, digitação).
    // Ctrl+D segurado criava uma cópia atrás da outra.
    if (e.repeat && !(printable && typing) && (mod || shortcutFor(e))) {
      e.preventDefault()
      e.stopPropagation()
      return
    }

    let handled = true
    switch (e.key) {
      case 'ArrowDown':
        if (e.altKey && !e.shiftKey) nudge(moveDown)
        else if (e.shiftKey && !folderPickMode) moveAndExtend(idx < 0 ? 0 : idx + 1)
        else move(idx < 0 ? 0 : idx + 1)
        break
      case 'ArrowUp':
        if (e.altKey && !e.shiftKey) nudge(moveUp)
        else if (e.shiftKey && !folderPickMode) moveAndExtend(idx < 0 ? 0 : idx - 1)
        else move(idx < 0 ? 0 : idx - 1)
        break
      case ' ':
        // No meio da busca por digitação o espaço é parte do nome ("order
        // groups"); fora dela marca/desmarca a linha, como o Ctrl+Click.
        if (typing) runTypeAhead()
        else if (node && !folderPickMode) handleToggleSelect(node.id)
        else handled = false
        break
      case 'Home':
        walk(0)
        break
      case 'End':
        walk(rows.length - 1)
        break
      // Uma tela de linhas, com uma de sobra pra não perder o fio. Sem isto só
      // a rolagem andava, e a seta seguinte voltava pra linha de antes.
      case 'PageDown':
      case 'PageUp': {
        const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / TREE_ROW_HEIGHT) - 1)
        walk(idx < 0 ? 0 : e.key === 'PageDown' ? idx + page : idx - page)
        break
      }
      case 'ArrowRight':
        if (!node) break
        if (canExpand && !isOpen) setExpanded(node.id, true)
        else if (isOpen && rows[idx + 1] && rows[idx + 1].depth > current!.depth) move(idx + 1)
        break
      case 'ArrowLeft': {
        if (!node) break
        if (e.shiftKey) {
          // Shift+←: fecha a collection inteira do item (ela e tudo o que
          // está aberto dentro) e põe o foco nela.
          const rootId = rootIdOf(items, node.id)
          if (rootId) {
            collapseSubtree(rootId)
            selectionAnchorRef.current = rootId
            setFocusedId(rootId)
          }
          break
        }
        if (canExpand && isOpen) {
          setExpanded(node.id, false)
        } else {
          const parentId = findParentId(items, node.id)
          if (parentId) {
            selectionAnchorRef.current = parentId
            setFocusedId(parentId)
          }
        }
        break
      }
      case 'Enter':
        if (!node) break
        if (folderPickMode) {
          if (node.type === 'folder') onPickFolder?.(node.id)
        } else if (node.type === 'folder') {
          setExpanded(node.id, !isOpen)
        } else {
          onRequestSelect?.(node)
        }
        break
      case 'F2':
        if (node && !folderPickMode) {
          // A linha atual pode ter rolado pra fora da tela (e nem estar
          // desenhada): o campo só abriria quando alguém rolasse até ela.
          scrollRowIntoView(node.id)
          setRenamingId(node.id)
        }
        break
      case 'Delete': {
        if (folderPickMode) break
        const targets = deleteTargets(node ?? null)
        if (targets.length > 0) setPendingDelete(targets)
        break
      }
      default:
        if (printable && typing) {
          runTypeAhead()
          break
        }
        if (mod && e.key.toLowerCase() === 'c' && !folderPickMode) {
          const count = copyItems(node?.id)
          if (count > 0) toast.success(`${count} item${count === 1 ? '' : 's'} copied`)
        } else if (mod && e.key.toLowerCase() === 'x' && !folderPickMode) {
          cutItems(node?.id)
        } else if (mod && e.key.toLowerCase() === 'a' && !folderPickMode) {
          // Ctrl+A: todos os irmãos visíveis da linha com foco.
          if (current) {
            const parentId = findParentId(items, current.id) ?? null
            const siblings = flatRows.filter(r => r.parentId === parentId).map(r => r.item.id)
            setSelectedIds(new Set(siblings))
            selectionAnchorRef.current = siblings[0] ?? null
          }
        } else if (mod && e.key.toLowerCase() === 'v' && !folderPickMode) {
          if (!pasteInto(node)) toast.info('Nothing to paste')
        } else if (mod && e.key.toLowerCase() === 'd' && !folderPickMode) {
          // Com seleção, ela inteira (como Ctrl+C e Delete); senão, a linha
          // atual. O "Duplicate" do menu "…" é sempre o da própria linha.
          if (!duplicateSelection() && node) actionsWithImport.duplicate(node.id)
        } else {
          // Os atalhos que o menu "..." mostra ao lado de cada ação (uma
          // tabela só, treeShortcuts). Sempre no item com foco.
          const shortcut = node && !folderPickMode ? shortcutFor(e) : null
          const isFolder = node?.type === 'folder'
          const openMenu = (view: ActionMenuView) => {
            scrollRowIntoView(node!.id) // idem F2: o menu nasce da linha
            setContextMenu(null)
            setActionMenuView(view)
            setOpenActionMenuId(node!.id)
          }
          switch (shortcut) {
            case 'favorite':
              scrolledFocusRef.current = null // o item muda de lugar: a tela vai junto
              toggleStarWithUndo(node!.id)
              break
            case 'run':
              if (isFolder && onRunItem) onRunItem(node!)
              else handled = false
              break
            case 'addRequest':
            case 'addFolder':
              if (!isFolder) {
                handled = false
                break
              }
              if (shortcut === 'addRequest') actionsWithImport.createRequest(node!.id)
              else actionsWithImport.createFolder(node!.id)
              setExpanded(node!.id, true)
              break
            case 'markers':
              openMenu('markers')
              break
            case 'description':
              openMenu('description')
              break
            case 'menu':
              openMenu('main')
              break
            default:
              handled = false
          }
        }
    }

    if (!handled && printable && !folderPickMode) {
      handled = true
      runTypeAhead()
    }

    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, [
    getVisibleRows, currentRowId, selectedIds, uniqueFilteredItems, effectiveExpandedIds, setExpanded, items,
    folderPickMode, onPickFolder, onRequestSelect, copyItems, cutItems, pasteInto, flatRows, handleToggleSelect, collapseSubtree, toggleStarWithUndo, actionsWithImport, onRunItem,
    deleteTargets, cutIds, cancelCut, scrollRowIntoView, moveWithUndo, travelHistory,
    duplicateSelection,
  ])

  /*
   * ============================================================
   * FAVORITOS
   * ============================================================
   */
  const starred = useMemo(() => collectStarred(items), [items])
  // Favoritos num menu, aberto pelo chip "★ N" da linha de filtros: como
  // seção fixa acima da árvore, a lista (ou só o título dela, fechada) ocupava
  // o topo o tempo todo.
  const [favoritesOpen, setFavoritesOpen] = useState(false)
  const favoritesRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!favoritesOpen) return
    const onDown = (e: MouseEvent) => {
      if (!favoritesRef.current?.contains(e.target as Node)) setFavoritesOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFavoritesOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [favoritesOpen])
  if (favoritesOpen && starred.length === 0) setFavoritesOpen(false)

  // Clique num favorito: abre o caminho até ele e põe o foco na linha. Pasta
  // também abre ela mesma; request/example abre a aba.
  const openFavorite = useCallback((item: CollectionItem) => {
    // Com busca ou filtro de marcador o favorito pode estar fora do filtro:
    // sem isto o foco caía numa linha que não está na tela (ver focusItemById).
    reveal(item.id)
    const path = findPathToItem(items, item.id) ?? []
    expandPath(item.type === 'folder' ? [...path, item.id] : path)
    scrolledFocusRef.current = null
    setFocusedId(item.id)
    if (item.type !== 'folder') onRequestSelect?.(item)
    requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }))
  }, [items, expandPath, onRequestSelect, reveal])

  // Mesma ideia do openFavorite acima, só que a partir de um ID solto — é o
  // que um achado do scanner de segredos tem em mãos (SecretFinding.requestId),
  // não um CollectionItem já resolvido.
  const focusItemById = useCallback((id: string) => {
    const item = findNodeById(items, id)
    if (!item) return
    // Com busca ou filtro de marcador o item pode estar fora do filtro: sem
    // isto a aba abria e o foco caía numa linha que não está na tela.
    reveal(id)
    const path = findPathToItem(items, id) ?? []
    expandPath(item.type === 'folder' ? [...path, id] : path)
    scrolledFocusRef.current = null
    setFocusedId(id)
    if (item.type !== 'folder') onRequestSelect?.(item)
    requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }))
  }, [items, expandPath, onRequestSelect, reveal])

  // Enter na busca. Escolhendo uma pasta, só leva o foco pra árvore: abrir
  // uma aba ali não é o que se está fazendo.
  const openFirstResult = () => {
    if (folderPickMode) {
      focusTree()
      return
    }
    const first = firstSearchResult(flatRows, searchTokens)
    if (first) focusItemById(first.id)
  }

  // Pedido externo de "abre onde está X" (ver comentário do prop) — roda
  // toda vez que o nonce muda, nunca ao montar sem pedido nenhum.
  useEffect(() => {
    if (!focusRequest) return
    focusItemById(focusRequest.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.nonce])

  const handleDragStart = (event: DragStartEvent) => {
    const node = findNodeById(uniqueFilteredItems, event.active.id as string) ?? null
    // Arrastar uma linha que faz parte da seleção leva a seleção inteira
    // (só os de cima — o que está dentro vai junto). Fora dela, só a linha.
    dragNodesRef.current =
      node && selectedIds.has(node.id) && selectedIds.size > 1
        ? topLevelInTreeOrder(items, selectedIds)
        : []
    setActiveItem(node)
    setDropIndicator(null)
    const activator = event.activatorEvent as PointerEvent
    dragStartXRef.current = activator?.clientX ?? null
    pointerXRef.current = activator?.clientX ?? null
  }

  // Calcula, em tempo real, se o item deve ir "antes", "depois" ou "dentro"
  // do alvo.
  //
  // Não usa o `over` do dnd-kit de propósito. O nó droppable registrado por
  // cada TreeNode é o wrapper de FORA, que numa pasta aberta engloba toda a
  // subárvore — então `over.rect` de uma pasta aberta tinha centenas de
  // pixels de altura e o `closestCenter` comparava o cursor com o centro
  // desse bloco inteiro, não com a linha da pasta. Resultado: passar por
  // cima da linha de "Order" resolvia pra outro nó (ou pra posição errada) e
  // o drop nunca virava "irmão acima da pasta".
  //
  // Aqui a decisão é feita por hit-test do ponteiro contra as LINHAS (22px
  // cada, na ordem de flatRows) — exatamente o que o usuário está vendo. Também roda a cada pointermove, e não só quando o
  // alvo muda (o dnd-kit só dispara onDragOver na troca de alvo, o que
  // congelava o "dentro" ao entrar pelo meio de uma pasta).
  const updateDropIndicator = () => {
    const pointerY = pointerYRef.current
    const pointerX = pointerXRef.current
    const container = scrollRef.current
    const dragged = activeItem

    if (pointerY == null || !container || !dragged) {
      setDropIndicator(null)
      return
    }
    // Com seleção, arrasta o grupo: as linhas de TODOS os arrastados (e o
    // que está dentro deles) saem dos alvos possíveis.
    const dragNodes = dragNodesRef.current.length ? dragNodesRef.current : [dragged]
    const inDragged = (id: string) => dragNodes.some((n) => isDescendantOf(n, id))

    // Hit-test pela LISTA de linhas (flatRows), não pelo DOM: com a árvore
    // desenhada só na janela do scroll, as linhas acima da tela não existem
    // no DOM — e o cálculo de nível (projectSiblingDrop) precisa delas pra
    // achar o ancestral. Toda linha tem a mesma altura, então a linha sob o
    // ponteiro sai de uma divisão.
    const box = container.getBoundingClientRect()
    if (pointerY < box.top || pointerY > box.bottom) {
      setDropIndicator(null)
      return
    }
    const offsetY = pointerY - box.top + container.scrollTop
    const rawIndex = Math.floor(offsetY / TREE_ROW_HEIGHT)
    const hitRowAll = flatRows[rawIndex]
    // Espaço vazio abaixo da última linha: o fim da árvore, na raiz. Só pra
    // pasta (a raiz não guarda request), e não pra que já é a última.
    if (!hitRowAll) {
      const lastRoot = flatRows.findLast(row => row.depth === 0)
      const lastRow = flatRows.findLast(row => !inDragged(row.item.id))
      if (!lastRoot || !lastRow || inDragged(lastRoot.item.id) || !canDropAt(items, dragged.id, lastRoot.item.id, 'after')) {
        setDropIndicator(null)
        return
      }
      const atEnd: DropIndicator = {
        id: lastRow.item.id,
        position: 'after',
        targetId: lastRoot.item.id,
        indentDepth: 0,
      }
      setDropIndicator((current) =>
        current && current.id === atEnd.id && current.targetId === atEnd.targetId && current.position === 'after' && current.indentDepth === 0
          ? current
          : atEnd
      )
      return
    }
    // Em cima da própria subárvore arrastada — sem indicador.
    if (inDragged(hitRowAll.item.id)) {
      setDropIndicator(null)
      return
    }

    // As linhas da própria subárvore arrastada saem da lista: elas não são
    // alvo válido (moveNode recusaria o ciclo) e, como vizinhas, bagunçariam
    // o cálculo de nível abaixo — o item arrastado não vai estar ali no fim.
    const rows = flatRows.filter((row) => !inDragged(row.item.id))
    const hit = rows.indexOf(hitRowAll)
    const hitId = hitRowAll.item.id
    const relativeY = offsetY - rawIndex * TREE_ROW_HEIGHT

    // Pasta: "dentro" ocupa o miolo da linha e sobra só uma faixa fina nas
    // bordas pra virar irmão (antes/depois). Dividir em terços dava ~7px por
    // zona numa linha de 22px e acertar o "dentro" virava sorte; a borda fixa
    // torna o gesto previsível sem tirar o espaço de soltar entre duas pastas.
    //
    // Uma request vale como "pasta" quando o arrastado é um example: é o
    // único jeito de pôr um example numa request que ainda não tem nenhum
    // (sem examples, não há linha entre os dela pra soltar ao lado).
    const acceptsInside =
      hitRowAll.item.type === 'folder' ||
      (hitRowAll.item.type === 'request' && dragged.type === 'example')
    if (
      acceptsInside &&
      relativeY > FOLDER_EDGE &&
      relativeY < TREE_ROW_HEIGHT - FOLDER_EDGE
    ) {
      // Example não entra em pasta: sem indicador, em vez de um anel que o
      // drop depois ignora (ver canDropAt).
      if (!canDropAt(items, dragged.id, hitId, 'inside')) {
        setDropIndicator(null)
        return
      }
      setDropIndicator((current) =>
        current && current.id === hitId && current.position === 'inside'
          ? current
          : { id: hitId, position: 'inside' }
      )
      return
    }

    // Fora do miolo, o drop é "entre duas linhas". Normaliza pra sempre ser
    // "depois da linha de cima": antes-da-linha-X e depois-da-linha-anterior
    // são o mesmo ponto de inserção, e tratar um caso só simplifica o resto.
    const above = relativeY < TREE_ROW_HEIGHT / 2 ? hit - 1 : hit

    // Inserir acima de tudo: não há nível pra subir, o único destino possível
    // é virar irmão da primeira linha.
    if (above < 0) {
      if (!canDropAt(items, dragged.id, hitId, 'before')) {
        setDropIndicator(null)
        return
      }
      setDropIndicator((current) =>
        current && current.id === hitId && current.position === 'before'
          ? current
          : { id: hitId, position: 'before' }
      )
      return
    }

    // Quanto o ponteiro andou pra esquerda desde o início do arraste é o que
    // decide quantos níveis o item sobe.
    const startX = dragStartXRef.current
    const outdent =
      pointerX == null || startX == null
        ? 0
        : Math.max(0, Math.floor((startX - pointerX) / OUTDENT_STEP))

    const projected = projectSiblingDrop(
      rows.map((row) => ({ id: row.item.id, depth: row.depth })),
      above,
      outdent
    )

    // Request solta entre os examples de outra (ou example fora da sua
    // request): o drop seria recusado, então o traço não aparece.
    if (!canDropAt(items, dragged.id, projected.targetId, projected.position ?? 'after')) {
      setDropIndicator(null)
      return
    }

    const next: DropIndicator = {
      id: rows[above].item.id,
      position: 'after',
      targetId: projected.targetId,
      targetPosition: projected.position,
      indentDepth: projected.depth,
    }

    // Só atualiza quando algo mudou de fato: isso roda a cada movimento do
    // ponteiro, e re-renderizar nesse ritmo travaria o arraste.
    setDropIndicator((current) =>
      current &&
      current.id === next.id &&
      current.position === next.position &&
      current.targetId === next.targetId &&
      current.targetPosition === next.targetPosition &&
      current.indentDepth === next.indentDepth
        ? current
        : next
    )
  }

  // Cursor durante o arraste: "não pode" quando soltar ali não faria nada
  // (fora das linhas, ou destino recusado por canDropAt). Antes o traço só
  // sumia, sem dizer por quê.
  const dropBlocked = !!activeItem && !dropIndicator
  useEffect(() => {
    if (!activeItem) return
    const body = document.body
    body.classList.toggle('tree-drag-blocked', dropBlocked)
    body.classList.toggle('tree-dragging', !dropBlocked)
    return () => body.classList.remove('tree-drag-blocked', 'tree-dragging')
  }, [activeItem, dropBlocked])

  // A lista rola sozinha quando o arraste encosta na borda (auto-scroll do
  // dnd-kit) sem o ponteiro se mexer, e sem pointermove o traço ficava preso
  // na linha de antes, que subia junto — o item caía longe do cursor.
  const handleTreeScroll = () => {
    updateRange()
    updateSticky()
    // O "…" fecha quando a linha dele sai da tela, como um menu de sistema.
    // Antes ele sumia com a linha e reabria sozinho ao rolar de volta.
    const el = scrollRef.current
    const menuIndex = openActionMenuId ? rowIndexById.get(openActionMenuId) : undefined
    if (el && menuIndex !== undefined) {
      const top = menuIndex * TREE_ROW_HEIGHT - el.scrollTop
      if (top <= -TREE_ROW_HEIGHT || top >= el.clientHeight) setOpenActionMenuId(null)
    }
    if (activeItem) updateDropIndicator()
  }

  const handleDragOver = (_event: DragOverEvent) => updateDropIndicator()
  const handleDragMove = (_event: DragMoveEvent) => updateDropIndicator()

  // Fim do arraste, solto ou cancelado. O cancelar (Esc no meio do arraste)
  // só apagava o traço: activeItem ficava preso, então o cursor de arrastar
  // não saía do body e o traço voltava a seguir o mouse até o próximo
  // arraste.
  const resetDrag = () => {
    dragNodesRef.current = []
    setActiveItem(null)
    setDropIndicator(null)
    pointerYRef.current = null
    pointerXRef.current = null
    dragStartXRef.current = null
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active } = event
    const indicator = dropIndicator
    const group = dragNodesRef.current

    resetDrag()

    // O alvo é o do indicador (o que estava desenhado na tela), não o `over`
    // do dnd-kit — ver o comentário em updateDropIndicator.
    if (!indicator) return

    const targetId = indicator.targetId ?? indicator.id
    if (active.id === targetId) return

    if (group.length > 1) {
      const ids = group.map((n) => n.id)
      moveGroupWithUndo(ids, moveNodes(items, ids, targetId, indicator.targetPosition ?? indicator.position))
      return
    }

    const updated = moveNode(
      items,
      active.id as string,
      targetId,
      indicator.targetPosition ?? indicator.position
    )
    moveWithUndo(active.id as string, updated)
  }

  return (
    <div className="h-full flex flex-col pb-2"> 
      <TreeSearch value={search} onChange={setSearch} onArrowDown={focusTree} onEnter={openFirstResult} actions={toolbar} />

      {/* Uma linha só pro caminho da aba aberta e pros filtros: em linhas
          separadas, o topo comia quase o espaço de três pastas antes da
          primeira collection. */}
      {((showBreadcrumb && breadcrumb) || filterBarMarkers.length > 0 || hasPending || starred.length > 0) && (
      <div ref={favoritesRef} className="relative flex shrink-0 items-start gap-2 px-2 pb-1.5 min-w-0">
      {/* Onde está a PASTA da aba aberta: Collection › Pasta. A request em si
          não entra mais aqui — o nome dela já aparece, editável, no
          cabeçalho da aba. Cada parte leva até o item na árvore (abre as
          pastas e rola até ele). */}
      {showBreadcrumb && breadcrumb && (
        <nav
          aria-label="Open item location"
          className="flex h-[19px] flex-1 items-center gap-0.5 px-1 text-[11px] text-pm-text-muted min-w-0 overflow-hidden"
        >
          {breadcrumb.map((node, i) => (
            <span key={node.id} className={`flex items-center gap-0.5 ${i === breadcrumb.length - 1 ? 'min-w-0 shrink' : 'min-w-0 shrink-[2]'}`}>
              {i > 0 && <ChevronRight size={10} className="shrink-0 opacity-60" />}
              <button
                type="button"
                onClick={() => {
                  focusItemById(node.id)
                  // A request em si não tem mais o próprio segmento aqui (o
                  // nome dela já aparece, editável, no cabeçalho da aba) —
                  // mas clicar no caminho ainda precisa trazer de volta a
                  // aba aberta, mesmo escondida por um filtro de marcador.
                  if (activeRequestId) reveal(activeRequestId)
                }}
                title={node.name}
                className={`truncate hover:text-pm-text hover:underline cursor-pointer ${i === breadcrumb.length - 1 ? 'text-pm-text-secondary' : ''}`}
              >
                {node.name}
              </button>
            </span>
          ))}
        </nav>
      )}

      {/* Barra de marcadores: só os que estão em uso, logo abaixo da busca.
          Chip aceso = filtrando. Vários acesos é OU — "flaky ou smoke" é o
          que se quer ao varrer; E deixaria quase tudo vazio. */}
      {(filterBarMarkers.length > 0 || hasPending || starred.length > 0) && (
        <div className={`flex flex-wrap items-center gap-1 ${showBreadcrumb ? 'max-w-[65%] shrink-0 justify-end' : 'flex-1'}`}>
          {/* Some quando não há nada a enviar: um filtro que esvazia a
              árvore não ajuda ninguém. */}
          {starred.length > 0 && (
            <button
              type="button"
              onClick={() => setFavoritesOpen(open => !open)}
              aria-expanded={favoritesOpen}
              aria-haspopup="menu"
              title="Favorites"
              className={`flex items-center gap-1 rounded-full border px-2 py-[2px] text-[10.5px] transition-colors ${
                favoritesOpen
                  ? 'border-amber-400 bg-amber-400/15 text-pm-text'
                  : 'border-pm-border text-pm-text-muted hover:text-pm-text'
              }`}
            >
              <Star size={10} className="shrink-0 text-amber-400 fill-amber-400" />
              <span className="tabular-nums">{starred.length}</span>
            </button>
          )}
          {hasPending && (
            <button
              onClick={toggleChangedOnly}
              aria-pressed={changedOnly}
              title={changedOnly ? 'Show everything again' : 'Show only what was not pushed to GitHub yet'}
              className={`flex items-center gap-1.5 rounded-full border px-2 py-[2px] text-[10.5px] transition-colors ${
                changedOnly
                  ? 'border-amber-400 bg-amber-400/15 text-pm-text'
                  : 'border-pm-border text-pm-text-muted hover:text-pm-text'
              }`}
            >
              <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-amber-400" />
              Changed
              {changedIds.size > 0 && <span className="tabular-nums">{changedIds.size}</span>}
            </button>
          )}
          {filterBarMarkers.map(marker => {
            const on = activeFilterIds.includes(marker.id)
            return (
              <button
                key={marker.id}
                onClick={() => toggleFilterMarker(marker.id)}
                title={on ? `Stop filtering by "${marker.name}"` : `Filter by "${marker.name}"`}
                className={`flex items-center gap-1.5 rounded-full border px-2 py-[2px] text-[10.5px] transition-colors ${
                  on
                    ? 'border-transparent text-pm-text'
                    : 'border-pm-border text-pm-text-muted hover:text-pm-text'
                }`}
                style={on ? { backgroundColor: `${marker.color}28`, borderColor: marker.color } : undefined}
              >
                <MarkerGlyph color={marker.color} size={11} className="shrink-0" />
                <span className="max-w-[110px] truncate">{marker.name}</span>
              </button>
            )
          })}
          {(activeFilterIds.length > 0 || changedOnly) && (
            <button
              onClick={() => { setFilterMarkerIds([]); setChangedOnly(false) }}
              className="px-1 text-[10.5px] text-pm-text-muted hover:text-pm-text"
            >
              Clear
            </button>
          )}
        </div>
      )}
      {favoritesOpen && starred.length > 0 && (
        <div
          role="menu"
          aria-label="Favorites"
          className="absolute left-2 right-2 top-full z-30 -mt-1 max-h-[260px] overflow-y-auto rounded-md border border-pm-border bg-pm-surface p-1 shadow-xl shadow-black/40"
        >
          {starred.map(({ item, rootName }) => (
            <button
              key={item.id}
              type="button"
              // Escolhendo uma pasta, o favorito segue a regra da linha:
              // pasta escolhe, o resto não é alvo.
              disabled={folderPickMode && item.type !== 'folder'}
              onClick={() => {
                setFavoritesOpen(false)
                if (folderPickMode) onPickFolder?.(item.id)
                else openFavorite(item)
              }}
              title={rootName ? `${rootName} / ${item.name}` : item.name}
              role="menuitem"
              className="flex h-[24px] w-full items-center gap-1.5 rounded-[5px] px-2 text-left text-[12px] text-pm-text hover:bg-pm-hover cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent"
            >
              <Star size={11} className="shrink-0 text-amber-400 fill-amber-400" />
              {item.type === 'folder' ? (
                <Folder size={12} className="shrink-0 text-pm-text-muted" />
              ) : item.type === 'example' ? (
                <FileText size={11} className="shrink-0 text-pm-text-muted" />
              ) : (
                <span
                  className="shrink-0 font-mono text-[9px] font-semibold"
                  style={{ color: methodMeta(item).color }}
                >
                  {methodMeta(item).label}
                </span>
              )}
              <span className="truncate">{item.name}</span>
              {rootName && (
                <span className="ml-auto shrink-0 max-w-[45%] truncate text-[10px] text-pm-text-muted">
                  {rootName}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      </div>
      )}


      {/* As "setinhas" nativas repetidas que apareciam aqui não eram do
          scrollbar deste container — vinham de cada linha da árvore
          (TreeNode) tendo overflow-x-hidden sem overflow-y explícito, o
          que fazia o WebView2 tratar cada linha como sua própria caixa de
          rolagem vertical. Corrigido usando overflow-x: clip nas linhas
          (TreeNode.tsx), que não cria contexto de rolagem. Este container
          agora pode expor a scrollbar normalmente. */}
      <div className="relative flex-1 min-h-0">
      {sticky && flatRows[sticky.index] && (
        <button
          type="button"
          tabIndex={-1}
          data-tree-sticky
          onClick={() => {
            const el = scrollRef.current
            const id = flatRows[sticky.index].item.id
            if (el) el.scrollTop = sticky.index * TREE_ROW_HEIGHT
            setFocusedId(id)
            el?.focus({ preventScroll: true })
          }}
          title={`${flatRows[sticky.index].item.name} — go to the top of this collection`}
          className="absolute left-0 right-2 z-20 flex items-center border-b border-pm-border/60 bg-pm-sidebar pr-2 text-left text-[12px] text-pm-text hover:bg-pm-hover cursor-pointer"
          style={{ top: sticky.offset, height: TREE_ROW_HEIGHT }}
        >
          {/* Mesmo recuo da linha da collection: espaço, seta, ícone. */}
          <span className="shrink-0" style={{ width: 12 }} />
          <span className="flex shrink-0 items-center justify-center text-pm-text-muted" style={{ width: 16 }}>
            <ChevronRight size={11} style={{ transform: 'rotate(90deg)' }} />
          </span>
          <Layers size={13} className="mr-1.5 shrink-0 text-pm-text-muted" />
          <span className={`truncate ${flatRows[sticky.index].item.id === activeRootId ? 'font-semibold' : ''}`}>
            {flatRows[sticky.index].item.name}
          </span>
        </button>
      )}
      <div
        ref={scrollRef}
        className="tree-scroll h-full overflow-y-auto overflow-x-hidden outline-none"
        onContextMenu={handleBackgroundContextMenu}
        onClick={handleClearSelection}
        // Navegação por teclado: ↑↓ Home End, → abre / entra, ← fecha / sobe
        // pro pai, Enter abre, F2 renomeia, Del apaga, Ctrl+C / Ctrl+V.
        tabIndex={0}
        role="tree"
        aria-label="Collections"
        aria-multiselectable
        aria-activedescendant={treeFocused && currentRowId ? treeRowDomId(currentRowId) : undefined}
        onScroll={handleTreeScroll}
        onKeyDown={handleTreeKeyDown}
        onFocus={handleTreeFocus}
        onBlur={handleTreeBlur}
      >
        {uniqueFilteredItems.length === 0 ? (
          <div className="px-4 py-6 text-[12px] text-pm-text-muted">
            {isSearching ? (
              <>
                {/* Sem texto digitado, quem esvaziou foi um chip: a frase com
                    aspas vazias não dizia o quê. */}
                {search.trim() ? (
                  <>No results for <b className="text-pm-text-secondary">&ldquo;{search.trim()}&rdquo;</b>.</>
                ) : (
                  'Nothing matches the filter.'
                )}
                <button
                  type="button"
                  onClick={() => { setSearch(''); setFilterMarkerIds([]); setChangedOnly(false) }}
                  className="ml-1 text-[#3794ff] hover:underline cursor-pointer"
                >
                  Clear filter
                </button>
              </>
            ) : (
              'No collections yet. Use + to create one or the import button to bring one from Postman.'
            )}
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragMove={handleDragMove}
            onDragEnd={handleDragEnd}
            onDragCancel={resetDrag}
          >
            <SortableContext items={rootIds} strategy={verticalListSortingStrategy}>
              {/* Só a janela do scroll é desenhada (ver treeRows): o espaçador
                  tem a altura da lista inteira e cada linha é posicionada no
                  seu lugar. Com 800+ itens abertos o DOM fica em ~60 linhas. */}
              <div role="presentation" style={{ position: 'relative', height: flatRows.length * TREE_ROW_HEIGHT }}>
                {renderedIndexes.map(index => {
                  const row = flatRows[index]
                  const id = row.item.id
                  return (
                    <div
                      key={row.key}
                      role="none"
                      style={{ position: 'absolute', top: index * TREE_ROW_HEIGHT, left: 0, right: 0, height: TREE_ROW_HEIGHT }}
                    >
                      <TreeNode
                        item={row.item}
                        depth={row.depth}
                        hasChildren={row.hasChildren}
                        isOpen={row.isOpen}
                        posInSet={row.posInSet}
                        setSize={row.setSize}
                        isActive={activeRequestId === id}
                        containsActive={row.depth === 0 && activeRootId === id}
                        isSelected={selectedIds.has(id)}
                        isCut={cutIds.has(id)}
                        activeGuideLevel={guide && index >= guide.start && index < guide.end ? guide.level : undefined}
                        isFocused={treeFocused && currentRowId === id}
                        isPendingPush={row.depth === 0 ? pendingPushIds?.has(id) : undefined}
                        pendingCount={row.depth === 0 ? pendingChanges?.get(id)?.count : undefined}
                        isChanged={row.depth > 0 && changedIds.has(id)}
                        isCreated={row.depth > 0 && createdIds.has(id)}
                        changedInside={row.isOpen ? undefined : changedInside.get(id)}
                        requestCount={shownRequestCounts.get(id)}
                        totalRequests={isSearching ? requestTotals.get(id) : undefined}
                        onRequestSelect={handleRowSelect}
                        actions={actionsWithImport}
                        dropIndicator={dropIndicator?.id === id ? dropIndicator : null}
                        onToggleSelect={handleToggleSelect}
                        onRangeSelect={handleRangeSelect}
                        onRowContextMenu={handleRowContextMenu}
                        onSetExpanded={setExpanded}
                        onRowFocus={handleRowFocus}
                        renameRequested={renamingId === id}
                        onRenameHandled={handleRenameHandled}
                        searchTokens={searchTokens}
                        markerMap={markerMap}
                        onMarkerClick={onMarkersChange ? handleMarkerClick : undefined}
                        markerCatalog={markerCatalog}
                        onToggleMarker={handleToggleMarker}
                        onCreateMarker={handleCreateMarker}
                        onRecolorMarker={handleRecolorMarker}
                        onManageMarkers={onMarkersChange ? openManageMarkers : undefined}
                        onSaveDescription={handleSaveDescription}
                        onOpenDocs={handleOpenDocs}
                        actionMenuOpen={openActionMenuId === id}
                        actionMenuView={actionMenuView}
                        onActionMenuOpenChange={handleActionMenuOpenChange}
                        folderPickMode={folderPickMode}
                        onPickFolder={onPickFolder}
                      />
                    </div>
                  )
                })}
              </div>
            </SortableContext>

            <DragOverlay
              dropAnimation={{
                duration: 150,
                easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)',
              }}
            >
              {activeItem && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    height: '22px',
                    padding: '0 8px',
                    borderRadius: '3px',
                    background: '#2c313a',
                    border: '1px solid #404754',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.5), 0 1px 4px rgba(0,0,0,0.3)',
                    fontSize: '12px',
                    color: '#c9d1d9',
                    width: '100%',
                    cursor: 'grabbing',
                    userSelect: 'none',
                    opacity: 0.97,
                  }}
                >
                  <GripVertical size={11} style={{ color: '#6b7280', flexShrink: 0 }} />

                  {activeItem.type === 'folder' ? (
                    <Folder size={13} style={{ color: '#6b7280', flexShrink: 0 }} />
                  ) : activeItem.type === 'example' ? (
                    <FileText size={11} style={{ color: '#6b7280', flexShrink: 0 }} />
                  ) : (
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        width: '38px',
                        flexShrink: 0,
                        color: methodMeta(activeItem).color,
                      }}
                    >
                      {methodMeta(activeItem).label}
                    </span>
                  )}

                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeItem.name}
                  </span>
                  {dragNodesRef.current.length > 1 && (
                    <span className="ml-auto shrink-0 rounded px-1 text-[10px] font-semibold" style={{ background: "#3c89e0", color: "#fff" }}>
                      {dragNodesRef.current.length} items
                    </span>
                  )}
                </div>
              )}
            </DragOverlay>
          </DndContext>
        )}
      </div>
      </div>

      {curlDialogParentId && (
        <ImportCurlDialog
          open={!!curlDialogParentId}
          onClose={() => setCurlDialogParentId(null)}
          onImport={(parsedRequest) => {
            const id = actions.createRequestFromCurl(curlDialogParentId, parsedRequest)
            recordCreated('Imported', [id], curlDialogParentId)
            // Como um "New Request": aparece com filtro, abre a pasta e
            // recebe o foco. Sem rename — o nome vem da URL importada.
            afterCreate(curlDialogParentId, id, false)
            setCurlDialogParentId(null)
          }}
        />
      )}

      {contextMenu && (
        <TreeContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          targetItem={contextMenu.item}
          selectionCount={selectionCount}
          canPaste={contextMenu.canPaste}
          onCopy={() => handleCopySelected(contextMenu.item?.id)}
          onCopyLink={
            contextMenu.item
              ? () => {
                  const path = itemPathText(items, contextMenu.item!.id)
                  if (path) copyText(path, 'Link')
                }
              : undefined
          }
          onCut={folderPickMode ? undefined : () => cutItems(contextMenu.item?.id)}
          onRename={
            contextMenu.item ? () => setRenamingId(contextMenu.item!.id) : undefined
          }
          onPaste={handlePaste}
          onPasteBeside={contextMenu.item ? handlePasteBeside : undefined}
          move={contextMenu.item ? buildMoveActions(contextMenu.item.id, uniqueFilteredItems) : undefined}
          // Da árvore inteira: com a busca ativa o menu recebe a pasta
          // podada, e a numeração renomeia todos os filhos, não só os
          // que aparecem.
          numberableCount={
            contextMenu.item ? findNodeById(items, contextMenu.item.id)?.item?.length ?? 0 : 0
          }
          onNumberChildren={
            contextMenu.item?.type === 'folder'
              ? () => handleNumberChildren(contextMenu.item!.id)
              : undefined
          }
          openAllCount={contextOpenAll.length}
          onOpenAll={
            onOpenAllRequests ? () => onOpenAllRequests(contextOpenAll) : undefined
          }
          onDelete={() => deleteNodes(contextDeleteTargets)}
          deleteHasFolder={contextDeleteTargets.some(n => n.type === 'folder')}
          onClose={() => setContextMenu(null)}
        />
      )}

      <FolderDocsDialog
        folder={docsFolderId ? findNodeById(items, docsFolderId) ?? null : null}
        onSave={handleSaveDescription}
        onOpenRequestDocs={onOpenRequestDocs}
        onOpenAiPanel={onOpenAiPanel}
        onClose={() => setDocsFolderId(null)}
      />

      {openMarker && markerMap.has(openMarker.markerId) && (
        <MarkerPopover
          x={openMarker.x}
          y={openMarker.y}
          marker={{ id: openMarker.markerId, ...markerMap.get(openMarker.markerId)! }}
          itemName={openMarker.itemName}
          // Lido da árvore a cada render, não congelado na abertura: o
          // mesmo item pode ser editado por outro caminho com isto aberto.
          note={markerNote(findNodeById(items, openMarker.itemId) ?? ({} as CollectionItem), openMarker.markerId)}
          onSaveNote={text => handleSaveMarkerNote(openMarker.itemId, openMarker.markerId, text)}
          onRemove={() => handleRemoveMarkerHere(openMarker.itemId, openMarker.markerId)}
          onClose={() => setOpenMarker(null)}
        />
      )}

      {onMarkersChange && (
        <MarkersDialog
          open={managingMarkers}
          catalog={markerCatalog}
          counts={markerUsage}
          onChange={onMarkersChange}
          onDelete={handleDeleteMarker}
          onClose={() => setManagingMarkers(false)}
        />
      )}

      {/* Confirmação da tecla Delete — é o único gesto sem um menu aberto
          onde confirmar em linha (os menus "…" e de clique direito
          confirmam dentro de si mesmos). */}
      <AlertDialog
        open={!!pendingDelete}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDelete(null)
            requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }))
          }
        }}
      >
        {/* Mesmo visual dos outros modais de confirmação (ModalCard, ex. o
            "Remove from GitHub?"): o AlertDialogContent puro ficou sem borda
            quando o ring do shadcn saiu, e o rodapé/botões usavam os tokens
            do shadcn em vez dos pm-*. Os `!` vencem as classes do Button,
            que o asChild junta por concatenação (sem tailwind-merge). flex no
            lugar do grid da base: num grid, o título longo esticava a coluna
            e empurrava o botão Delete pra fora do card. */}
        <AlertDialogContent className="flex flex-col w-[380px] max-w-[380px]! gap-0 p-0 overflow-hidden rounded-lg border border-pm-border bg-pm-surface text-pm-text shadow-2xl font-sans">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-pm-border">
            <span className="w-[22px] h-[22px] shrink-0 rounded-md bg-rose-500/15 text-rose-400 flex items-center justify-center">
              <Trash2 size={13} />
            </span>
            <AlertDialogTitle className="min-w-0 flex-1 text-[13px] font-semibold text-pm-text truncate" title={pendingDelete?.length === 1 ? pendingDelete[0]?.name : undefined}>
              {pendingDelete && pendingDelete.length > 1
                ? `Delete ${pendingDelete.length} items?`
                : `Delete "${pendingDelete?.[0]?.name ?? ''}"?`}
            </AlertDialogTitle>
          </div>
          <div className="px-4 py-3">
            <AlertDialogDescription className="text-[12px] text-pm-text-muted leading-relaxed text-left">
              {pendingDelete?.some(n => n.type === 'folder')
                ? 'Everything inside will be deleted too. You can undo it right after.'
                : 'You can undo it right after.'}
            </AlertDialogDescription>
          </div>
          <div className="flex gap-2 px-4 py-3 border-t border-pm-border bg-pm-hover/20">
            <AlertDialogCancel
              variant="ghost"
              className="flex-1 h-[32px]! rounded-md! text-xs! font-semibold cursor-pointer border! border-pm-border! bg-pm-hover! text-pm-text! hover:bg-pm-row-active! transition-colors"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="ghost"
              onClick={confirmDelete}
              className="flex-1 h-[32px]! rounded-md! text-xs! font-semibold cursor-pointer border-none! bg-rose-600! text-white! hover:bg-rose-500! transition-colors"
            >
              Delete
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Escolhas do "Export as HTML runner". `key` remonta a janela a cada
          pasta, pra ela abrir sempre com o environment ativo de agora. */}
      <MissingVariablesDialog
        open={!!checkVarsItem}
        title={checkVarsItem?.name ?? ''}
        requests={checkVarsRequests}
        environments={environments}
        initialEnvId={activeEnv?.id ?? null}
        onOpenRequest={request => focusItemById(request.id)}
        onSetVariable={(envId, key, value) => patchEnvironmentVariables(envId, {}, { [key]: value })}
        onClose={() => setCheckVarsId(null)}
      />

      <ExportFlowHtmlDialog
        key={exportHtmlItem?.id ?? 'closed'}
        item={exportHtmlItem}
        environments={environments}
        activeEnvId={activeEnv?.id ?? null}
        onCancel={() => setExportHtmlId(null)}
        onExport={choice => { if (exportHtmlItem) void runExportFlowHtml(exportHtmlItem, choice) }}
      />

      {/* Credencial literal achada antes do Export (ver scanTree) — avisa e
          deixa escolher, em vez de incluir no arquivo sem avisar. Dialog
          arrastável (não AlertDialog) de propósito: clicar num achado abre o
          item na árvore SEM fechar, pra revisar vários sem reabrir a tela
          toda vez — e pra isso dar certo com a árvore por baixo, precisa dar
          pra tirar o diálogo do caminho. */}
      <ExportSecretsDialog
        // Estado do diálogo (linha marcada) é de UM pedido de export: um
        // novo pedido começa sem nada marcado.
        key={pendingExportId ?? 'none'}
        item={pendingExportItem}
        onOpenItem={focusItemById}
        onCancel={closeExportSecrets}
        onExport={exportDespiteSecrets}
        onExportWithoutSecrets={exportWithoutSecrets}
      />

    </div>
  )
}

