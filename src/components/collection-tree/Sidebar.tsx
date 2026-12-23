'use client'

import type { PendingDetail } from './CollectionTree'
import React, {
  useRef,
  useState,
} from 'react'

import {
  ChevronsDownUp,
  Plus,
  Upload,
  FileJson,
  Globe2,
  X,
} from 'lucide-react'

import { CollectionTree } from './CollectionTree'
import { CollectionItem } from '@/app/types/CollectionItem'
import type { Marker } from '@/lib/markers'
import { parsePostmanCollection } from '@/utils/postmanParser'
import { parseOpenApi, detectOpenApiVersion } from '@/lib/openapiParser'
import { isHar, parseHar } from '@/lib/har/parseHar'
import { isRunReport, parseRunReport } from '@/lib/flowHtml/parseRunReport'
import { parsePostmanImport, type ImportResult } from '@/components/usePostmanImport'
import { toast } from 'sonner'
import { useEnvironment } from '@/components/EnvironmentContext'
import { Environment } from '@/app/types/Environment'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// Avisos do import. Eram alert(): a janela do sistema, que trava o app até o
// OK e não deixa copiar o texto. Ficam na tela até serem fechados — dizem o
// que não veio no arquivo, e isso não se lê em 5 segundos.
function importNotice(kind: 'error' | 'warning', title: string, lines: string[] = []) {
  toast[kind](title, {
    description:
      lines.length > 0 ? (
        <div className="max-h-48 select-text overflow-y-auto whitespace-pre-line">{lines.join('\n')}</div>
      ) : undefined,
    duration: Infinity,
  })
}

const importedWithNotes = (name: string, notes: string[]) => {
  if (notes.length > 0) importNotice('warning', `Imported "${name}"`, notes)
}

const UNREADABLE = 'It must be a valid JSON: a Postman collection or environment, OpenAPI or HAR.'

interface SidebarProps {
  collections: CollectionItem[]

  // Collections com alteração local ainda não enviada pro GitHub.
  pendingPushIds?: Set<string>
  // O que mudou em cada uma delas desde a última sincronização (contagem
  // no ponto e marca nos itens) — ver lib/syncBase.pendingChanges.
  pendingChanges?: Map<string, PendingDetail>
  // Workspace aberto: a árvore lembra filtro e rolagem de cada um.
  workspaceKey?: string

  setCollections: React.Dispatch<
    React.SetStateAction<CollectionItem[]>
  >

  activeId?: string

  onRequestSelect: (item: CollectionItem) => void
  // "Edit docs" do menu "…": abre a request na aba Docs.
  onOpenRequestDocs?: (item: CollectionItem) => void
  onOpenAiPanel?: (prompt: string) => void
  // Abre todas as requests de uma pasta em abas.
  onOpenAllRequests?: (requests: CollectionItem[]) => void
  onRenameItem?: (id: string, newName: string) => void
  onRunCollection?: (item: CollectionItem) => void
  onLoadTestItem?: (item: CollectionItem) => void
  onPushCollection?: (item: CollectionItem) => void
  onOpenSync?: (item: CollectionItem) => void
  onAddExampleItem?: (item: CollectionItem) => void
  // Modo "escolher pasta" — usado pelo botão "Convert to Flow" do
  // TabSessionSelector (ver AppLayout.tsx). Enquanto ativo, a árvore
  // inteira vira um seletor de pasta destino: clicar numa pasta chama
  // onPickFolder, itens que não são pasta ficam esmaecidos/desabilitados.
  folderPickMode?: boolean
  pickerLabel?: string
  onPickFolder?: (id: string) => void
  onCancelPicker?: () => void

  // Catalogo de marcadores do workspace (ver lib/markers.ts) — do
  // AppLayout, que e quem persiste.
  markers?: Marker[]
  onMarkersChange?: (markers: Marker[]) => void
  // Repassado direto pro CollectionTree — ver o prop de mesmo nome lá.
  focusRequest?: { id: string; nonce: number } | null
  /** Altura das linhas da árvore, do skin. */
  treeRowHeight?: number
}

//const STORAGE_KEY = 'postman_clone_collections'

export default function Sidebar({
  collections,
  setCollections,
  activeId,
  onRequestSelect,
  onOpenRequestDocs,
  onOpenAiPanel,
  onOpenAllRequests,
  onRenameItem,
  onRunCollection,
  onLoadTestItem,
  onPushCollection,
  onOpenSync,
  onAddExampleItem,
  folderPickMode,
  pickerLabel,
  onPickFolder,
  onCancelPicker,
  markers,
  onMarkersChange,
  pendingPushIds,
  pendingChanges,
  workspaceKey,
  focusRequest,
  treeRowHeight,
}: SidebarProps) {
  const { importEnvironment } = useEnvironment()
  const collectionFileInputRef = useRef<HTMLInputElement>(null)
  const environmentFileInputRef = useRef<HTMLInputElement>(null)
  // Cada incremento fecha todas as pastas da árvore (ver CollectionTree).
  const [collapseAllToken, setCollapseAllToken] = useState(0)
  const [createdCollection, setCreatedCollection] = useState<{ id: string; nonce: number; rename?: boolean } | null>(null)

  // Collection importada (Postman, OpenAPI, HAR, relatório de run): a árvore
  // revela e foca, sem rename. Com a busca ativa ela nascia escondida, e o
  // import parecia não ter feito nada.
  const addImportedCollection = (collection: CollectionItem) => {
    setCollections(prev => [...prev, collection])
    setCreatedCollection(prev => ({ id: collection.id, nonce: (prev?.nonce ?? 0) + 1, rename: false }))
  }

 // const hydrated = useRef(false)

  // useEffect(() => {
  //   try {
  //     const saved =
  //       localStorage.getItem(STORAGE_KEY)

  //     if (saved) {
  //       const parsed: CollectionItem[] =
  //         JSON.parse(saved)

  //       setCollections(parsed)
  //     }
  //   } catch (err) {
  //     console.log(
  //       'Failed to load collections:',
  //       err
  //     )
  //   } finally {
  //     hydrated.current = true
  //   }
  // }, [setCollections])

  /*
   * SAVE
   */
  // useEffect(() => {
  //   if (!hydrated.current) return

  //   try {
  //     localStorage.setItem(
  //       STORAGE_KEY,
  //       JSON.stringify(collections)
  //     )
  //   } catch (err) {
  //     console.log(
  //       'Failed to save collections:',
  //       err
  //     )
  //   }
  // }, [collections])

  /*
   * IMPORT DE RELATÓRIO DE RUN (o HTML que o Collection Runner exporta):
   * cada passo vira uma request, com a resposta como Saved Example.
   */
  const importRunReport = (text: string, fileName: string) => {
    const result = parseRunReport(text, fileName.replace(/\.html?$/i, ''))
    if (!result.collection) {
      importNotice('error', `Could not import "${fileName}"`, result.warnings)
      return
    }
    addImportedCollection(result.collection)
    importedWithNotes(result.collection.name, result.warnings)
  }

  /** HTML que não é relatório de run: diz o que o arquivo precisa ser. */
  const notAReport = (fileName: string) =>
    importNotice('error', `"${fileName}" is not a DevFlow run report`, [
      'Export one in the Collection Runner (the HTML button after a run) and drop it here.',
    ])

  /*
   * IMPORT DE HAR (HTTP Archive — DevTools do Chrome, Fiddler, Charles...)
   * Também decidido pelo conteúdo (`log.entries`), não pela extensão.
   */
  const importHar = (parsed: unknown, fileName: string) => {
    const result = parseHar(parsed, fileName.replace(/\.(har|json)$/i, ''))
    if (!result.collection) {
      importNotice('error', `Could not import "${fileName}"`, result.warnings)
      return
    }
    addImportedCollection(result.collection)
    importedWithNotes(result.collection.name, result.warnings)
  }

  /*
   * IMPORT COLLECTION
   */
  const handleImport = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0]

    if (!file) return

    // Mesmo caminho do arrastar-e-soltar: importa o que o arquivo tiver. Eram
    // duas cópias do mesmo código, e esta recusava um environment com o
    // alert() do parser.
    processImportFile(file)
    e.target.value = ''
  }

  /*
   * Depois de importar uma collection do Postman: as variáveis da collection
   * (o DevFlow não tem esse nível) viram um environment, pra {{baseUrl}} e
   * companhia continuarem resolvendo; e os avisos do que não deu pra trazer
   * como estava aparecem — antes só apareciam quando NADA era importado.
   */
  const afterPostmanImport = (result: ImportResult, fileName: string) => {
    const notes = [...result.warnings]
    const variables = result.collectionVariables ?? []
    if (variables.length > 0) {
      const name = `${result.collectionName ?? fileName.replace(/\.json$/i, '')} variables`
      importEnvironment({
        id: crypto.randomUUID(),
        name,
        values: variables.map(v => ({
          id: crypto.randomUUID(),
          key: v.key,
          value: v.value,
          type: v.type,
          enabled: v.enabled,
        })),
      })
      notes.unshift(
        `The collection's ${variables.length} variable(s) became the environment "${name}", now selected.`
      )
    }
    importedWithNotes(result.collectionName ?? fileName, notes)
  }

  // Importa e avisa: um environment não aparece na árvore, e sem o aviso
  // parecia que nada tinha sido importado.
  const importEnvironments = (environments: NonNullable<ImportResult['environments']>) => {
    environments.forEach(env => {
      const imported: Environment = {
        // Id novo: importar o mesmo arquivo duas vezes criava dois
        // environments com o MESMO id — editar ou apagar um mexia no outro.
        id: crypto.randomUUID(),
        name: env.name,
        values: env.values.map(v => ({
          id: crypto.randomUUID(),
          key: v.key,
          value: v.value,
          type: v.type,
          enabled: v.enabled,
          description: v.description,
        })),
      }
      importEnvironment(imported)
    })
    const names = environments.map(env => `"${env.name}"`).join(', ')
    toast.success(`${environments.length === 1 ? 'Environment' : 'Environments'} ${names} imported`)
  }

  /*
   * IMPORT ENVIRONMENT
   * Aceita os mesmos formatos que o import de collection (Postman Environment
   * Export { name, values }, array de ambientes, ou o wrapper { environments }),
   * via o mesmo parser usado no sync com o GitHub.
   */
  const handleImportEnvironment = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0]

    if (!file) return

    const reader = new FileReader()

    reader.onload = (event) => {
      try {
        const text = event.target?.result as string
        const parsed = JSON.parse(text)
        const result = parsePostmanImport(parsed)

        if (!result.environments || result.environments.length === 0) {
          importNotice('error', `No environment found in "${file.name}"`)
          return
        }

        importEnvironments(result.environments)
      } catch (err) {
        console.log('Falha ao importar ambiente:', err)
        importNotice('error', `Could not read "${file.name}"`, ['It must be a valid JSON.'])
      } finally {
        e.target.value = ''
      }
    }

    reader.readAsText(file)
  }

  /*
   * IMPORT POR ARRASTAR-E-SOLTAR (collection OU environment)
   *
   * Arrastar não diz de antemão qual dos dois é — por isso usa o MESMO
   * parser que já decide isso pros dois botões de Import (parsePostmanImport)
   * e importa o que o arquivo realmente tiver, um ou os dois ao mesmo tempo
   * (o wrapper { collections, environments } do Sync com GitHub permite os
   * dois no mesmo arquivo). Reaproveita parsePostmanCollection pra não
   * duplicar a lógica de nomear a pasta raiz / trocar os ids.
   */
  const processImportFile = (file: File) => {
    const reader = new FileReader()

    reader.onload = (event) => {
      try {
        const text = event.target?.result as string
        if (/\.html?$/i.test(file.name) || isRunReport(text)) {
          if (isRunReport(text)) importRunReport(text, file.name)
          else notAReport(file.name)
          return
        }
        const parsed = JSON.parse(text)

        // Mesma regra do botão "Import Collection": quem decide o caminho é
        // o conteúdo, não a extensão nem de onde o arquivo veio.
        if (isHar(parsed)) {
          importHar(parsed, file.name)
          return
        }

        if (detectOpenApiVersion(parsed)) {
          const fallbackName = file.name.replace(/\.(json|ya?ml)$/i, '')
          const result = parseOpenApi(parsed, fallbackName)

          if (!result.collection) {
            importNotice('error', `Could not import "${file.name}"`, result.warnings)
            return
          }

          addImportedCollection(result.collection)

          const notes = [...result.warnings]
          if (result.variables.length > 0) {
            notes.unshift(`Base URL: ${result.variables[0].value}`)
          }
          importedWithNotes(result.collection.name, notes)
          return
        }

        const result = parsePostmanImport(parsed)
        let importedSomething = false

        if (result.collections && result.collections.length > 0) {
          const [imported] = parsePostmanCollection(text, file.name, [])
          if (imported) {
            addImportedCollection(imported)
            afterPostmanImport(result, file.name)
          }
          importedSomething = true
        }

        if (result.environments && result.environments.length > 0) {
          importEnvironments(result.environments)
          importedSomething = true
        }

        if (!importedSomething) {
          importNotice('error', `No collection or environment found in "${file.name}"`, result.warnings)
        }
      } catch (err) {
        console.log('Falha ao importar arquivo arrastado:', err)
        importNotice('error', `Could not read "${file.name}"`, [UNREADABLE])
      }
    }

    reader.readAsText(file)
  }

  // Contador, não booleano: arrastar sobre um filho dispara dragLeave do pai
  // antes do dragEnter do filho, e um booleano simples piscaria a sobreposição
  // toda vez que o cursor passasse por cima de qualquer elemento da árvore.
  const dragCounterRef = useRef(0)
  const [isDraggingFile, setIsDraggingFile] = useState(false)

  const handleSidebarDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    if (!e.dataTransfer.types.includes('Files')) return
    dragCounterRef.current += 1
    setIsDraggingFile(true)
  }
  const handleSidebarDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }
  const handleSidebarDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) setIsDraggingFile(false)
  }
  const handleSidebarDrop = (e: React.DragEvent) => {
    e.preventDefault()
    dragCounterRef.current = 0
    setIsDraggingFile(false)
    const dropped = Array.from(e.dataTransfer.files ?? [])
    const accepted = dropped.filter(f => /\.(json|har|html?)$/i.test(f.name))
    accepted.forEach(processImportFile)
    // O que não dá pra importar era ignorado calado: parecia que o arraste
    // não tinha funcionado.
    const refused = dropped.filter(f => !accepted.includes(f))
    if (refused.length > 0) {
      importNotice('error', `Can't import ${refused.map(f => `"${f.name}"`).join(', ')}`, [
        refused.some(f => /\.ya?ml$/i.test(f.name))
          ? 'YAML is not supported yet. Export the OpenAPI document as JSON and drop it here.'
          : 'Drop a .json (Postman or OpenAPI), .har or .html (run report) file.',
      ])
    }
  }

  /*
   * CREATE COLLECTION
   */
  const createCollection = () => {
    const newCollection: CollectionItem =
      {
        id: crypto.randomUUID(),
        name: 'New Collection',
        type: 'folder',
        item: [],
      }

    setCollections((prev) => [
      ...prev,
      newCollection,
    ])
    // A árvore revela, foca e abre o rename (ver createdCollection lá):
    // antes ela nascia sem pedir nome e, com filtro ativo, nem aparecia.
    setCreatedCollection(prev => ({ id: newCollection.id, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  return (
    <div
      className="relative h-full flex flex-col bg-pm-sidebar"
      onDragEnter={handleSidebarDragEnter}
      onDragOver={handleSidebarDragOver}
      onDragLeave={handleSidebarDragLeave}
      onDrop={handleSidebarDrop}
    >
      {/* Sobreposição enquanto arrasta um arquivo por cima — some no drop
          (handleSidebarDrop) ou ao sair da área (handleSidebarDragLeave). */}
      {isDraggingFile && (
        <div className="absolute inset-1.5 z-50 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-pm-accent bg-pm-bg/95 pointer-events-none">
          <Upload size={20} className="text-pm-accent" />
          <span className="text-[12px] font-medium text-pm-text">Drop to import</span>
          <span className="text-[10.5px] text-pm-text-muted">Collection, Environment, HAR or run report (.json, .har, .html)</span>
        </div>
      )}

      {/* Banner do modo "escolher pasta" (Convert to Flow) */}
      {folderPickMode && (
        <div className="mx-2 mb-2 flex items-center justify-between gap-2 rounded-md border border-pm-accent/40 bg-pm-accent/10 px-2.5 py-2 text-[11px] text-pm-text shrink-0">
          <span className="truncate">{pickerLabel ?? 'Select a folder'}</span>
          <button
            onClick={onCancelPicker}
            className="shrink-0 rounded p-0.5 text-pm-text-muted hover:text-pm-text hover:bg-pm-hover cursor-pointer"
            title="Cancel"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Tree */}
      <div className="flex-1 overflow-hidden">
        <CollectionTree
          items={collections}
          activeRequestId={activeId}
          onRequestSelect={
            onRequestSelect
          }
          onOpenRequestDocs={onOpenRequestDocs}
          onOpenAiPanel={onOpenAiPanel}
          onOpenAllRequests={onOpenAllRequests}
          onUpdateItems={setCollections}
          onRename={onRenameItem}
          onRunItem={onRunCollection}
          onLoadTestItem={onLoadTestItem}
          onPushCollection={onPushCollection}
          onOpenSync={onOpenSync}
          onAddExampleItem={onAddExampleItem}
          folderPickMode={folderPickMode}
          onPickFolder={onPickFolder}
          collapseAllToken={collapseAllToken}
          pendingPushIds={pendingPushIds}
          pendingChanges={pendingChanges}
          workspaceKey={workspaceKey}
          markers={markers}
          onMarkersChange={onMarkersChange}
          focusRequest={focusRequest}
          rowHeight={treeRowHeight}
          createdCollection={createdCollection}
          toolbar={
            <>
                {/* Collapse all */}
                <button
                  onClick={() => setCollapseAllToken((n) => n + 1)}
                  title="Collapse all"
                  className="
                    h-7
                    w-6
                    flex
                    items-center
                    justify-center
                    rounded-md
                    text-pm-text-muted
                    hover:text-pm-text
                    hover:bg-pm-hover
                    transition-colors
                    cursor-pointer
                  "
                >
                  <ChevronsDownUp size={14} />
                </button>

                {/* Import (Collection ou Environment) */}
                <input
                  type="file"
                  ref={collectionFileInputRef}
                  accept=".json,.har,.html"
                  onChange={handleImport}
                  className="hidden"
                />
                <input
                  type="file"
                  ref={environmentFileInputRef}
                  accept=".json"
                  onChange={handleImportEnvironment}
                  className="hidden"
                />

                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button
                      title="Import"
                      className="
                        h-7
                        w-6
                        flex
                        items-center
                        justify-center
                        rounded-md
                        text-pm-text-muted
                        hover:text-pm-text
                        hover:bg-pm-hover
                        transition-colors
                        cursor-pointer
                        outline-none
                      "
                    >
                      <Upload size={14} />
                    </button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent align="start" className="w-60 bg-pm-surface border border-pm-border rounded-lg p-1">
                    <DropdownMenuItem
                      onClick={() => collectionFileInputRef.current?.click()}
                      className="rounded-lg text-xs cursor-pointer py-2 px-2.5 gap-2 items-start outline-none focus:bg-pm-hover text-pm-text"
                    >
                      <FileJson size={13} className="text-pm-text-muted mt-0.5" />
                      <span className="flex flex-col gap-0.5">
                        <span>Import Collection</span>
                        <span className="text-[10.5px] font-normal text-pm-text-muted">Postman, OpenAPI/Swagger, HAR</span>
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => environmentFileInputRef.current?.click()}
                      className="rounded-lg text-xs cursor-pointer py-2 px-2.5 gap-2 items-start outline-none focus:bg-pm-hover text-pm-text"
                    >
                      <Globe2 size={13} className="text-pm-text-muted mt-0.5" />
                      <span className="flex flex-col gap-0.5">
                        <span>Import Environment</span>
                        <span className="text-[10.5px] font-normal text-pm-text-muted">Postman environment</span>
                      </span>
                    </DropdownMenuItem>
                    <div className="mt-1 border-t border-pm-border px-2.5 pt-1.5 pb-1 text-[10.5px] text-pm-text-muted">
                      or drag a .json or .har file into the sidebar
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* New Collection */}
                <button
                  onClick={createCollection}
                  title="New Collection"
                  className="
                    h-7
                    w-6
                    flex
                    items-center
                    justify-center
                    rounded-md
                    text-pm-text-muted
                    hover:text-pm-text
                    hover:bg-pm-hover
                    transition-colors
                  "
                >
                  <Plus size={14} />
                </button>
            </>
          }
        />
      </div>
    </div>
  )
}