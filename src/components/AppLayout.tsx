
'use client';

import { storeGet, storeSet } from '@/lib/tauriStore';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { toast } from 'sonner';
import type { OnMount, Monaco } from '@monaco-editor/react';
import '@/lib/monacoLoader';
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import {  Globe,  X,  ChevronDown,  ChevronUp,  ChevronRight,  Download,  Send,  Plus,  Copy,  Check, AlertTriangle, CheckCircle2, XCircle, Settings, Rows2, Columns2, PanelLeft, Save, Code2, MoreHorizontal, Trash2, Clock, Database, ExternalLink, Info, Terminal, ListChecks, Search, History, ChevronsDownUp, ChevronsUpDown, FilePlus2, Pin, PinOff, Sparkles, CopyCheck,} from 'lucide-react';
import { getCurrentWindow, currentMonitor } from '@tauri-apps/api/window';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ModalCard } from '@/components/ui/modal-card';
import { invoke } from "@tauri-apps/api/core";
import { useEnvironment } from '@/components/EnvironmentContext';
import { useTheme } from '@/components/ThemeContext';
import { useSkin } from '@/components/SkinContext';
import { getMonacoThemeName, registerDevflowMonacoThemes } from '@/lib/monacoThemes';
import {  ResizableHandle,  ResizablePanel,  ResizablePanelGroup} from "@/components/ui/resizable";
import { useGroupRef } from "react-resizable-panels";
import Sidebar from "@/components/collection-tree/Sidebar";
import { QuickSwitcher } from "@/components/QuickSwitcher";
import { addNode, removeNode, renameNode, findNodeById, findParentId, findPathToItem, patchNode, pasteNodesBeside, backfillExampleRequests, collectStarMarks, applyStarMarks, findRequestsByName, partitionExisting, setRequestScript, setRequestUrl, type NamedMatch } from "@/components/collection-tree/utils/tree.utils";
import { useAppZoom } from '@/lib/useAppZoom';
import type { SnippetRequest } from '@/lib/codeSnippets';
import { ZoomControl } from '@/components/ZoomControl';
import { useMcpServer } from '@/mcp/useMcpServer';
import type { McpCallEntry } from '@/mcp/mcpCallLog';
import { buildDocsPrompt } from '@/lib/docsPrompt';
import { getLanguage } from '@/lib/i18n/language';
import { McpStatusIndicator } from './McpStatusIndicator';
import { TabMergeNotice } from './TabMergeNotice';
import { TestFailureDiff } from './TestFailureDiff';
import { requestScriptReveal } from './scriptRevealStore';
import { findTestInScripts } from '@/lib/testLocation';
import { McpContext } from '@/mcp/mcpTools';
import { moveItem as moveTreeItem, replaceNodeFields } from '@/mcp/treeEdit';
import { rememberMergeBase, tabsAfterScriptWrite } from '@/lib/mcpMergeBase';
import { isSessionToken, withoutSessionTokens } from '@/lib/jwt';
import { errorCodesOf, expectedBehaviorTests, expectedResponseTests, replaceExpectedBehavior, withExpectedBehavior, withExpectedResponse } from '@/lib/exampleExpectations';
import { useClaudeChat } from '@/claude/useClaudeChat';
import { ClaudeChatPanel } from '@/claude/ClaudeChatPanel';
import { CyberpunkHud } from '@/components/skins/CyberpunkHud';
import { ImageBackdrop } from '@/components/skins/ImageBackdrop';
import { BodyTransparencyButton } from '@/components/BodyTransparencyButton';
import { GamerFight } from '@/components/skins/GamerFight';
import { GamerRun } from '@/components/skins/GamerRun';
import { recordNetlog } from '@/lib/netlogStore';
import { useExtensionHost } from '@/extensions/useExtensionHost';
import { ExtensionSlot } from '@/extensions/ExtensionSlot';
import { ScreenshotScrim } from './ScreenshotScrim';
import { ScreenRecorder } from './ScreenRecorder';
import {
  DEFAULT_SCRIM_SHORTCUTS,
  loadScrimShortcuts,
  matchesCombo,
  SCRIM_SHORTCUTS_CHANGED_EVENT,
  type ScrimShortcuts,
} from '@/lib/scrimShortcuts';
import { RequestEditor } from './RequestEditor';
import { ApiResponse, DataResponse } from '@/app/types/DataResponse';
import { AuthorizationDetails, normalizeAuthType } from '@/app/types/AuthorizationDetails';
import { Tab } from '@/app/types/Tab';
import { sanitizeJsonBodyForSend } from '@/lib/sanitizeJsonBody';
import { buildRequestHeaders, requestHasBody } from '@/lib/defaultHeaders';
import { resolveAfterPreRequest } from '@/lib/preRequestResolution';
import { resolveVariables } from '@/lib/resolveVariables';
import { buildGraphQLRequestBody, tryBuildGraphQLRequestBody } from '@/lib/graphqlBody';
import { ExampleResponseEditor } from './ExampleResponseEditor';
import { statusText } from '@/lib/httpStatus';
import { responseFile } from '@/lib/responseFile';
import { normalizeExampleLanguage } from '@/lib/exampleLanguage';
import { prettyBodyPreservingTemplates } from './CollectionRunner/payloadOverride';
import { listen } from '@tauri-apps/api/event';
import { GrpcRequestPanel } from './Grpc/GrpcRequestPanel';
import { GrpcResponsePanel } from './Grpc/GrpcResponsePanel';
import { GrpcCallResult, GrpcMethodKind, GrpcRequestData, GrpcStreamEvent, GrpcStreamState, emptyGrpcRequest } from '@/app/types/Grpc';
import { TestResult } from '@/app/types/TestResult';

import { CollectionRunnerPanel } from '@/components/CollectionRunner/CollectionRunnerPanel';
import { LoadTestPanel } from '@/components/LoadTest/LoadTestPanel';
import { CollectionItem, ExampleData } from '@/app/types/CollectionItem';
import { CurlModal } from './SlidePanel/CurlModal';
import { buildRequestUrl, disabledParamsToSave, mergeParamsFromUrl, savedQueryParams } from '@/components/helper/buildFinalUrl';
import { formattedJsonBody, responseText } from '@/lib/responseText';
import { diagnoseError, validateResolvedUrl } from '@/lib/resolvedUrl';
import { closeSavedStreams } from '@/lib/grpcStream';
import { HIDDEN_VALUE, isSecretVariable } from '@/mcp/redactSecrets';

// O valor que um script apagou, no aviso do console: o get_console_logs do
// MCP entrega o console ao agente, e um token apagado já não está no
// environment pra ser reconhecido como segredo lá — mascara aqui.
const lostValueText = (key: string, previous: string) => (isSecretVariable(key, previous) ? HIDDEN_VALUE : previous);
import { QueryParam } from '@/app/types/QueryParam';
import { UrlInputWithVariables } from '@/components/Url-components/UrlInputWithVariables';
import { TabBar } from './TabBar';
import { MethodDropdown } from './Url-components/MethodDropdown';
import { TitleBar } from './TitleBar';
import GitHubSync, { GitHubSyncHandle, type ReviewScope, type FetchedVersions } from './GitHubStorageClient';
import { usePostmanImport } from './usePostmanImport';
import { workspaceRemotePath } from '@/lib/githubDirectory';
import { ParsedCurlRequest } from '@/lib/curlParser';
import { ImportCurlDialog } from './SlidePanel/ImportCurlDialog';
import { RequestErrorScreen } from './RequestErrorScreen';
import UserBadge from '@/components/UserBadge'
import { TabSession, TabSessionSelector } from './TabSessionSelector';
import { SettingsModal } from './Settings/SettingsModal';
import { loadCurrentSessionId, loadTabSessions, saveCurrentSessionId, saveTabSessions } from '@/lib/tabSessionsStore';
import { loadTabs, loadTabBases, saveTabs, loadTabGroups, saveTabGroups, loadActiveTabId, saveActiveTabId } from '@/lib/tabsStore';
import { getTabDraft, removeTabDraft, removeTabDrafts } from '@/storage/tabDraftsStore';
import { openSecureLocal } from '@/storage/secureLocal';
import { EditableTitle } from './EditableTitle.';
import EnvironmentSelector from './EnvironmentSelector';
import { loadActiveEnvironmentId, saveActiveEnvironmentId } from '@/lib/activeEnvironmentStore';
import { buildEnvMap } from '@/lib/envMap';
import { urlToCopy, COPY_URL_TITLE } from '@/lib/copyUrl';
import { curlToTabFields, isBlankRequestTab } from '@/lib/curlToTab';
import { parseScriptError } from '@/lib/scriptError';
import { changesBody, getHistoryKeys, isContentUpdate, renameInHistory } from '@/lib/tabHistoryKeys';
import { extractSnapshot, forgetHistory, stepHistory, type TabSnapshot } from '@/lib/tabUndo';
import { isRequestShortcut, undoShortcut } from '@/lib/requestShortcuts';
import { changedFieldLabels, describeChanges } from '@/lib/unsavedChanges';
import { stripTabsForSession, sameSessionTabs } from '@/lib/tabSessions';
import { safeSetItem, sweepDeadKeys } from '@/lib/safeStorage';
import { loadWorkspaceLocalData, loadWorkspaceMarkers, saveWorkspaceCollections, saveWorkspaceEnvironments, saveWorkspaceMarkers } from '@/storage/localSyncStore';
import { type Marker, MARKER_BASE_PREFIX, markerBaseHashes, markerChangeCount, markerChangesFromRemote, markerChangesToSend, markersArriving, mergeCatalogs, purgeOrphans, remapMarkers } from '@/lib/markers';
import {
  markCollectionsPendingPush,
  markEnvironmentsPendingPush,
  markFullPushRequired,
  clearWorkspacePendingPush,
  clearCollectionsPendingPush,
  clearEnvironmentsPendingPush,
  clearFullPushRequired,
  readPendingPush,
  isPendingEmpty,
  EMPTY_PENDING,
  type PendingPush,
} from '@/storage/pendingPushStore';
import { fingerprintRoots, diffRoots, type RootFingerprints } from '@/lib/collectionFingerprint';
import { compareWorkspaces, describeComparison } from '@/lib/remoteComparison';
import { diffTrees, fieldDiffs, filterSubtree, type DiffNode } from '@/lib/collectionDiff';
import { SyncListDialog, detailToItem, type SyncListItem, type SyncListSection } from '@/components/SyncDiff/SyncListDialog';
import type { ItemChange, ReviewDecision } from '@/components/SyncDiff/SyncDiffDialog';
import { loadConflictHistory, recordConflictDecisions } from '@/lib/sync/conflictHistory';
import { syncDiffStrings, useSyncDiffStrings } from '@/lib/i18n/syncDiffStrings';
import type { ChangeDetail, RebaseResult } from '@/lib/sync/rebase';
import type { EnvRebaseResult } from '@/lib/sync/envMerge';
import type { FileShas } from '@/lib/remoteVersions';
import { pruneEmptyGroups, type TabGroup } from '@/lib/tabGroups';
import { canPlaceInFolder, cycleTabId, expandGroupOfTab, neighborAfterClose, placedRequestId, splitCloseAfterSave, splitNeverSaved, tabAfterPlacing } from '@/lib/tabClose';
import { applySelectedChanges } from '@/lib/applyDiff';
import { diffEnvironments, applyEnvironmentChanges } from '@/lib/environmentDiff';
import { nodeHashes, recordSyncBase, loadSyncBase, clearSyncBase, reviewedBase, currentSyncRemote, deleteSyncBase, markSyncRemote, moveSyncBase, syncRemoteChanged, matchesSyncBase, adoptedRemoteBase, pendingChanges as pendingChangesSince, type NodeHashes } from '@/lib/syncBase';
import type { PendingDetail } from '@/components/collection-tree/CollectionTree';
import { alignedBaseUpdate, alignIds, applyReview, rebaseCollections, reviewInput } from '@/lib/sync/rebase';
import { buildRemoteChangePreview, commitChangeItems, detailItems } from '@/lib/sync/remoteChangeAlert';
import { reloadedTab, tabsAfterSync } from '@/lib/sync/openTabsRefresh';
import { editedSince, sessionBases, sessionTabsOnTree } from '@/lib/openTabContent';
import { snapshotInPlace } from '@/lib/sync/snapshotInPlace';
import { mergeTabSave } from '@/lib/sync/tabSaveMerge';
import { acquireSyncLock, acquireSyncLockQueued, acquireWorkspaceChange, holdsSyncLock, releaseSyncLock, SYNC_BUSY_MESSAGE, syncLockHolder, syncWaitMessage } from '@/lib/sync/syncLock';

/**
 * Pega a trava de sync esperando a vez (lib/sync/syncLock, fila): com outro
 * push ou pull rodando, avisa que está esperando em vez de falhar.
 */
/** O envio que a revisão aberta destrava quando aplicada (ver reviewPush). */
type ReviewPush =
  | { kind: 'collection'; item: CollectionItem }
  | { kind: 'item'; item: CollectionItem }
  | { kind: 'all' }
  | { kind: 'workspace'; workspace: string };

function waitForSyncTurn(what: string): Promise<string | null> {
  return acquireSyncLockQueued(what, {
    onWait: running => {
      toast.info(syncWaitMessage(running));
      reportSyncStatus('info', syncWaitMessage(running));
    },
  });
}
import { baseAfterPush, preparePush, rateLimitRetry, type PushReport, type PushRequest, type PushScope } from '@/lib/sync/pushPipeline';
import { requestsWithNewTokens } from '@/lib/secretScan';
import { sameContent } from '@/lib/canonicalCompare';
import { exampleNameFor } from '@/lib/exampleName';
import { withLocalOnlyValues } from '@/lib/sync/pulledEnvironments';
import { buildSyncOverview, namePathTo, withContentPreviews, type SyncOverview } from '@/lib/sync/syncOverview';
import { discardEnvironmentChange, discardEverything, discardLocalChange } from '@/lib/sync/discardChange';
import { GitHubRateLimitError, requestTiming } from '@/lib/sync/githubStorage';
import { collectionStillIncoming, environmentsSeenAfterDiscard, envPendingAfterDiscard, pendingAfterDiscard, baseIsFromRemote, pendingIdsToKeepLocal, pendingSinceBase, pushVoidsUndo, remoteRenameFailure, undoDecision } from '@/lib/sync/workspaceSyncState';
import { asCancelled, SyncCancelledError, isSyncCancelRequested, requestSyncCancel, resetSyncCancel, SYNC_CANCELLED_MESSAGE, throwIfSyncCancelled, captureSyncStatus, withoutActions, markResumeAfterReview, openSyncCenter, reportSyncStatus, setKnownConflicts, setSyncCenterBusy, SyncSetupError, takeResumeAfterReview, type SyncAction, type SyncActionResult, type SyncActionScope, type SyncCenterTab } from '@/lib/sync/syncCenterStore';
import { SyncCenter } from '@/components/SyncCenter/SyncCenter';
import { isInSubtree, movedAcrossCollections, withSubtreeFrom } from '@/lib/sync/subtreePush';
import { adoptedRemoteEnvBase, ENV_BASE_PREFIX, environmentHashes, envBaseWithNewIds, envVarsPrefix, rebaseEnvironments, remoteEnvIdAdoption, withNamesAndDisabled } from '@/lib/sync/envMerge';

// Grava na base o que o merge automático do push acabou de trazer pra cá
// (ver adoptedRemoteBase / adoptedRemoteEnvBase).
async function recordAdoptedBase(workspace: string, adopted: { hashes: NodeHashes; dropKeys: string[] }) {
  if (Object.keys(adopted.hashes).length === 0 && adopted.dropKeys.length === 0) return;
  await recordSyncBase(workspace, adopted.hashes, [], [], adopted.dropKeys);
}
import type { OverrideMap } from '@/lib/diffFields';
import { SyncDiffDialog } from '@/components/SyncDiff/SyncDiffDialog';
import { pushResponseHistory, getResponseHistory, loadResponseHistory, historyEntryUpdates, isOmittedBody, ResponseHistoryEntry } from '@/storage/responseHistoryStore';
import {
  createWorkspace as createWorkspaceStore,
  computeRenamedWorkspaces,
  deleteWorkspace as deleteWorkspaceStore,
  getSelectedWorkspace,
  setSelectedWorkspace as persistSelectedWorkspace,
  listWorkspaces,
  renameWorkspace as renameWorkspaceStore,
  WorkspaceInfo,
} from '@/storage/workspaceStore';
import WorkspaceSelector from './WorkspaceSelector';
import { McpApprovalDialog } from './McpApprovalDialog';
import { DevFlowFullScreenLoader, DevFlowLoader, DevFlowSpinner } from '@/components/helper/DevFlowLoader';
import { Environment } from '@/app/types/Environment';


const Editor = dynamic(() => import('@monaco-editor/react'), { ssr: false });
// Última posição do cursor no editor de response, por aba. `contentLength`
// guarda o tamanho do corpo que estava em tela quando a posição foi salva —
// serve pra saber se aquela posição ainda faz sentido (se a request foi
// reenviada e veio um response diferente, a posição antiga é descartada e o
// editor começa do topo).
const responsePositions = new Map<
  string,
  { lineNumber: number; column: number; contentLength: number }
>();

// Estado da busca (Ctrl+F) do editor de response, por aba. O widget de find
// é do EDITOR, não do documento — como todas as abas compartilham a mesma
// instância do Monaco, sem guardar isso a pesquisa aberta em uma aba
// "vazava" pra outra ou simplesmente sumia ao voltar.
const responseSearches = new Map<string, { query: string; isRevealed: boolean }>();

interface ScriptRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

interface ScriptContext {
  env: Record<string, string>;
  response?: any;
  responseBody?: string;
  request?: ScriptRequest;
  responseTime?: number;
  tests?: TestResult[];
  scriptError?: string;
}
type SendMode = 'send' | 'send-and-download';

type ConsoleLogLevel = 'log' | 'info' | 'warn' | 'error';
// 'response' = erro de HTTP (status 4xx/5xx ou falha de rede/transporte)
// 'script'   = exceção ou erro de pre-request/post-response script
// 'system'   = validação local (URL inválida, JSON de variáveis do GraphQL
//              inválido, etc) — não chegou a bater no servidor nem rodar script
type ConsoleLogSource = 'response' | 'script' | 'system' | 'mcp';

interface ConsoleLogEntry {
  id: string;
  level: ConsoleLogLevel;
  message: string;
  timestamp: number;
  // Nome da tab/request que gerou o log — sem isso, com várias tabs abertas,
  // não dava pra saber de qual request um erro veio.
  requestName?: string;
  source?: ConsoleLogSource;
  // Status HTTP, quando source === 'response' e a request chegou a responder
  // (não é falha de transporte).
  status?: number;
  // Conteúdo extra (stack trace do script, corpo da resposta de erro, etc) —
  // mostrado colapsado por padrão pra não poluir o console.
  detail?: string;
}

// Reduz uma mensagem de erro (potencialmente multi-linha, ex: stack trace de
// script) pra uma linha só, usada como resumo no console — o texto completo
// continua disponível no campo `detail`, expansível por entrada.
function firstLine(text: string): string {
  const line = text.split('\n')[0]?.trim() || text.trim();
  return line.length > 140 ? `${line.slice(0, 140)}…` : line;
}

const COLLECTIONS_STORAGE_KEY = 'postman_clone_collections';


async function getSslVerification(): Promise<boolean> {
  return await invoke('get_ssl_verification');
}

async function setSslVerification(value: boolean): Promise<void> {
  await invoke('set_ssl_verification', { value });
}

// Uma regra só pro Send e o Runner (lib/resolveVariables): várias passadas
// (variável dentro de variável) e as dinâmicas {{$guid}}, {{$timestamp}}…
function replaceWithEnv(text: string, env: Record<string, string>): string {
  return resolveVariables(text, env);
}

// Body GraphQL (formato do editor → o que vai na rede): ver lib/graphqlBody,
// compartilhado com o Collection Runner.

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function getResponseSize(response: ApiResponse): number {
  const headers = response.headers || {};
  const contentLength = (headers as any)['content-length'] ?? (headers as any)['Content-Length'];
  if (contentLength && !isNaN(Number(contentLength))) return Number(contentLength);
  // rawBody é o texto como o servidor mandou — JSON.stringify(parsedBody) reescreve
  // número (99.90 vira 99.9) e subestimava o tamanho (ver lib/responseText.ts).
  if (typeof response.rawBody === 'string') return new TextEncoder().encode(response.rawBody).length;
  const body = response.parsedBody;
  if (body == null) return 0;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new TextEncoder().encode(text).length;
}

/** Linguagem do editor para o body da resposta: HTML, XML e texto não são JSON. */
function responseLanguage(headers: Record<string, unknown> | undefined, text: string): string {
  const list = Object.entries(headers ?? {}).map(([key, value]) => ({ key, value: String(value) }));
  const language = normalizeExampleLanguage(undefined, list, text);
  return language === 'text' ? 'plaintext' : language;
}

function applyTabUpdatesToItem(item: CollectionItem, updates: Partial<Tab>): CollectionItem {
  const currentRequest = item.request ?? {
    url: '',
    urlexport: { host: [], path: [], raw: '', variable: [] },
    headers: [],
    body: '',
    auth: { type: 'none' } as AuthorizationDetails,
    scripts: { preRequest: '', postResponse: '' },
  };

  const nextRequest = { ...currentRequest };

  if (updates.urlInput !== undefined) {
    nextRequest.url = updates.urlInput;
    nextRequest.urlexport = { ...nextRequest.urlexport, raw: updates.urlInput };
  }
  if (updates.params !== undefined) {
    nextRequest.urlexport = { ...nextRequest.urlexport, variable: updates.params };
  }
  if (updates.requestHeadersValue !== undefined) {
    // Preserva o `enabled` de cada header — antes isso reconstruía o array
    // inteiro sempre com enabled:true (perdendo a informação de header
    // desabilitado) a partir de um Record<string,string> que já nem incluía
    // headers desabilitados pra começar (ver Tab.ts).
    nextRequest.headers = updates.requestHeadersValue.map((h) => ({
      key: h.key,
      value: h.value,
      enabled: h.enabled,
    }));
  }
  if (updates.requestBodyValue !== undefined) {
    nextRequest.body = updates.requestBodyValue;
  }
  if (updates.queryParams !== undefined) {
    const disabled = disabledParamsToSave(updates.queryParams);
    if (disabled) nextRequest.disabledQueryParams = disabled;
    else delete nextRequest.disabledQueryParams;
  }
  if (updates.disabledDefaultHeaders !== undefined) {
    nextRequest.disabledDefaultHeaders = updates.disabledDefaultHeaders;
  }
  // gRPC: os dados ficam fora do `request` HTTP (ver CollectionItem.protocol).
  const grpcFields = updates.protocol === 'grpc' || item.protocol === 'grpc'
    ? {
        protocol: 'grpc' as const,
        ...(updates.grpc !== undefined ? { grpc: updates.grpc } : {}),
      }
    : {};
  if (updates.bodyType !== undefined) {
    nextRequest.bodyType = updates.bodyType;
  }
  if (updates.auth !== undefined) {
    nextRequest.auth = updates.auth;
  }
  if (updates.scripts !== undefined) {
    nextRequest.scripts = {
      preRequest: updates.scripts.preRequest ?? nextRequest.scripts?.preRequest ?? '',
      postResponse: updates.scripts.postResponse ?? nextRequest.scripts?.postResponse ?? '',
    };
  }

  // Abas de Saved Example gravam a resposta editada à mão (exampleDraft).
  // Antes o Save gravava ali a ÚLTIMA RESPOSTA recebida — um Send seguido de
  // Ctrl+S (até pra salvar outra edição) trocava a resposta documentada sem
  // aviso. Agora enviar acontece numa aba de Try separada, e atualizar o
  // example com uma resposta real é o botão explícito "Update example".
  const nextExample = item.type === 'example' && updates.exampleDraft
    ? updates.exampleDraft
    : item.example;

  const next: CollectionItem = {
    ...item,
    ...(updates.name !== undefined ? { name: updates.name } : {}),
    ...(updates.method !== undefined
      ? { method: updates.method as CollectionItem['method'] }
      : {}),
    request: nextRequest,
    ...grpcFields,
    ...(item.type === 'example' ? { example: nextExample } : {}),
  };
  // Docs (aba Docs): vazio tira a chave, em vez de gravar "" no item — assim
  // o export e o sync não ganham um description vazio em toda request.
  if (updates.description !== undefined && item.type !== 'example') {
    if (updates.description.trim()) next.description = updates.description;
    else delete next.description;
  }
  return next;
}

function updateItemInTree(list: CollectionItem[], tabId: string, updates: Partial<Tab>): CollectionItem[] {
  return list.map(item => {
    if (item.id === tabId) return applyTabUpdatesToItem(item, updates);
    if (item.item) return { ...item, item: updateItemInTree(item.item, tabId, updates) };
    return item;
  });
}

/**
 * A árvore com a aba gravada. `base`: a request de que a aba é cópia, se ela
 * mudou por baixo da edição (sync, agente); aí junta os dois lados, e `merged`
 * é o resultado. Os dois mexeram no mesmo campo: não grava.
 */
function saveTabOnto(
  tree: CollectionItem[],
  tab: Tab,
  base: CollectionItem | undefined
): { ok: true; tree: CollectionItem[]; merged?: CollectionItem } | { ok: false; conflicts: string[] } {
  const theirs = base ? findNodeById(tree, tab.id) : null;
  if (!base || !theirs) return { ok: true, tree: updateItemInTree(tree, tab.id, tab) };
  const merge = mergeTabSave({
    base,
    mineBase: applyTabUpdatesToItem(base, buildTabFromItem(base)),
    mine: applyTabUpdatesToItem(base, tab),
    theirs,
  });
  if (!merge.ok) return merge;
  return { ok: true, tree: replaceItemInTree(tree, tab.id, merge.item), merged: merge.item };
}

/** A collection sem o nó `id` (o "Receber só este" de um item apagado no GitHub). */
function removeItemFrom(root: CollectionItem, id: string): CollectionItem {
  const strip = (items: CollectionItem[] | undefined): CollectionItem[] | undefined =>
    items?.filter(item => item.id !== id).map(item => (item.item ? { ...item, item: strip(item.item) } : item));
  return { ...root, item: strip(root.item) };
}

/** Troca o nó `id` por `next` (o Save de uma aba mesclada com o sync). */
function replaceItemInTree(list: CollectionItem[], id: string, next: CollectionItem): CollectionItem[] {
  return list.map(item => {
    if (item.id === id) return next;
    if (item.item) return { ...item, item: replaceItemInTree(item.item, id, next) };
    return item;
  });
}

// Converte uma aba (Tab) aberta num request salvo de collection — usado pelo
// "Convert to Flow" (Tab Group -> pasta na árvore, ver handlePickFlowFolder).
// Reaproveita applyTabUpdatesToItem (mesma função usada em todo autosave de
// aba) pra não duplicar a lógica de conversão url/headers/auth/body.
function createRequestItemFromTab(tab: Tab): CollectionItem {
  const skeleton: CollectionItem = {
    id: crypto.randomUUID(),
    name: tab.name || 'Untitled Request',
    type: 'request',
    method: (tab.method as CollectionItem['method']) || 'GET',
  };
  return applyTabUpdatesToItem(skeleton, {
    urlInput: tab.urlInput,
    params: tab.params,
    queryParams: tab.queryParams,
    requestHeadersValue: tab.requestHeadersValue,
    disabledDefaultHeaders: tab.disabledDefaultHeaders,
    requestBodyValue: tab.requestBodyValue,
    bodyType: tab.bodyType,
    auth: tab.auth,
    scripts: tab.scripts,
    // A doc da aba Docs: sem ela, "Convert to Flow" e salvar uma aba de Try
    // criavam a request sem a documentação escrita na aba.
    description: tab.description ?? '',
    ...(tab.protocol === 'grpc' ? { protocol: 'grpc' as const, grpc: tab.grpc } : {}),
  });
}

// Aba de "Try" de um example (handleTryExample) é solta: nunca existiu na
// árvore. Salvá-la = criar uma request nova com o que está nela, logo depois
// da request dona do example. `placed` diz o id novo de cada aba; `failed`,
// as que não têm mais onde ficar (o example ou a request dele foram apagados).
function placeTryTabsAsRequests(
  tree: CollectionItem[],
  tryTabs: Tab[]
): { tree: CollectionItem[]; placed: Map<string, CollectionItem>; failed: Tab[] } {
  let next = tree;
  const placed = new Map<string, CollectionItem>();
  const failed: Tab[] = [];
  for (const tab of tryTabs) {
    const requestId = tab.tryOfExampleId ? findParentId(next, tab.tryOfExampleId) : null;
    const requestNode = requestId ? findNodeById(next, requestId) : null;
    if (!requestId || !requestNode) {
      failed.push(tab);
      continue;
    }
    const item = { ...createRequestItemFromTab(tab), name: `${requestNode.name} (copy)` };
    next = pasteNodesBeside(next, requestId, [item], 'after');
    placed.set(tab.id, item);
  }
  return { tree: next, placed, failed };
}

async function saveResponseToFile(response: ApiResponse, urlInput: string) {
  // Binário ou texto é como o envio leu a resposta: o body está em base64 ou não.
  const { name, ext, label } = responseFile(response.headers, urlInput, response.isBinary);

  const { save }                     = await import('@tauri-apps/plugin-dialog');
  const { writeFile, writeTextFile } = await import('@tauri-apps/plugin-fs');

  const filePath = await save({
    title: 'Save response',
    defaultPath: name,
    filters: [{ name: label, extensions: [ext] }, { name: 'All files', extensions: ['*'] }],
  });

  if (!filePath) return;

  if (response.isBinary) {
    const bytes = Uint8Array.from(atob(String(response.parsedBody ?? '')), c => c.charCodeAt(0));
    await writeFile(filePath, bytes);
  } else {
    await writeTextFile(filePath, responseText(response));
  }
}

function reportSaveError(e: unknown) {
  console.error('Could not save the response:', e);
  toast.error('Could not save the response', { description: e instanceof Error ? e.message : String(e) });
}

function ResponseTimer({
  isRequesting,
  startTime,
  finalTime,
}: {
  isRequesting: boolean;
  startTime: number | null;
  finalTime: number;
}) {
  const [, forceTick] = useState(0);

  useEffect(() => {
    if (!isRequesting || !startTime) return;
    const id = setInterval(() => forceTick(t => t + 1), 50);
    return () => clearInterval(id);
  }, [isRequesting, startTime]);

  const displayMs = isRequesting && startTime ? Date.now() - startTime : finalTime;

  return (
    <span id="response-time-badge" className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-pm-hover/50 border border-pm-border text-[11px] font-semibold tabular-nums">
      <Clock size={11} className={isRequesting ? 'text-pm-accent animate-pulse' : 'text-pm-text-muted'} />
      <span className={isRequesting ? 'text-pm-accent' : 'text-pm-text-secondary'}>
        {formatDuration(displayMs)}
      </span>
    </span>
  );
}

// Monta um Tab novo a partir de um CollectionItem (request ou Saved Example).
// Função pura (sem estado do componente), então pode ser chamada em lote
// sem se preocupar com closures desatualizadas.
function buildTabFromItem(item: CollectionItem): Tab {
  const isExample = item.type === 'example';

  // Mantém TODOS os headers (inclusive os desabilitados) — antes isso
  // filtrava pra um Record<string,string> só com os habilitados, então um
  // header desmarcado "sumia" pra sempre assim que a aba reabria (ver
  // Tab.ts). item.request.headers não tem "id" próprio (schema Postman),
  // então geramos um aqui, na origem.
  const rawHeaders = item.request?.headers || [];
  const normalizedHdr: QueryParam[] = rawHeaders.map(h => ({
    id: crypto.randomUUID(),
    key: h.key,
    value: h.value,
    enabled: h.enabled !== false,
  }));
  // Collections exportadas pelo Postman trazem urlexport.variable sem "id"
  // (ex: {key, value}). Sem id único, editar UM path variable acabava
  // atualizando TODOS ao mesmo tempo (a lógica de update casava por id,
  // e todos batiam em "undefined"). Garantimos um id único aqui na origem.
  const normalizedPathParams = (item.request?.urlexport?.variable || []).map((v: any) => ({
    id: v?.id || crypto.randomUUID(),
    key: v?.key || '',
    value: v?.value || '',
    enabled: v?.enabled !== false,
  }));

  // Saved Example: mesmo RequestEditor de uma request; a resposta salva vai
  // pro exampleDraft (editável no ExampleResponseEditor), não pro painel de
  // resposta normal.
  const exampleDraft = isExample ? toExampleDraft(item.example) : undefined;

  return {
    id:                  item.id,
    name:                item.name,
    method:              item.method || 'GET',
    urlInput:            item.request?.urlexport?.raw || '',
    params:              normalizedPathParams,
    queryParams:         savedQueryParams(item.request?.urlexport?.raw || '', item.request?.disabledQueryParams),
    requestHeadersValue: normalizedHdr,
    disabledDefaultHeaders: item.request?.disabledDefaultHeaders ?? [],
    requestBodyValue:    item.request?.body || '',
    bodyType:            item.request?.bodyType ?? (item.request?.body ? 'raw' : 'none'),
    // Preserva TODOS os campos de auth (username/password de Basic, key/value
    // de API Key, etc) — antes só copiava type/token/oauth2, o que apagava
    // Basic Auth e API Key silenciosamente no próximo autosave da tab (ver
    // applyTabUpdatesToItem, que grava `tab.auth` inteiro de volta no item).
    auth: {
      ...(item.request?.auth ?? {}),
      type: normalizeAuthType(item.request?.auth?.type),
    } as AuthorizationDetails,
    scripts:      item.request?.scripts || { preRequest: '', postResponse: '' },
    description:  item.description ?? '',
    response:     null,
    responseTime: 0,
    kind:         isExample ? 'example' : 'request',
    ...(exampleDraft ? { exampleDraft } : {}),
    ...(item.protocol === 'grpc'
      ? {
          protocol: 'grpc' as const,
          // Cópia: editar a aba não pode mexer no item salvo antes do Save.
          grpc: item.grpc
            ? { ...item.grpc, metadata: (item.grpc.metadata ?? []).map(m => ({ ...m })) }
            : undefined,
          grpcResult: null,
        }
      : {}),
  };
}

// Cópia editável da resposta de um example (com defaults pra examples
// antigos/incompletos).
function toExampleDraft(example: ExampleData | undefined): ExampleData {
  const body = example?.body ?? '';
  const previewLanguage = normalizeExampleLanguage(example?.previewLanguage, example?.headers, body);
  return {
    status: example?.status ?? 'OK',
    code: example?.code ?? 200,
    headers: (example?.headers ?? []).map(h => ({ ...h })),
    // JSON abre sempre formatado (respostas de HAR e de APIs costumam vir
    // numa linha só). Só o rascunho da aba muda: o example salvo continua
    // como estava até alguém editar e salvar. JSON quebrado volta igual.
    body: previewLanguage === 'json' ? prettyBodyPreservingTemplates(body) : body,
    previewLanguage,
  };
}

// Resposta recebida → formato de example (Save as example / Update example).
function exampleFromResponse(response: ApiResponse, previewLanguage?: string): ExampleData {
  const parsedBody = response.parsedBody;
  const body = response.isBinary
    ? ''
    : parsedBody == null
      ? ''
      : typeof parsedBody === 'string'
        ? parsedBody
        : formattedJsonBody(response) ?? JSON.stringify(parsedBody, null, 2);
  return {
    status: statusText(response.status),
    code: response.status,
    headers: Object.entries(response.headers ?? {}).map(([key, value]) => ({ key, value: String(value), enabled: true })),
    body,
    previewLanguage: normalizeExampleLanguage(
      previewLanguage,
      Object.entries(response.headers ?? {}).map(([key, value]) => ({ key, value: String(value) })),
      body
    ),
  };
}

// Igual buildTabFromItem, mas primeiro checa se existe um rascunho local
// (edição não salva de uma aba fechada silenciosamente — ver
// tabDraftsStore.ts). Se existir, restaura o rascunho (ainda dirty) em vez
// de montar a aba "limpa" a partir do item salvo na collection — o usuário
// decide, agora que reabriu o request, se quer salvar ou descartar.
function buildTabFromItemOrDraft(item: CollectionItem): Tab {
  const draft = getTabDraft(item.id);
  if (draft) {
    removeTabDraft(item.id);
    return draft;
  }
  return buildTabFromItem(item);
}

export default function AppLayout() {
  const { activeEnv, environments, setEnvironments, markEnvironmentSynced, selectedEnvId, setSelectedEnvId, patchEnvironmentVariables } = useEnvironment();
  const { effectiveThemeId } = useTheme();
  const { skinId, skins } = useSkin();
  const monacoTheme = getMonacoThemeName(effectiveThemeId);
  const handleMonacoBeforeMount = useCallback((monaco: Monaco) => {
    registerDevflowMonacoThemes(monaco);
  }, []);
  const [importOpen, setImportOpen] = useState(false);
  const [hydrated,           setHydrated]           = useState(false);
  // Workspace sendo aberto (o carregamento por cima do app).
  const [switchingWorkspace, setSwitchingWorkspace] = useState<string | null>(null);
  const [collections,        setCollections]        = useState<CollectionItem[]>([]);
  // Catalogo de marcadores do workspace (ver lib/markers.ts). Vive aqui, e
  // nao dentro da arvore, porque vale pra TODAS as collections do workspace.
  const [markers, setMarkers] = useState<Marker[]>([]);

  // Grava junto com o estado: o catalogo e pequeno (dezenas de entradas) e
  // perde-lo e pior que reescreve-lo — um marcador criado e aplicado a 200
  // nos deixaria a arvore apontando pra um id que nao existe mais.
  const handleMarkersChange = useCallback((next: Marker[]) => {
    setMarkers(next);
    // O Desfazer volta o catálogo também: pergunta antes de descartar isto.
    lastLocalEditRef.current = Date.now();
    void saveWorkspaceMarkers(selectedWorkspaceRef.current, next);
  }, []);

  /**
   * O catálogo daqui com os marcadores do GitHub que os itens recebidos por um
   * envio (ou um Descartar) usam. Já na base: não são novidade sua.
   */
  const adoptArrivingMarkers = useCallback(async (
    workspaceName: string,
    items: CollectionItem[],
    local: Marker[],
    remote: Marker[] | null,
    base: NodeHashes | null
  ): Promise<Marker[]> => {
    const arriving = markersArriving(items, local, remote, base);
    if (arriving.length === 0) return local;
    const catalog = [...local, ...arriving];
    if (selectedWorkspaceRef.current === workspaceName) {
      markersRef.current = catalog;
      setMarkers(catalog);
    }
    await saveWorkspaceMarkers(workspaceName, catalog);
    await recordSyncBase(workspaceName, markerBaseHashes(arriving));
    return catalog;
  }, []);

  /**
   * Catálogo que veio do repositório, aplicado sobre o local.
   *
   * União, nunca substituição (ver mergeCatalogs): duas pessoas criando
   * marcadores em paralelo é o caso normal, e quem puxa não pode perder os
   * seus só porque ainda não deu push. Quando as duas criaram o MESMO nome
   * em máquinas diferentes, os ids divergem — o merge colapsa no id do time
   * e o remap reescreve a árvore local pra apontar pra ele, senão a marca
   * local continuaria num id que mais ninguém tem.
   */
  const handlePullMarkers = useCallback(async (
    workspaceName: string,
    remoteMarkers: Marker[]
  ) => {
    const isActive = selectedWorkspaceRef.current === workspaceName;

    // Pro workspace ATIVO, o estado em memória (collectionsRef/markersRef)
    // é a fonte mais atual, não o disco: handleMarkersChange grava em disco
    // sem esperar (`void saveWorkspaceMarkers`), e o autosave da árvore
    // também não é imediato. Ler só do disco aqui podia pegar um marcador
    // (ou uma atribuição) recém-criado ainda não persistido, e o merge
    // abaixo reescreveria o estado vivo SEM ele — era assim que um marcador
    // acabado de criar sumia ao dar push logo em seguida (o conflito do
    // push chama este merge pelo meio).
    const stored = isActive ? null : await loadWorkspaceLocalData(workspaceName);
    const storedMarkers = isActive ? [] : ((await loadWorkspaceMarkers(workspaceName)) as Marker[]);
    const syncBase = await loadSyncBase(workspaceName);
    // Os refs só depois das esperas, e nenhuma até a memória ser trocada
    // (abaixo): uma edição feita no meio seria desfeita pela mescla.
    const tree = stored ? ((stored.collections as CollectionItem[]) ?? []) : collectionsRef.current;
    const localCatalog = isActive ? markersRef.current : storedMarkers;

    // Com a base: o que você apagou não volta, o que apagaram no GitHub sai
    // daqui, e renomear aqui não é desfeito por um pull (lib/markers).
    const { catalog, remapped } = mergeCatalogs(localCatalog, remoteMarkers, syncBase);

    // Reescreve a árvore só se o remap tiver algo a fazer — não há caminho
    // mais curto porque o merge do catálogo só é conhecido agora.
    const remappedTree = remapMarkers(tree, remapped);
    // purgeOrphans depois do remap, nunca antes: um id que o remap ia
    // converter seria apagado como "órfão" por não estar no catálogo ainda.
    const cleaned = purgeOrphans(remappedTree, catalog);

    if (isActive) {
      // Os refs já na hora: o push que troca id de marcador chama este merge
      // e logo depois o handlePushCompleted compara a árvore (collectionsRef)
      // com a que subiu — antes do próximo render.
      markersRef.current = catalog;
      setMarkers(catalog);
      if (cleaned !== tree) {
        suppressPendingMarkRef.current = true;
        collectionsRef.current = cleaned;
        setCollections(cleaned);
      }
    }
    await saveWorkspaceMarkers(workspaceName, catalog);
    // O catálogo do GitHub que acabou de ser visto vira a base dele.
    await recordSyncBase(workspaceName, markerBaseHashes(remoteMarkers), [MARKER_BASE_PREFIX]);
    if (cleaned !== tree) await saveWorkspaceCollections(workspaceName, cleaned);
  }, []);
  const [tabs,               setTabs]               = useState<Tab[]>([]);
  const [activeTabId,        setActiveTabId]        = useState<string | null>(null);
  const [responseTab, setResponseTab] = useState<'body' | 'headers' | 'tests'>('body')
  const [runnerItemId, setRunnerItemId] = useState<string | null>(null);
  // Lookup vivo, não um snapshot: editar um script da request pelo próprio
  // Runner (onUpdateRequestScript) só reflete no re-run se `runnerItem`
  // acompanhar `collections` em vez de congelar o nó do momento em que o
  // Runner abriu.
  const runnerItem = useMemo(
    () => (runnerItemId ? findNodeById(collections, runnerItemId) ?? null : null),
    [runnerItemId, collections]
  );
  const [loadTestItem, setLoadTestItem] = useState<CollectionItem | null>(null);
  const [consoleOpen,        setConsoleOpen]        = useState(false);

  // Relógio no rodapé — atualiza a cada segundo. Começa null (não `new
  // Date()`) pra evitar mismatch de hidratação SSR/CSR do Next; só passa a
  // renderizar depois do primeiro effect, já rodando no cliente.
  // Zoom da janela: Ctrl + roda do mouse, Ctrl + '+/-' e Ctrl+0 pra voltar.
  const { zoom, setZoom } = useAppZoom();

  // Existe coisa salva localmente que ainda não foi pro GitHub? (ver
  // pendingPushStore — Save é local, push é explícito.)
  // Qual collection/environment está esperando push, não só "existe algo".
  // É o que o push seletivo vai consultar pra saber o que enviar.
  const [pendingPush, setPendingPush] = useState<PendingPush>(EMPTY_PENDING);
  const hasPendingPush = !isPendingEmpty(pendingPush);
  const pendingCollectionIds = useMemo(
    () => new Set(pendingPush.collections),
    [pendingPush]
  );

  // Diff atual entre o local e o GitHub, para a tela de revisão.
  const [tabGroups, setTabGroups] = useState<TabGroup[]>([]);
  const tabGroupsLoadedRef = useRef(false);
  const pullingCollectionRef = useRef(false);
  // Alvos pendentes de confirmação do "salvar em todas com o mesmo nome".
  const [saveAllTargets, setSaveAllTargets] = useState<NamedMatch[] | null>(null);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const saveMenuRef = useRef<HTMLDivElement>(null);
  // Fechar a última aba de um grupo tem que apagar o grupo. Derivado, e não
  // corrigido por setState num efeito: um grupo sem aba já não aparece na
  // barra (os segmentos saem das abas), então basta nunca gravá-lo nem
  // oferecê-lo no menu "Add to group".
  const liveTabGroups = useMemo(
    () => pruneEmptyGroups(tabs, tabGroups),
    [tabs, tabGroups]
  );

  /**
   * Collection que deve ser enviada assim que a mescla for aplicada.
   *
   * Preenchida quando o push esbarra em conflito: a tela de comparação abre
   * para resolver, e o envio continua de onde parou em vez de obrigar a
   * clicar em "Push to GitHub" outra vez.
   */
  //
  // UM envio pendente só (reviewPush): antes eram quatro estados separados
  // (collection, tudo, item, outro workspace), e um esquecido marcado fazia a
  // próxima revisão aplicada — de qualquer coisa — enviar o que ele guardava.
  // Marcar um novo substitui o anterior. Os quatro nomes de antes continuam,
  // derivados dele, e os "set" só limpam se o pendente for do mesmo tipo.
  const [reviewPush, setReviewPush] = useState<ReviewPush | null>(null);
  // Collection inteira (o push de uma collection que esbarrou em conflito).
  const pushAfterDiff = reviewPush?.kind === 'collection' ? reviewPush.item : null;
  // O push INTEIRO (handlePushEverything, via onCompareRemote com
  // isPushConflict) — "depois de mesclar, reenvie tudo".
  const pushAllAfterDiff = reviewPush?.kind === 'all';
  // "Push deste item" que esbarrou em conflito: depois da revisão, o envio
  // do item recomeça (via pushItemRef — handlePushItem é declarado depois).
  const pushItemAfterDiff = reviewPush?.kind === 'item' ? reviewPush.item : null;
  const setPushAfterDiff = useCallback(
    (item: CollectionItem | null) =>
      setReviewPush(prev => (item ? { kind: 'collection', item } : prev?.kind === 'collection' ? null : prev)),
    []
  );
  const setPushAllAfterDiff = useCallback(
    (on: boolean) => setReviewPush(prev => (on ? { kind: 'all' } : prev?.kind === 'all' ? null : prev)),
    []
  );
  const setPushItemAfterDiff = useCallback(
    (item: CollectionItem | null) =>
      setReviewPush(prev => (item ? { kind: 'item', item } : prev?.kind === 'item' ? null : prev)),
    []
  );
  const pushItemRef = useRef<((item: CollectionItem) => Promise<void>) | null>(null);
  // Envio de item que a revisão dispara no próximo tick (ver handleApplyDiff).
  const deferredPushRef = useRef<Promise<void> | null>(null);
  // O GitHub que a Central leu por último (ver handleSyncDiscard).
  const lastSyncPeekRef = useRef<{
    workspace: string; remote: string; remoteTree: CollectionItem[]; remoteEnvs: Environment[]; remoteMarkers: Marker[] | null;
  } & FetchedVersions | null>(null);
  // Conflito ao enviar um workspace que pode não ser o selecionado agora (menu
  // de workspaces) — guarda o NOME pra saber qual reenviar depois da mescla.
  // (o quarto tipo de reviewPush, acima).
  const pushWorkspaceAfterDiff = reviewPush?.kind === 'workspace' ? reviewPush.workspace : null;
  const setPushWorkspaceAfterDiff = useCallback(
    (workspace: string | null) =>
      setReviewPush(prev => (workspace ? { kind: 'workspace', workspace } : prev?.kind === 'workspace' ? null : prev)),
    []
  );
  // As pendências do workspace REVISADO, que pode não ser o aberto: sem base,
  // é por elas que a revisão sabe que o item pode ter mudança sua.
  const reviewPendingIds = useMemo(
    () => (pushWorkspaceAfterDiff ? new Set(readPendingPush(pushWorkspaceAfterDiff).collections) : pendingCollectionIds),
    [pushWorkspaceAfterDiff, pendingCollectionIds]
  );
  // Base local do merge quando o conflito é de OUTRO workspace: `collections`
  // é sempre o workspace SELECIONADO, que pode não ter nada a ver com o que
  // está em conflito — sem isso a mescla usaria a árvore errada.
  const [diffLocalOverride, setDiffLocalOverride] = useState<{ collections: CollectionItem[]; environments: Environment[] } | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  // Uma ação da Central de Sincronização abriu a revisão? Marcado na hora
  // (não espera o render), pra quem chamou saber que parou num conflito.
  const reviewRequestedRef = useRef(false);
  // A revisão está aberta? Pelo ref, na hora: sem trocar de workspace com ela
  // (ver beginWorkspaceChange).
  const diffOpenRef = useRef(false);
  useEffect(() => { diffOpenRef.current = diffOpen; }, [diffOpen]);
  const openReviewDialog = useCallback(() => {
    reviewRequestedRef.current = true;
    diffOpenRef.current = true;
    setDiffOpen(true);
  }, []);
  // A revisão aberta faz parte de um push (algum envio espera a mescla)? Muda
  // o que os botões dizem: aplicar ali também ENVIA, e "não aceitar nada"
  // sobrescreve o GitHub com a versão daqui.
  // Pull revisado do workspace (handlePullWorkspaceWithReview): collections e
  // environments são duas telas. Se as duas têm diferença, a de environments
  // espera aqui e abre logo depois que a de collections for aplicada.
  // O que a revisão aberta cobre, pra registrar como sincronizado ao aplicar
  // (ver markReviewed no GitHubSync). `null` = recorte que não cobre um
  // arquivo inteiro (pull de uma subpasta): não registra nada.
  const [diffReviewScope, setDiffReviewScope] = useState<ReviewScope | null>(null);
  // Revisão de um commit antigo (restaurar), não do GitHub atual: o "remoto"
  // da tela é aquele commit. Muda o título, desliga a base (os rótulos de
  // "quem mexeu" falariam do GitHub de hoje) e o que for aplicado vira
  // pendência de push em vez de "sincronizado".
  const [diffSnapshotLabel, setDiffSnapshotLabel] = useState<string | null>(null);
  // A revisão abriu porque o merge automático do push achou conflitos: ela
  // já começa filtrada neles — o resto foi resolvido sozinho e só faria volume.
  const [diffConflictsOnly, setDiffConflictsOnly] = useState(false);
  // Revisão de environments: o que começa em "Mine" (envKeepMineIds). Sem
  // isto, sem base nenhuma, a revisão marcava tudo como "usar a do GitHub".
  const [diffEnvKeepMine, setDiffEnvKeepMine] = useState<ReadonlySet<string> | null>(null);

  // Janela de listas do sync: relatório do merge, prévia do push, histórico.
  const syncText = useSyncDiffStrings();
  const [syncList, setSyncList] = useState<{
    title: string;
    subtitle?: string;
    sections: SyncListSection[];
    /** Mostra "Enviar agora" (prévia do push). */
    pushNow?: boolean;
  } | null>(null);


  // "Desfazer" do último pull/revisão: o estado de antes, por 10 minutos.
  const undoRef = useRef<{
    workspace: string;
    at: number;
    collections: CollectionItem[];
    environments: Environment[];
    pending: PendingPush;
    base: NodeHashes | null;
    synced: FileShas;
    /** De qual repositório/branch são `base` e `synced`. */
    remote: string;
    // O catálogo também: o pull o mescla (handlePullMarkers), e desfazer só
    // a árvore deixava marcadores do GitHub (ou remaps) no catálogo daqui.
    markers: Marker[];
  } | null>(null);
  // Um push depois do pull anulou o Desfazer (ver runPush): o botão que ainda
  // estiver na tela explica por que não faz nada, em vez de sumir calado.
  const undoVoidedByPushRef = useRef(false);
  // Última edição LOCAL de verdade (árvore ou environments) — não as que o
  // próprio pull aplica. O Desfazer compara com o momento do snapshot pra
  // avisar antes de apagar o que foi editado depois do pull.
  const lastLocalEditRef = useRef(0);

  // Itens de relatório com o antes/depois de cada um — o "Ver diferença" da
  // lista abre no formato de três painéis (MergeDiffHost). Depois do merge
  // a base já é outra, então a visão é de duas vias (daqui × GitHub).
  const withDiffs = useCallback((details: ChangeDetail[], nodes: DiffNode[], conflict = false): SyncListItem[] => {
    const diffs = detailItems(details, nodes, { conflict });
    return details.map((d, i) => ({ ...detailToItem(d, syncText.changeLabels), diff: diffs[i] }));
  }, [syncText]);

  // Seções do relatório de um merge (lib/sync/rebase + envMerge).
  const mergeReportSections = useCallback((
    collectionsResult: RebaseResult | null,
    envResult: EnvRebaseResult | null,
    includeYours: boolean
  ): SyncListSection[] => {
    const t = syncText;
    const sections: SyncListSection[] = [
      {
        title: t.reportFromGithub,
        tone: 'github',
        items: [
          ...withDiffs(collectionsResult?.incomingDetails ?? [], collectionsResult?.nodes ?? []),
          ...(envResult?.incomingNames ?? []).map(name => ({ primary: name, secondary: t.changeLabels.changed })),
        ],
        emptyText: t.previewNothing,
      },
      {
        title: t.reportKeptMine,
        tone: 'conflict',
        items: [...(collectionsResult?.keptMineNames ?? []), ...(envResult?.keptMineNames ?? [])].map(name => ({ primary: name })),
        emptyText: t.previewNothing,
      },
    ];
    if (includeYours) {
      sections.push({
        title: t.reportYours,
        tone: 'mine',
        items: [
          ...withDiffs(collectionsResult?.outgoingDetails ?? [], collectionsResult?.nodes ?? []),
          ...(envResult?.outgoingNames ?? []).map(name => ({ primary: name, secondary: t.changeLabels.changed })),
        ],
        emptyText: t.previewNothing,
      });
    }
    return sections;
  }, [syncText, withDiffs]);

  const [pendingEnvReview, setPendingEnvReview] = useState<{ nodes: DiffNode[]; remoteEnvs: Environment[] } | null>(null);
  const diffPushPending = !!pushAfterDiff || pushAllAfterDiff || !!pushWorkspaceAfterDiff || !!pushItemAfterDiff;
  const [diffNodes, setDiffNodes] = useState<DiffNode[]>([]);
  const [diffNames, setDiffNames] = useState<Map<string, string>>(new Map());
  // Remoto já convertido em árvore — a aplicação precisa dele, não do cru.
  const [diffRemoteTree, setDiffRemoteTree] = useState<CollectionItem[]>([]);
  const [diffRemoteEnvs, setDiffRemoteEnvs] = useState<Environment[]>([]);
  // Qual lado a janela está comparando — a aplicação é diferente pra cada um.
  const [diffTarget, setDiffTarget] = useState<'collections' | 'environments'>('collections');
  // Base da última sincronização, para separar quem mexeu no quê.
  const [diffBase, setDiffBase] = useState<NodeHashes | null>(null);
  // Itens casados só pelo nome: id do GitHub → id daqui (lib/sync/rebase alignIds).
  const [diffLinks, setDiffLinks] = useState<NodeHashes>({});

  // Estado da árvore na última vez em que o pendente foi calculado. Comparar
  // contra isto é o que diz QUAIS collections mudaram — ver
  // lib/collectionFingerprint.
  const rootPrintsRef = useRef<RootFingerprints>(new Map());
  const envPrintsRef = useRef<Map<string, string>>(new Map());
  // Marcado antes de um setCollections vindo de Pull, pra que o efeito que
  // persiste collections não interprete aquilo como alteração local.
  const suppressPendingMarkRef = useRef(false);
  const suppressEnvPendingMarkRef = useRef(false);
  // Marcada só ao trocar workspace: environments acabaram de vir do disco —
  // regravar o que acabou de ser lido é I/O à toa, e nesse store
  // (settings.devflow) uma gravação reescreve o arquivo inteiro, com os
  // dados de TODOS os workspaces (ver store_set, lib.rs). Guarda o próprio
  // array (não um bool): o efeito só pula quando `environments` ainda é
  // ESSE array (===), nunca por engano uma edição de verdade que caiu depois
  // — um bool preso em true pularia a próxima gravação real também. Nada
  // equivalente pra collections: backfillExampleRequests sempre devolve um
  // array novo (.map), então não dá pra distinguir por identidade "só
  // recarreguei" de "backfill mudou algo que ainda não está salvo".
  const skipNextEnvironmentsSaveRef = useRef<Environment[] | null>(null);
  // A árvore que o efeito de collections viu por último — o "antes" de uma
  // sincronização, pra saber quais abas abertas o merge mudou.
  const treeSeenRef = useRef<{ workspace: string; tree: CollectionItem[] } | null>(null);

  // "Fixar janela sobre as outras" (always on top) — botão no title bar,
  // ao lado do de Settings.
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const handleToggleAlwaysOnTop = useCallback(() => {
    setAlwaysOnTop(prev => {
      const next = !prev;
      getCurrentWindow().setAlwaysOnTop(next).catch(err => console.error('Erro ao fixar janela:', err));
      return next;
    });
  }, []);

  const CONSOLE_HEIGHT_STORAGE_KEY = 'postman_clone_console_height';
  const [consoleHeight,      setConsoleHeight]      = useState(220);
  const isResizingConsole   = useRef(false);
  const [logs,               setLogs]               = useState<ConsoleLogEntry[]>([]);
  const [consoleFilter,      setConsoleFilter]      = useState<'all' | ConsoleLogLevel>('all');
  const [consoleSearch,      setConsoleSearch]      = useState('');
  const consoleLogListRef = useRef<HTMLDivElement>(null);
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(new Set());
  const toggleLogExpanded = useCallback((id: string) => {
    setExpandedLogIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const pushLog = useCallback((
    level: ConsoleLogLevel,
    message: string,
    extra?: { requestName?: string; source?: ConsoleLogSource; status?: number; detail?: string }
  ) => {
    setLogs(prev => [...prev, {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      level,
      message,
      timestamp: Date.now(),
      ...extra,
    }]);
  }, []);

  
  
  //const [timer,              setTimer]              = useState(0);
  //const [isRequesting,       setIsRequesting]       = useState(false);
  const [isCurlModalOpen,    setIsCurlModalOpen]    = useState(false);
  const [isSendDropdownOpen, setIsSendDropdownOpen] = useState(false);
  // F9: escolhe entre print (copia pra área de transferência, não salva nem
  // anexa nada) e gravação de tela (salva em MP4, ver ScreenRecorder).
  const [scrimMode, setScrimMode] = useState<'none' | 'photo' | 'video'>('none');
  // A página recarregou (F5) no meio de uma gravação: abre a tela dela pra salvar o vídeo.
  const [recoveredVideo, setRecoveredVideo] = useState<string | null>(null);
  useEffect(() => {
    invoke<string | null>('interrupted_recording')
      .then(path => { if (path) { setRecoveredVideo(path); setScrimMode('video'); } })
      .catch(() => {}); // fora do Tauri não há gravação
  }, []);
  const [envVersion, setEnvVersion] = useState(0);
  //const abortControllerRef = useRef<AbortController | null>(null);
  const sendDropdownRef    = useRef<HTMLDivElement>(null);
  const githubSyncRef = useRef<GitHubSyncHandle>(null);
  const tabsHydrated       = useRef(false);
  const requestGroupRef    = useGroupRef();
  const sidebarGroupRef    = useGroupRef();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { importData } = usePostmanImport();
  const activeTab = tabs.find(t => t.id === activeTabId) ?? null;
  const [copiedResponse, setCopiedResponse] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  // Estado do botão de colapsar/expandir o JSON do body da response — só
  // controla o ícone/tooltip do botão, quem faz o fold/unfold de verdade é
  // o próprio Monaco (foldAll/unfoldAll) via responseEditorInstanceRef.
  const [isResponseBodyCollapsed, setIsResponseBodyCollapsed] = useState(false);

  // Histórico local das últimas 5 respostas desta request (arquivo cifrado,
  // ver src/storage/responseHistoryStore.ts) — recarrega quando troca de
  // aba ou quando o combobox é aberto.
  const [responseHistory, setResponseHistory] = useState<ResponseHistoryEntry[]>([]);
  useEffect(() => {
    const show = () => setResponseHistory(activeTabId ? getResponseHistory(activeTabId) : []);
    show();
    // Na partida o arquivo ainda está abrindo: mostra quando chegar.
    let alive = true;
    void loadResponseHistory().then(() => { if (alive) show(); });
    return () => { alive = false; };
  }, [activeTabId]);
  const refreshResponseHistory = useCallback(() => {
    if (activeTabId) setResponseHistory(getResponseHistory(activeTabId));
  }, [activeTabId]);
  const handleCopyUrl = useCallback(async (raw = false) => {
    if (!activeTab?.urlInput) return;
    // Clique: a URL resolvida, como o Send manda. Shift+clique: o texto da
    // barra, com as {{variáveis}} (sem levar o valor de um token junto).
    const finalUrl = urlToCopy(activeTab, activeEnv?.values, raw);
    try {
      await navigator.clipboard.writeText(finalUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1500);
    } catch (err) {
      console.error('Failed to copy URL:', err);
    }
  }, [activeTab, activeEnv]);
  //const [requestError, setRequestError] = useState<string | null>(null);
  //const [aiDebugResult, setAiDebugResult] = useState<string | null>(null);
  //const [isDebugging, setIsDebugging] = useState(false);
  const PANEL_SIZES_STORAGE_KEY = 'postman_clone_panel_sizes';
  const [panelSizes, setPanelSizes] = useState<Record<string, number>>({});
  const RESPONSE_LAYOUT_STORAGE_KEY = 'postman_clone_response_layout';
  const [responseLayout, setResponseLayout] = useState<'bottom' | 'side'>('bottom');
  const [confirmClearResponse, setConfirmClearResponse] = useState(false);
  const [tabSessions, setTabSessions] = useState<TabSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  // Tab Group -> Flow: enquanto não-null, a sidebar entra em "modo escolher
  // pasta" — a próxima pasta clicada na árvore vira o destino onde criamos
  // a nova pasta com os requests desse grupo (ver handlePickFlowFolder).
  const [flowPickerSession, setFlowPickerSession] = useState<TabSession | null>(null);
  // Aba do "+" esperando a pasta onde ser salva: enquanto não-null, a
  // sidebar fica no mesmo modo de escolher pasta (ver handlePickSaveFolder).
  const [savePickerTabId, setSavePickerTabId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Seção a abrir quando o Settings é aberto por um atalho (ex. o MCP da barra).
  const [settingsSection, setSettingsSection] = useState<'mcp' | undefined>(undefined);
  // "Abre onde está X" pedido de fora da árvore — hoje só o scanner de
  // segredos (Settings → Security), que não tem acesso nenhum ao estado
  // interno do CollectionTree. Repassado como prop (ver focusRequest lá).
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null);
  // Ctrl+K: achar qualquer request/pasta/example do workspace sem precisar
  // abrir pasta por pasta na árvore (ver QuickSwitcher).
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>("");
  const selectedWorkspaceRef = useRef(selectedWorkspace); 

  // Quantas alterações cada collection pendente tem, e quais itens — o ponto
  // laranja da árvore só dizia "tem algo". Comparado com a base da última
  // sincronização (lib/syncBase.pendingChanges), lida do disco: espera a
  // digitação parar um pouco e descarta a resposta de um workspace antigo.
  const [pendingDetails, setPendingDetails] = useState<Map<string, PendingDetail>>(() => new Map());
  // Só a leitura mais recente vale: uma mais lenta, disparada antes, não
  // pode sobrescrever a contagem nova com a velha.
  const pendingDetailsSeqRef = useRef(0);
  useEffect(() => {
    if (pendingCollectionIds.size === 0) {
      pendingDetailsSeqRef.current++;
      setPendingDetails(prev => (prev.size === 0 ? prev : new Map()));
      return;
    }
    const workspace = selectedWorkspace;
    const roots = collections;
    const timer = setTimeout(() => {
      const seq = ++pendingDetailsSeqRef.current;
      void loadSyncBase(workspace).then(base => {
        if (seq !== pendingDetailsSeqRef.current || selectedWorkspaceRef.current !== workspace) return;
        const next = new Map<string, PendingDetail>();
        for (const id of pendingCollectionIds) {
          const detail = pendingChangesSince(base, roots.find(c => c.id === id));
          if (!detail) continue;
          next.set(id, {
            count: detail.changed.length + detail.deleted,
            changed: new Set(detail.changed),
            created: new Set(detail.created),
          });
        }
        setPendingDetails(next);
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [collections, pendingCollectionIds, selectedWorkspace]);
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<Tab[]>(tabs);
  // Abas com edição não salva cuja request mudou num sync: a request como
  // estava ANTES dele (a base da edição). O Save junta a aba com o que
  // chegou (lib/sync/tabSaveMerge) em vez de gravar por cima.
  const syncedUnderTabRef = useRef(new Map<string, CollectionItem>());
  // As bases vão pro disco com as abas. Da árvore que o efeito de collections viu
  // por último: logo depois de um sync, a de agora já é a nova.
  const basesOfOpenTabs = () => {
    const seen = treeSeenRef.current;
    const tree = seen?.workspace === selectedWorkspaceRef.current ? seen.tree : collectionsRef.current;
    return sessionBases(tabsRef.current, syncedUnderTabRef.current, tree);
  };
  // Abas guardadas (no disco ou numa sessão) sobre a árvore de agora: as sem
  // edição mostram a request atual, e as editadas voltam com a base.
  const openSavedTabs = (saved: Tab[], bases: Record<string, CollectionItem> | undefined, tree: CollectionItem[]) => {
    const restored = sessionTabsOnTree(saved, bases, tree, applyTabUpdatesToItem, buildTabFromItem);
    for (const t of restored.tabs) syncedUnderTabRef.current.delete(t.id);
    for (const [id, base] of restored.bases) syncedUnderTabRef.current.set(id, base);
    return restored.tabs;
  };
  // O Save "mesmo assim" do aviso de conflito chama o saveTabsList de agora.
  const saveTabsListRef = useRef<((tabs: Tab[]) => Promise<unknown>) | null>(null);
  // "Receber só este" da Central (handleReceiveItem, declarado mais abaixo).
  const receiveItemRef = useRef<((itemId: string, label: string) => Promise<void>) | null>(null);
  // O botão dos erros que se resolvem nas configurações do GitHub Sync.
  const settingsAction = useCallback(
    (needed: boolean) =>
      needed ? { label: syncDiffStrings(getLanguage()).scOpenSettings, run: () => githubSyncRef.current?.openSettings() } : undefined,
    []
  );
  // As ações da Central (runSyncAction, declarado mais abaixo) — o importar as usa.
  const runSyncActionRef = useRef<((action: SyncAction) => Promise<SyncActionResult>) | null>(null);
  // A mensagem de commit escrita na Central: vale até o envio terminar, também
  // quando ele só continua depois da revisão.
  const commitMessageRef = useRef<{ workspace: string; message: string } | null>(null);
  // O push, num fluxo só (runPush, declarado mais abaixo).
  const runPushRef = useRef<((request: PushRequest) => Promise<'pushed' | 'review' | 'nothing' | 'failed'>) | null>(null);
  // Push parado pelo limite de requisições da HORA (espera longa demais pra
  // ficar esperando dentro do envio): agendado pra quando o GitHub liberar.
  // Um por envio (workspace + alcance): o segundo cancelava o primeiro sem avisar.
  const rateLimitRetryRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Mesma razão do tabsRef: os callbacks de sync têm deps vazias e leriam
  // uma árvore congelada na primeira renderização.
  const collectionsRef = useRef<CollectionItem[]>(collections);
  // Mesma razão do collectionsRef — handlePullMarkers precisa do catálogo
  // VIVO do workspace ativo, não do que já foi gravado em disco (ver o
  // comentário ali: o write em disco é fire-and-forget, e ler só do disco
  // perdia um marcador recém-criado que ainda não tinha sido persistido).
  const markersRef = useRef<Marker[]>(markers);
  const activeTabIdRef = useRef<string | null>(activeTabId);
  const selectedEnvIdRef = useRef<string | null>(selectedEnvId);
  const isSwitchingWorkspaceRef = useRef(false);
  const responseEditorInstanceRef = useRef<any>(null);

  // ── Undo/Redo (Ctrl+Z / Ctrl+Shift+Z) por aba ──────────────────────────
  // Guarda snapshots dos campos "editáveis" de cada request (não guarda
  // response/testResults/isDirty). Edições consecutivas no mesmo campo
  // dentro de UNDO_COALESCE_MS são agrupadas num único passo de undo,
  // igual a um editor de texto comum.
  const UNDO_COALESCE_MS = 700;
  const undoStackRef = useRef<Map<string, TabSnapshot[]>>(new Map());
  const redoStackRef = useRef<Map<string, TabSnapshot[]>>(new Map());
  const lastHistoryPushRef = useRef<Map<string, { key: string; time: number }>>(new Map());

const defaultRequestState: TabRequestState = {
  isRequesting: false, startTime: null, error: null, isDebugging: false, debugResult: null,
  preRequestScriptError: null, postResponseScriptError: null,
};
const [tabRequestStates, setTabRequestStates] = useState<Record<string, TabRequestState>>({});
const abortControllersRef = useRef<Record<string, AbortController>>({});
// Id do make_http_request em andamento por aba — o que o Cancel manda pro Rust.
const httpRequestIdsRef = useRef<Record<string, string>>({});
const timerIntervalsRef = useRef<Record<string, ReturnType<typeof setInterval>>>({});

const patchTabRequestState = useCallback((tabId: string, patch: Partial<TabRequestState>) => {
  setTabRequestStates(prev => ({
    ...prev,
    [tabId]: { ...defaultRequestState, ...prev[tabId], ...patch },
  }));
}, []);

// Cancela de verdade o envio em andamento da aba: marca o controller (pro
// resultado que ainda chegar ser descartado) e manda o Rust interromper a
// request, fechando a conexão (ver cancel_http_request em lib.rs).
const cancelHttpForTab = (tabId: string) => {
  abortControllersRef.current[tabId]?.abort();
  const requestId = httpRequestIdsRef.current[tabId];
  if (requestId) {
    delete httpRequestIdsRef.current[tabId];
    invoke('cancel_http_request', { requestId }).catch(() => {});
  }
};

const cleanupTabRequestState = useCallback((tabId: string) => {
  cancelHttpForTab(tabId);
  delete abortControllersRef.current[tabId];

  setTabRequestStates(prev => {
    if (!(tabId in prev)) return prev;
    const { [tabId]: _, ...rest } = prev;
    return rest;
  });
}, []);

const cleanupTabRequestStates = useCallback((tabIds: string[]) => {
  tabIds.forEach(cleanupTabRequestState);
}, [cleanupTabRequestState]);

const activeRequestState = activeTabId ? (tabRequestStates[activeTabId] ?? defaultRequestState) : defaultRequestState;
const isRequesting  = activeRequestState.isRequesting;
const startTime     = activeRequestState.startTime;
const requestError  = activeRequestState.error;
const isDebugging   = activeRequestState.isDebugging;
const aiDebugResult = activeRequestState.debugResult;



  useEffect(() => { tabsRef.current = tabs; }, [tabs]);
  useEffect(() => { collectionsRef.current = collections; }, [collections]);
  // Mesma ideia, pros environments: a base gravada no fim do push precisa do
  // estado de AGORA (que o merge do push pode ter acabado de trocar).
  const environmentsRef = useRef(environments);
  useEffect(() => { environmentsRef.current = environments; }, [environments]);
  useEffect(() => { markersRef.current = markers; }, [markers]);
  useEffect(() => { activeTabIdRef.current = activeTabId; }, [activeTabId]);
  // Troca de aba não pode deixar um "Clear?" pendente — senão um clique na
  // aba nova, sem querer no mesmo lugar, apaga a resposta dela.
  useEffect(() => { setConfirmClearResponse(false); }, [activeTabId]);
  useEffect(() => { selectedEnvIdRef.current = selectedEnvId; }, [selectedEnvId]);
  // Única fonte do indicador de "pendente de push" pro workspace atual: cobre
  // a abertura do app, trocar/criar/apagar workspace, tudo que muda
  // `selectedWorkspace` — sem precisar de uma chamada explícita de
  // setPendingPush em cada um desses lugares (e sem depender do efeito de
  // auto-save de collections/environments rodar sem estar suprimido pra
  // popular o estado, que é como funcionava antes).
  useEffect(() => { setPendingPush(readPendingPush(selectedWorkspace)); }, [selectedWorkspace]);


// Fecha o dropdown se clicar fora dele
useEffect(() => {
  const handleClickOutside = (event: MouseEvent) => {
    if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target as Node)) {
      setIsToolsMenuOpen(false);
    }
  };
  document.addEventListener('mousedown', handleClickOutside);
  return () => document.removeEventListener('mousedown', handleClickOutside);
}, []);




  useEffect(() => {
  const handleGlobalCopy = async (e: ClipboardEvent) => {
    // Monaco preenche e.clipboardData quando disponível; senão cai pra seleção normal
    const fromClipboardEvent = e.clipboardData?.getData('text/plain');
    const fromSelection = document.getSelection()?.toString();
    const text = fromClipboardEvent || fromSelection;

    if (!text) return;

    try {
      await writeText(text);
    } catch (err) {
      console.log('Falha ao espelhar cópia na API nativa do Tauri:', err);
    }
  };

  document.addEventListener('copy', handleGlobalCopy);
  return () => document.removeEventListener('copy', handleGlobalCopy);
}, []);


  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let isMounted = true;

    (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const u = await listen<string>('script-log', (event) => {
        if (isMounted) {
          try {
            const parsed = JSON.parse(event.payload) as { level?: string; message?: string };
            const level: ConsoleLogLevel = (['log', 'info', 'warn', 'error'] as const).includes(parsed.level as ConsoleLogLevel)
              ? (parsed.level as ConsoleLogLevel)
              : 'log';
            pushLog(level, parsed.message ?? event.payload, { source: 'script' });
          } catch {
            // Antes um payload não-JSON caía aqui (era o texto bruto da
            // exceção de script, emitido em paralelo ao retorno normal do
            // invoke) e virava um log duplicado com nível errado ('log' em
            // vez de 'error'). O backend não emite mais esse evento nesse
            // caso (ver execute_script_backend em lib.rs) — o erro chega só
            // uma vez, já como 'error', via o retorno do invoke abaixo.
            pushLog('warn', event.payload, { source: 'script' });
          }
        }
      });

      if (!isMounted) {
        u();
      } else {
        unlisten = u;
      }
    })();

    return () => {
      isMounted = false;
      unlisten?.();
    };
  }, [pushLog]);


useEffect(() => {
  let cancelled = false;

  (async () => {
    try {
      const storedPanelSizes    = localStorage.getItem(PANEL_SIZES_STORAGE_KEY);
      const storedConsoleHeight = localStorage.getItem(CONSOLE_HEIGHT_STORAGE_KEY);

      if (storedPanelSizes)    setPanelSizes(JSON.parse(storedPanelSizes));
      if (storedConsoleHeight) setConsoleHeight(Number(storedConsoleHeight));

      let initialWorkspace = await getSelectedWorkspace();

      // ✅ Se nenhum workspace foi selecionado ainda, mas já existem
      //    workspaces salvos, cai no primeiro da lista em vez de
      //    carregar o bucket vazio ("").
      if (!initialWorkspace) {
        const existing = await listWorkspaces();
        if (existing.length > 0) {
          initialWorkspace = existing[0].path;
          await persistSelectedWorkspace(initialWorkspace);
        }
      }
  const [loadedTabs, loadedBases, loadedActiveId, loadedSessions, loadedSessionId, localData, loadedMarkers] = await Promise.all([
        loadTabs(initialWorkspace),
        loadTabBases(initialWorkspace),
        loadActiveTabId(initialWorkspace),
        loadTabSessions(),
        loadCurrentSessionId(),
        loadWorkspaceLocalData(initialWorkspace),
        loadWorkspaceMarkers(initialWorkspace),
        // Rascunhos e clipboard da árvore: as telas os leem na hora.
        openSecureLocal(),
      ]);

      if (cancelled) return;

      selectedWorkspaceRef.current = initialWorkspace;
      setSelectedWorkspace(initialWorkspace);
      setTabs(loadedTabs);
      setActiveTabId(loadedActiveId);
      setTabSessions(loadedSessions);
      // De outro workspace (gravada antes de a troca sair da sessão): não é a atual.
      const loadedSession = loadedSessions.find(s => s.id === loadedSessionId);
      setCurrentSessionId(loadedSession?.workspace && loadedSession.workspace !== initialWorkspace ? null : loadedSessionId);
      // backfill antes de marcar a flag: se os dados do workspace vierem
      // corrompidos, isto lança e cai no catch — com a flag já em true
      // antes disso, ficaria presa e engoliria a próxima edição de verdade.
      const fixedCollections = backfillExampleRequests(localData.collections);
      // Environments: isso é o estado inicial vindo do disco, não uma edição
      // do usuário — sem isso, o efeito de auto-save marcava tudo como
      // "pendente de push" assim que o app abria (baseline de comparação
      // começa vazio nesse primeiro run). Collections não tem a flag
      // equivalente de propósito: o primeiro run também reconcilia cada
      // collection com a base sincronizada (loadSyncBase mais abaixo no
      // efeito) — suprimir tiraria essa única checagem.
      suppressEnvPendingMarkRef.current = true;
      skipNextEnvironmentsSaveRef.current = localData.environments;
      setTabs(openSavedTabs(loadedTabs, loadedBases, fixedCollections));
      setCollections(fixedCollections);
      setEnvironments(localData.environments);
      setMarkers(loadedMarkers as Marker[]);
    } catch (err) {
      // Dados corrompidos do workspace inicial não podem impedir o app de
      // abrir — segue com o estado vazio (o usuário ainda consegue trocar
      // pra outro workspace pelo seletor) em vez de travar na tela de carregamento.
      console.error('Hydration error:', err);
      if (!cancelled) toast.error(syncDiffStrings(getLanguage()).wsLoadLastFailed);
    } finally {
      if (!cancelled) {
        tabsHydrated.current = true;
        setHydrated(true);
      }
    }
  })();

  return () => { cancelled = true; };
}, []);

  // Faxina da cota, uma vez por abertura.
  //
  // O localStorage é ~5 MiB para o app INTEIRO, e quem o enchia não era
  // quem quebrava: o histórico de respostas chegou a 2,2 MB em 257 chaves
  // engolindo a cota em silêncio, e o erro aparecia na gravação seguinte —
  // o tamanho dos painéis. Some a isso ~577 KB de chaves que nada mais lê,
  // restos de quando o histórico de runs vivia aqui.
  //
  // Na partida porque é o único momento sem nada pendente: nenhuma janela
  // de resposta destacada a meio caminho, nenhum run em andamento.
  useEffect(() => {
    const swept = sweepDeadKeys();
    if (swept.removed) {
      console.log(`Storage cleanup: ${swept.removed} dead key(s), ${Math.round(swept.freedBytes / 1024)} KB freed`);
    }
  }, []);

  // safeSetItem, e não setItem: estas são preferências de layout, gravadas a
  // cada arrastada de divisória. Com a cota cheia, o setItem cru jogava um
  // QuotaExceededError pra fora do efeito e derrubava a janela inteira —
  // crash por causa da largura de um painel.
  useEffect(() => {
    if (!tabsHydrated.current) return;
    safeSetItem(PANEL_SIZES_STORAGE_KEY, JSON.stringify(panelSizes));
  }, [panelSizes]);

  useEffect(() => {
    if (!tabsHydrated.current) return;
    safeSetItem(RESPONSE_LAYOUT_STORAGE_KEY, responseLayout);
  }, [responseLayout]);

  useEffect(() => {
    if (!tabsHydrated.current) return;
    safeSetItem(CONSOLE_HEIGHT_STORAGE_KEY, String(consoleHeight));
  }, [consoleHeight]);

  const handleConsoleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isResizingConsole.current = true;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizingConsole.current) return;
      // altura = distância do rodapé (status bar tem 24px, h-6) até o cursor
      const newHeight = window.innerHeight - moveEvent.clientY - 24;
      const clamped = Math.min(Math.max(newHeight, 100), window.innerHeight - 200);
      setConsoleHeight(clamped);
    };

    const handleMouseUp = () => {
      isResizingConsole.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, []);


// DEPOIS
useEffect(() => {
  if (!tabsHydrated.current) return;
  saveTabSessions(tabSessions).catch(err => console.error('Erro ao salvar sessões:', err));
}, [tabSessions]);

useEffect(() => {
  if (!tabsHydrated.current) return;
  saveCurrentSessionId(currentSessionId).catch(err => console.error('Erro ao salvar sessão atual:', err));
}, [currentSessionId]);

// DEPOIS — substitua pelo bloco abaixo (mantém getRequestPanelSize igual, troca só o resize handler)
const getRequestPanelSize = useCallback((tabId: string | null): number => {
  if (tabId && panelSizes[tabId] != null) return panelSizes[tabId];
  return 50;
}, [panelSizes]);

// Aplica o tamanho salvo da tab de forma imperativa, sem remontar o Group
useEffect(() => {
  if (!activeTabId) return;
  const size = getRequestPanelSize(activeTabId);
  requestGroupRef.current?.setLayout({
    'request-panel': size,
    'response-panel': 100 - size,
  });
}, [activeTabId, getRequestPanelSize]);

// Só grava no estado quando o layout muda (usuário soltou o handle)
const handleRequestLayoutChanged = useCallback(
  (layout: import('react-resizable-panels').Layout) => {
    if (!activeTabId) return;
    const requestSize = layout['request-panel'];
    if (requestSize == null) return;
    const rounded = Math.round(requestSize);
    setPanelSizes(prev => (prev[activeTabId] === rounded ? prev : { ...prev, [activeTabId]: rounded }));
  },
  [activeTabId]
);


const handleWorkspaceChange = useCallback(async (newWorkspace: string) => {
  if (newWorkspace === selectedWorkspaceRef.current) return;

  isSwitchingWorkspaceRef.current = true;
  try {
    const previousWorkspace = selectedWorkspaceRef.current;

    if (tabsHydrated.current) {
      await saveTabs(previousWorkspace, tabsRef.current, basesOfOpenTabs());              // ✅
      await saveActiveTabId(previousWorkspace, activeTabIdRef.current); // ✅
    }

    const [workspaceTabs, workspaceActiveId] = await Promise.all([
      loadTabs(newWorkspace),
      loadActiveTabId(newWorkspace),
    ]);

    selectedWorkspaceRef.current = newWorkspace;
    setSelectedWorkspace(newWorkspace);
    await persistSelectedWorkspace(newWorkspace);
    setCurrentSessionId(null);
    setTabs(workspaceTabs);
    setActiveTabId(workspaceActiveId);
  } finally {
    isSwitchingWorkspaceRef.current = false;
  }
}, []); // ✅ deps vazio agora é seguro, porque só usa refs, não state direto

// A trava pra mudar o workspace aberto (lib/sync/syncLock). `null` = agora não
// dá, e a pessoa já foi avisada.
const beginWorkspaceChange = useCallback((held?: string | null): string | null => {
  const start = acquireWorkspaceChange(diffOpenRef.current, held);
  if ('lock' in start) return start.lock;
  toast.error(start.blockedBy === 'review' ? syncText.workspaceChangeReviewOpen : syncText.workspaceChangeSyncRunning);
  return null;
}, [syncText]);

const canChangeWorkspace = useCallback(() => {
  const lock = beginWorkspaceChange();
  releaseSyncLock(lock);
  return lock !== null;
}, [beginWorkspaceChange]);

const handleSelectWorkspace = useCallback(async (path: string, heldLock?: string | null) => {
  if (path === selectedWorkspaceRef.current) return;

  const lock = beginWorkspaceChange(heldLock);
  if (!lock) return;
  isSwitchingWorkspaceRef.current = true;
  // O carregamento aparece só se a troca demorar (workspace grande): numa
  // troca instantânea ele só piscaria.
  const showLoader = setTimeout(() => setSwitchingWorkspace(path), 150);
  try {
    const previousWorkspace = selectedWorkspaceRef.current;

    if (tabsHydrated.current) {
      await saveTabs(previousWorkspace, tabsRef.current, basesOfOpenTabs());
      await saveActiveTabId(previousWorkspace, activeTabIdRef.current);
      await saveActiveEnvironmentId(previousWorkspace, selectedEnvIdRef.current);
    }

    const [workspaceTabs, workspaceBases, workspaceActiveId, localData, savedEnvId, workspaceMarkers] = await Promise.all([
      loadTabs(path),
      loadTabBases(path),
      loadActiveTabId(path),
      loadWorkspaceLocalData(path),
      loadActiveEnvironmentId(path),
      loadWorkspaceMarkers(path),
    ]);

    selectedWorkspaceRef.current = path;
    setSelectedWorkspace(path);
    await persistSelectedWorkspace(path);

    // A sessão aberta é do outro workspace: com ela ainda como a atual, o
    // "Update" gravava nela as abas deste.
    setCurrentSessionId(null);
    setTabs(workspaceTabs);
    setActiveTabId(workspaceActiveId);
    // backfill antes de marcar as flags: se os dados do workspace vierem
    // corrompidos, isto lança e cai no catch — com as flags já em true
    // antes disso, ficariam presas e engoliriam a próxima edição de verdade.
    const fixedCollections = backfillExampleRequests(localData.collections);
    // Carregar os dados do workspace não é uma edição do usuário — sem isso
    // o efeito de auto-save marca o workspace recém-aberto como "pendente
    // de push" mesmo sem nenhuma alteração real (isSwitchingWorkspaceRef já
    // volta a false antes desse efeito rodar, então não protege por si só).
    // O que está REALMENTE pendente desse workspace vem do efeito que
    // recarrega `pendingPush` sempre que `selectedWorkspace` muda.
    suppressPendingMarkRef.current = true;
        suppressEnvPendingMarkRef.current = true;
    // E também não precisa regravar no disco o que acabou de ser lido de lá
    // (environments: setCollections passa por backfillExampleRequests, que
    // sempre devolve array novo — não dá pra pular com segurança por
    // identidade, então collections continua salvando como antes).
    skipNextEnvironmentsSaveRef.current = localData.environments;
    // Os refs já na hora: um push na fila começa assim que a trava sair, antes
    // do próximo render, e leria a árvore do workspace anterior.
    collectionsRef.current = fixedCollections;
    environmentsRef.current = localData.environments;
    setTabs(openSavedTabs(workspaceTabs, workspaceBases, fixedCollections));
    markersRef.current = workspaceMarkers as Marker[];
    setCollections(fixedCollections);
    setEnvironments(localData.environments);
    setMarkers(workspaceMarkers as Marker[]);
    // Restauração autoritativa: usa o id salvo especificamente pra ESSE
    // workspace, em vez de deixar o id antigo (de outro workspace) parado
    // no estado e confiar numa checagem de "ainda existe na lista?" — que
    // dá falso positivo quando duas envs de workspaces diferentes têm o
    // mesmo id (ex: puxadas do GitHub a partir de uma pasta duplicada).
    const envExists = !!savedEnvId && localData.environments.some(e => e.id === savedEnvId);
    setSelectedEnvId(envExists ? savedEnvId : null);
  } catch (err) {
    // Dados corrompidos de UM workspace (JSON inválido no store, etc.) não
    // podem derrubar o app inteiro — fica no workspace anterior e avisa.
    console.error(`Erro ao carregar o workspace "${path}":`, err);
    toast.error(syncDiffStrings(getLanguage()).wsOpenFailed(path));
  } finally {
    clearTimeout(showLoader);
    setSwitchingWorkspace(null);
    isSwitchingWorkspaceRef.current = false;
    if (lock !== heldLock) releaseSyncLock(lock);
  }
}, [beginWorkspaceChange, setEnvironments, setSelectedEnvId]);

// Esquece o estado de sincronização de um workspace (pelo nome): a base da
// última sincronização, a pendência de push, as versões dos arquivos tidas
// como sincronizadas, os marcadores, os grupos de abas e a env ativa.
//
// Excluir um workspace apagava só abas, collections e environments. Criado
// (ou importado do GitHub) de novo com o MESMO nome — o jeito natural de
// "baixar limpo" —, ele herdava a base velha: o Pull lia tudo o que está no
// GitHub como "apagado aqui" e não trazia nada, e o push seguinte propunha
// apagar do GitHub os arquivos do time.
const forgetWorkspaceSyncState = async (path: string) => {
  if (!path) return;
  await Promise.all([
    deleteSyncBase(path),
    saveWorkspaceMarkers(path, []),
    saveTabGroups(path, []),
    saveActiveEnvironmentId(path, null),
  ]);
  clearWorkspacePendingPush(path);
  try {
    await githubSyncRef.current?.restoreSynced(path, {});
  } catch {
    /* sem GitHub configurado: nada registrado */
  }
};

// O workspace daqui fica, mas o GitHub não tem (ou deixou de ter) a pasta
// dele: a base da sincronização, que dizia "tudo sincronizado", faria o sync
// seguinte ler as collections como "apagadas lá" e tirá-las daqui. Sem base,
// ele volta a ser um workspace que nunca subiu, e o que existe aqui fica
// marcado pra enviar. Usado ao apagar a pasta do GitHub e quando o renomear
// não conseguiu mover a pasta pro nome novo.
//
// `keepBase`: a base DESTE repositório continua valendo (voltou a ele depois de
// sincronizar com outro); só o que difere dela fica marcado.
const forgetRemoteBaseKeepLocal = async (workspaceName: string, keepBase?: NodeHashes) => {
  if (!workspaceName) return;
  if (!keepBase) await clearSyncBase(workspaceName);
  const isOpen = selectedWorkspaceRef.current === workspaceName;
  const local = isOpen
    ? { collections: collectionsRef.current, environments: environmentsRef.current }
    : await loadWorkspaceLocalData(workspaceName);
  const { collectionIds, environmentIds, deleted } = keepBase
    ? pendingSinceBase(keepBase, (local.collections as CollectionItem[]) ?? [], (local.environments as Environment[]) ?? [])
    : { ...pendingIdsToKeepLocal(local.collections, local.environments), deleted: false };
  if (collectionIds.length > 0) markCollectionsPendingPush(workspaceName, collectionIds);
  if (environmentIds.length > 0) markEnvironmentsPendingPush(workspaceName, environmentIds);
  if (deleted) markFullPushRequired(workspaceName);
  // O Desfazer de um pull voltaria a base de antes dele — a do GitHub que
  // já não existe.
  if (undoRef.current?.workspace === workspaceName) undoRef.current = null;
  if (isOpen) setPendingPush(readPendingPush(workspaceName));
};

const isBaseFromRemote = async (workspaceName: string, remote: { collectionPaths: string[]; envPaths: string[] }) =>
  baseIsFromRemote(remote, (await githubSyncRef.current?.snapshotSynced(workspaceName)) ?? {});

// Antes de mesclar: base de outro GitHub (ver baseIsFromRemote) é esquecida, e
// o daqui fica marcado pra enviar. Gravado, e não só ignorado agora: depois de
// enviar UMA collection, a pasta de lá já não está vazia, e o sync seguinte
// apagaria as outras. Devolve se esqueceu. Trocou de repositório ou branch
// desde o último sync (syncRemoteChanged): a pendência daqui é a do outro, e
// sem marcá-la a mescla traria o deste por cima, sem perguntar.
const forgetBaseOfOtherRemote = async (workspaceName: string, remote: { collectionPaths: string[]; envPaths: string[] }) => {
  const changed = await syncRemoteChanged(workspaceName);
  const base = await loadSyncBase(workspaceName);
  if (!base && !changed) return false;
  const usable = base && (await isBaseFromRemote(workspaceName, remote)) ? base : undefined;
  if (usable && !changed) return false;
  await forgetRemoteBaseKeepLocal(workspaceName, usable);
  await markSyncRemote(workspaceName);
  return !usable;
};

// Environments daqui casados com os do GitHub só pelo nome passam a ter o
// id de lá (lib/sync/envMerge remoteEnvIdAdoption): o environment ativo e a
// pendência vão junto. Só no workspace aberto (é o que está em memória).
// Devolve se mudou algo — quem chama relê os environments dos refs.
const adoptRemoteEnvIdsHere = useCallback(async (workspaceName: string, remoteEnvs: Environment[]): Promise<boolean> => {
  if (workspaceName !== selectedWorkspaceRef.current) return false;
  const remap = remoteEnvIdAdoption(environmentsRef.current, remoteEnvs);
  if (remap.size === 0) return false;
  const next = environmentsRef.current.map(e => (remap.has(e.id) ? { ...e, id: remap.get(e.id)! } : e));
  suppressEnvPendingMarkRef.current = true;
  environmentsRef.current = next;
  setEnvironments(next);
  // A base vai junto: sem ela toda variável parecia "sem base, fica a sua", e o
  // envio seguinte gravava os valores velhos por cima dos do colega.
  await recordAdoptedBase(workspaceName, envBaseWithNewIds(await loadSyncBase(workspaceName), remap));
  await saveWorkspaceEnvironments(workspaceName, next);
  const pendingEnvs = readPendingPush(workspaceName).environments;
  const moved = pendingEnvs.filter(id => remap.has(id));
  if (moved.length > 0) {
    clearEnvironmentsPendingPush(workspaceName, moved);
    markEnvironmentsPendingPush(workspaceName, moved.map(id => remap.get(id)!));
    setPendingPush(readPendingPush(workspaceName));
  }
  const active = selectedEnvIdRef.current;
  if (active && remap.has(active)) {
    selectedEnvIdRef.current = remap.get(active)!;
    setSelectedEnvId(remap.get(active)!);
    await saveActiveEnvironmentId(workspaceName, remap.get(active)!);
  }
  return true;
}, [setEnvironments, setSelectedEnvId]);

const handleCreateWorkspace = useCallback(async (workspace: WorkspaceInfo) => {
  const lock = beginWorkspaceChange();
  if (!lock) return;
  isSwitchingWorkspaceRef.current = true;
  try {
    const previousWorkspace = selectedWorkspaceRef.current;
    // Workspace novo nasce sem passado: um que já existiu com este nome (e
    // foi excluído antes da correção acima) não pode deixar a base dele.
    await forgetWorkspaceSyncState(workspace.path);

    if (tabsHydrated.current) {
      await saveTabs(previousWorkspace, tabsRef.current, basesOfOpenTabs());
      await saveActiveTabId(previousWorkspace, activeTabIdRef.current);
      await saveActiveEnvironmentId(previousWorkspace, selectedEnvIdRef.current);
    }

    // Workspace novo nasce sempre vazio.
    selectedWorkspaceRef.current = workspace.path;
    setSelectedWorkspace(workspace.path);
    await persistSelectedWorkspace(workspace.path);

    setCurrentSessionId(null);
    setTabs([]);
    setActiveTabId(null);
    // Mesmo motivo do handleSelectWorkspace: workspace novo nasce vazio,
    // isso não é uma edição pra marcar como pendente de push.
    suppressPendingMarkRef.current = true;
        suppressEnvPendingMarkRef.current = true;
    collectionsRef.current = [];
    environmentsRef.current = [];
    // Os marcadores do workspace anterior entravam no novo.
    markersRef.current = [];
    setCollections([]);
    setEnvironments([]);
    setMarkers([]);
    setSelectedEnvId(null);
  } catch (err) {
    console.error(`Erro ao criar o workspace "${workspace.path}":`, err);
    toast.error(syncDiffStrings(getLanguage()).wsCreateFailed(workspace.name));
  } finally {
    isSwitchingWorkspaceRef.current = false;
    releaseSyncLock(lock);
  }
}, [beginWorkspaceChange, setEnvironments, setSelectedEnvId]);

const handleImportWorkspaceFromGitHub = useCallback(async (name: string) => {
  // Fora do try: quem chamou (o painel do GitHub) mostra que não importou.
  if (!canChangeWorkspace()) throw new Error(`"${name}" was not opened.`);
  try {
    // Tenta criar um workspace local novo com esse nome. Se já existir
    // localmente (createWorkspace retorna null nesse caso), apenas troca
    // para ele — sem apagar nenhum dado local já existente.
    const created = await createWorkspaceStore(name);
    if (created) {
      await handleCreateWorkspace(created);
    } else {
      await handleSelectWorkspace(name);
    }
    // As duas avisam o erro por conta própria e não lançam.
    if (selectedWorkspaceRef.current !== (created?.path ?? name)) throw new Error(`"${name}" was not opened.`);
    // Com dados aqui, só abre: receber é decisão da pessoa.
    if (collectionsRef.current.length > 0 || environmentsRef.current.length > 0) return false;
    // Um tick: os efeitos da troca de workspace rodam antes de chegar outra árvore.
    await new Promise(resolve => setTimeout(resolve, 0));
    const received = await runSyncActionRef.current?.('receive');
    const failure = received?.messages.find(m => m.type === 'error');
    if (failure) throw new Error(syncDiffStrings(getLanguage()).wsImportEmpty(name, failure.message));
    // Revisão aberta, ou nada lá pra trazer: o workspace só está aberto.
    return received?.result === 'done' && collectionsRef.current.length + environmentsRef.current.length > 0;
  } catch (err) {
    console.error(`Erro ao importar o workspace "${name}" do GitHub:`, err);
    throw err;
  }
}, [canChangeWorkspace, handleCreateWorkspace, handleSelectWorkspace]);

// `alreadyOnGitHub`: a pasta lá já tem o nome novo (stopIfRenamedOnGitHub).
const handleRenameWorkspaceLocal = useCallback(async (oldPath: string, newWorkspace: WorkspaceInfo, alreadyOnGitHub = false) => {
  const newPath = newWorkspace.path;

  // O nome já mudou na lista (WorkspaceSelector, depois do canChangeWorkspace):
  // aqui só dá pra esperar a vez, não recusar — sem migrar, os dados ficariam
  // no nome antigo.
  const lock = await waitForSyncTurn('workspace change');
  try {
    // Migra todos os dados do workspace antigo para o novo path. Faltavam
    // grupos de abas, a environment ativa, a base de sync (NodeHashes do
    // diff de três vias — sem ela o painel de sync passava a comparar contra
    // nada e avisava demais) e o catálogo de marcadores: cada um tem sua
    // própria chave namespaced por workspace, igual tabs/collections/
    // environments, mas não estavam sendo migrados — o rename "perdia" esses
    // dados (ficavam órfãos sob o path antigo).
    const [oldTabs, oldBases, oldActiveId, oldLocalData, oldTabGroups, oldActiveEnvId, oldMarkers] = await Promise.all([
      loadTabs(oldPath),
      loadTabBases(oldPath),
      loadActiveTabId(oldPath),
      loadWorkspaceLocalData(oldPath),
      loadTabGroups(oldPath),
      loadActiveEnvironmentId(oldPath),
      loadWorkspaceMarkers(oldPath),
    ]);

    await Promise.all([
      saveTabs(newPath, oldTabs, oldBases),
      saveActiveTabId(newPath, oldActiveId),
      saveWorkspaceCollections(newPath, oldLocalData.collections),
      saveWorkspaceEnvironments(newPath, oldLocalData.environments),
      saveTabGroups(newPath, oldTabGroups),
      saveActiveEnvironmentId(newPath, oldActiveEnvId),
      moveSyncBase(oldPath, newPath),
      saveWorkspaceMarkers(newPath, oldMarkers),
      alreadyOnGitHub ? githubSyncRef.current?.moveSynced(oldPath, newPath) : undefined,
    ]);

    // Limpa as chaves antigas pra não deixar lixo órfão no storage.
    await Promise.all([
      saveTabs(oldPath, [], {}),
      saveActiveTabId(oldPath, null),
      saveWorkspaceCollections(oldPath, []),
      saveWorkspaceEnvironments(oldPath, []),
      saveTabGroups(oldPath, []),
      saveActiveEnvironmentId(oldPath, null),
      saveWorkspaceMarkers(oldPath, []),
    ]);

    // A pendência de push também é por nome. Sem migrá-la, o "↑ para
    // enviar" do nome novo ficava vazio, a exclusão pendente se perdia e o
    // "Pull de todos" deixava de pular este workspace — substituindo o que
    // ainda não tinha sido enviado.
    const oldPending = readPendingPush(oldPath);
    if (oldPending.collections.length) markCollectionsPendingPush(newPath, oldPending.collections);
    if (oldPending.environments.length) markEnvironmentsPendingPush(newPath, oldPending.environments);
    if (oldPending.requiresFullPush) markFullPushRequired(newPath);
    clearWorkspacePendingPush(oldPath);

    if (selectedWorkspaceRef.current === oldPath) {
      selectedWorkspaceRef.current = newPath;
      setSelectedWorkspace(newPath);
      await persistSelectedWorkspace(newPath);
      setPendingPush(readPendingPush(newPath));
    }
  } catch (err) {
    // Se a migração falhar no meio do caminho, o registro do workspace já foi
    // renomeado (WorkspaceSelector chama renameWorkspaceStore antes disso) —
    // não deixa o erro subir e travar a UI, só avisa que os dados podem não
    // ter migrado por completo.
    console.error(`Erro ao renomear o workspace "${oldPath}" para "${newPath}":`, err);
    toast.error(syncDiffStrings(getLanguage()).wsRenameDataFailed);
    return;
  } finally {
    // Antes da pasta no GitHub: renomeá-la pega a trava por conta própria.
    releaseSyncLock(lock);
  }

  if (alreadyOnGitHub) {
    toast.success(syncDiffStrings(getLanguage()).wsRenamedHere(newPath));
    return;
  }

  // Renomeia a pasta remota também, se este workspace estiver sincronizado.
  // Sem isso, a pasta antiga ("Postman/<nome antigo>") continua existindo no
  // GitHub, e um Pull de todos os workspaces mais tarde a redescobre como se
  // fosse um workspace novo — recriando localmente o que acabou de ser
  // renomeado, com os dados antigos. Erro aqui tem seu próprio aviso (abaixo),
  // separado do catch acima: a migração LOCAL já terminou e não deve parecer
  // que falhou só porque o GitHub não respondeu.
  //
  // A base já foi migrada pro nome novo (acima). Se a pasta lá continuou com
  // o nome antigo — erro, outro sync rodando —, o nome novo não
  // existe no GitHub, e com a base o sync seguinte tiraria daqui tudo como
  // "apagado lá". Esquece a base: o próximo push cria a pasta com o nome novo.
  const text = syncDiffStrings(getLanguage());
  let failure: string | null = null;
  try {
    failure = remoteRenameFailure(await githubSyncRef.current?.renameWorkspace(oldPath, newPath), undefined, text.wsRenameRemoteBusy);
  } catch (err) {
    console.error(`Erro ao renomear a pasta remota de "${oldPath}" para "${newPath}":`, err);
    failure = remoteRenameFailure(undefined, err);
  }
  if (failure !== null) {
    await forgetRemoteBaseKeepLocal(newPath);
    toast.error(
      text.wsRenameRemoteFailed,
      {
        description: `${failure} — ${text.wsRenameRemoteNext}`,
        duration: 12000,
      }
    );
  }
}, []);

// A pasta deste workspace sumiu do GitHub porque alguém a renomeou: enviar a
// recriaria com o nome antigo e o time ficaria com dois workspaces. Avisa,
// oferece o mesmo nome aqui e devolve true (quem chama para).
const stopIfRenamedOnGitHub = useCallback(async (workspaceName: string, remote: { collectionPaths: string[]; envPaths: string[] }) => {
  if (remote.collectionPaths.length + remote.envPaths.length > 0) return false;
  const to = await githubSyncRef.current?.renamedOnGitHub(workspaceName);
  if (!to) return false;
  const text = syncDiffStrings(getLanguage());
  // O mesmo cálculo do renomear: nome já usado aqui, ou que aqui viraria outro.
  const possible = computeRenamedWorkspaces(await listWorkspaces(), workspaceName, to)?.renamed.path === to;
  const message = possible ? text.wsRenamedThere(workspaceName, to) : text.wsRenamedThereTaken(workspaceName, to);
  const action = possible
    ? {
        label: text.wsRenameHere(to),
        run: () => void (async () => {
          const lock = beginWorkspaceChange();
          if (!lock) return;
          releaseSyncLock(lock);
          const renamed = await renameWorkspaceStore(workspaceName, to);
          if (renamed) await handleRenameWorkspaceLocal(workspaceName, renamed, true);
        })(),
      }
    : undefined;
  toast.warning(message, { duration: 20000, action: action && { label: action.label, onClick: action.run } });
  reportSyncStatus('error', message, action);
  return true;
}, [beginWorkspaceChange, handleRenameWorkspaceLocal]);

useEffect(() => {
  if (!tabsHydrated.current || isSwitchingWorkspaceRef.current) return;
  // Fechada ou salva, a aba não tem mais edição: a base velha dela dava conflito
  // falso (ou engolia a edição) ao reabrir a mesma request.
  for (const id of [...syncedUnderTabRef.current.keys()]) {
    if (!tabs.some(t => t.id === id && t.isDirty)) syncedUnderTabRef.current.delete(id);
  }
  saveTabs(selectedWorkspace, tabs, basesOfOpenTabs()).catch(err => console.error('Erro ao salvar tabs:', err));
}, [tabs, selectedWorkspace]);

// Grupos da barra de abas, por workspace. Efeito próprio (e não junto da
// carga de tabs, que acontece em cinco lugares diferentes) pra não ter que
// mexer na coreografia de troca de workspace.
useEffect(() => {
  tabGroupsLoadedRef.current = false;
  loadTabGroups(selectedWorkspace)
    .then(loaded => setTabGroups(loaded))
    .catch(err => console.error('Erro ao carregar grupos de abas:', err))
    .finally(() => { tabGroupsLoadedRef.current = true; });
}, [selectedWorkspace]);

useEffect(() => {
  if (!tabGroupsLoadedRef.current || isSwitchingWorkspaceRef.current) return;
  saveTabGroups(selectedWorkspace, liveTabGroups).catch(err =>
    console.error('Erro ao salvar grupos de abas:', err)
  );
}, [liveTabGroups, selectedWorkspace]);

useEffect(() => {
  if (!tabsHydrated.current || isSwitchingWorkspaceRef.current) return;
  saveActiveTabId(selectedWorkspace, activeTabId).catch(err => console.error('Erro ao salvar activeTabId:', err));
}, [activeTabId, selectedWorkspace]);

const handleUpdateCurrentSession = useCallback(() => {

  if(tabs.length <=0) return;

  if (!currentSessionId) return;
  setTabSessions(prev => prev.map(s =>
    s.id === currentSessionId
      ? {
          ...s,
          tabs: stripTabsForSession(tabs),
          bases: sessionBases(tabs, syncedUnderTabRef.current, collectionsRef.current),
          activeTabId,
          groups: liveTabGroups,
          savedAt: Date.now(),
          workspace: selectedWorkspace,
        }
      : s
  ));
// Os grupos e o workspace entram nas deps: sem eles, renomear ou recolher um
// grupo (muda só os grupos) e clicar "Update" gravava os grupos de antes.
}, [currentSessionId, tabs, activeTabId, liveTabGroups, selectedWorkspace]);

const handleLoadSession = useCallback((sessionId: string) => {
  const target = tabSessions.find(s => s.id === sessionId);
  if (!target) return;

  // Antes isso "autosalvava" a sessão atual por cima ao trocar de grupo —
  // mas isso sobrescrevia silenciosamente o grupo de origem com as abas que
  // estivessem abertas no momento (ex: uma aba fechada sem querer, ou abas
  // avulsas sem relação com o grupo), apagando itens do grupo sem o usuário
  // pedir. Persistir mudanças num grupo é sempre uma ação explícita (botão
  // "Update", que já existe pra isso e mostra o indicador de "não salvo") —
  // trocar de grupo só deve carregar o alvo, nunca gravar por cima da origem.
  // As abas guardadas são de quando a sessão foi salva: as sem edição mostram a
  // request de agora. Abrir a cópia velha fazia o Save gravá-la por cima.
  setTabs(closeSavedStreams(openSavedTabs(target.tabs, target.bases, collectionsRef.current)));
  setActiveTabId(target.activeTabId);
  // Os grupos voltam junto. Sem isto, restaurar uma sessão de doze abas
  // devolvia as doze soltas — a organização montada à mão sumia. Sessão
  // anterior a este campo não tem grupos, e aí a barra fica sem eles, como
  // antes.
  setTabGroups(target.groups ?? []);
  setCurrentSessionId(target.id);
}, [tabSessions]);

// Sair da sessão sem mexer nas abas.
//
// "Não quero usar esta sessão agora" não é "quero fechar meu trabalho": as
// abas continuam abertas, só deixam de pertencer a ela — nada do que for
// feito daqui pra frente aparece como alteração pendente dela, e o botão
// volta a dizer "No group".
//
// A sessão em si fica intacta, com o último estado salvo.
const handleLeaveSession = useCallback(() => {
  setCurrentSessionId(null);
}, []);

const handleDeleteSession = useCallback((sessionId: string) => {
  setTabSessions(prev => prev.filter(s => s.id !== sessionId));
  setCurrentSessionId(prev => (prev === sessionId ? null : prev));
}, []);

const handleRenameSession = useCallback((sessionId: string, newName: string) => {
  const trimmed = newName.trim();
  if (!trimmed) return;
  setTabSessions(prev => prev.map(s => s.id === sessionId ? { ...s, name: trimmed } : s));
}, []);

// Tab Group -> Flow: passo 1, entra em "modo escolher pasta" na sidebar.
const handleConvertSessionToFlow = useCallback((session: TabSession) => {
  if (session.tabs.length === 0) {
    toast.error('This group has no tabs to convert.');
    return;
  }
  setSavePickerTabId(null);
  setFlowPickerSession(session);
}, []);

const handleCancelFlowPicker = useCallback(() => {
  setFlowPickerSession(null);
}, []);

// Menu de contexto da aba -> Flow: mesmo picker de pasta do "Convert to
// Flow", mas com TODAS as abas abertas em vez das de um grupo específico.
const handleAddAllTabsToFlow = useCallback(() => {
  const openTabs = tabsRef.current;
  if (openTabs.length === 0) {
    toast.error('There are no open tabs to add.');
    return;
  }
  setSavePickerTabId(null);
  setFlowPickerSession({
    id: crypto.randomUUID(),
    name: 'Open Tabs',
    tabs: openTabs,
    activeTabId: activeTabIdRef.current,
    savedAt: Date.now(),
  });
}, []);

// Tab Group -> Flow: passo 2, chamado quando o usuário clica numa pasta na
// árvore enquanto o picker está ativo. Cria uma pasta nova (nome do grupo)
// dentro da pasta escolhida, com um request salvo por aba do grupo.
const handlePickFlowFolder = useCallback((folderId: string) => {
  const session = flowPickerSession;
  if (!session) return;

  const newFolder: CollectionItem = {
    id: crypto.randomUUID(),
    name: session.name,
    type: 'folder',
    item: session.tabs.map(createRequestItemFromTab),
  };

  setCollections(prev => addNode(prev, folderId, newFolder));
  setFlowPickerSession(null);
  toast.success(`Flow "${session.name}" created with ${session.tabs.length} request${session.tabs.length === 1 ? '' : 's'}.`);
}, [flowPickerSession]);

// Aba do "+" ou órfã (request apagada): passo 2 do Save, a pasta clicada no
// modo de escolher pasta. A aba passa a ser a request criada, e os próximos
// Ctrl+S salvam nela pelo caminho normal.
const handlePickSaveFolder = useCallback(async (folderId: string) => {
  const tabId = savePickerTabId;
  setSavePickerTabId(null);
  const tab = tabId ? tabsRef.current.find(t => t.id === tabId) : undefined;
  if (!tab) return;
  const folder = findNodeById(collectionsRef.current, folderId);
  if (!folder) return;
  const created = createRequestItemFromTab(tab);
  const item: CollectionItem = { ...created, id: placedRequestId(tab, created.id) };
  const next = addNode(collectionsRef.current, folderId, item);
  setCollections(next);
  await saveWorkspaceCollections(selectedWorkspaceRef.current, next);
  setTabs(prev => prev.map(t => (t.id === tab.id ? { ...tabAfterPlacing(t, item), isDirty: editedSince(tab, t) } : t)));
  setActiveTabId(prev => (prev === tab.id ? item.id : prev));
  removeTabDrafts([tab.id]);
  toast.success(`Saved "${item.name}" in "${folder.name}"`);
}, [savePickerTabId]);

// Fechar a aba (ou trocar de workspace) com a escolha aberta encerra o modo.
const savePickerTab = savePickerTabId ? tabs.find(t => t.id === savePickerTabId) : undefined;

const handleCancelSavePicker = useCallback(() => {
  setSavePickerTabId(null);
}, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!sendDropdownRef.current?.contains(e.target as Node)) {
        setIsSendDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

const handleCancelRequest = useCallback(() => {
  if (!activeTabId) return;
  cancelHttpForTab(activeTabId);
  patchTabRequestState(activeTabId, { isRequesting: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [activeTabId, patchTabRequestState]);

const handleDebugWithAI = useCallback(() => {
  if (!activeTab || !requestError) return;
  const tabId = activeTab.id;
  patchTabRequestState(tabId, { isDebugging: true });
  const envMap = buildEnvMap(activeEnv?.values);
  setTimeout(() => {
    const diagnosis = diagnoseError(activeTab.urlInput || '', requestError, envMap);
    patchTabRequestState(tabId, { debugResult: diagnosis, isDebugging: false });
    pushLog('info', `Debug with AI: ${diagnosis}`);
  }, 400);
}, [activeTab, activeEnv, requestError, patchTabRequestState]);

  function handleImportCurl(parsed: ParsedCurlRequest) {
    const newTab: Tab = {
      id: crypto.randomUUID(),
      ...curlToTabFields(parsed),
      // Ainda sem pasta, como a aba do "+": o Save pergunta onde, e fechar
      // avisa antes.
      isNew: true,
      isDirty: true,
      scripts: { preRequest: '', postResponse: '' },
      response: null,
      responseTime: 0,
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.id);
    setImportOpen(false);
  }

const pushTabHistory = useCallback((tabId: string, updateKeys: string[], withBody = false) => {
  const prevTab = tabsRef.current.find(t => t.id === tabId);
  if (!prevTab) return;

  const changeKey = updateKeys.slice().sort().join(',');
  const now = Date.now();
  const last = lastHistoryPushRef.current.get(tabId);

  // Edições seguidas no(s) mesmo(s) campo(s) dentro da janela de coalescing
  // (ex: digitando na URL) não criam um novo passo de undo — só estende a janela.
  if (last && last.key === changeKey && now - last.time < UNDO_COALESCE_MS) {
    lastHistoryPushRef.current.set(tabId, { key: changeKey, time: now });
    return;
  }

  const stack = undoStackRef.current.get(tabId) ?? [];
  stack.push(extractSnapshot(prevTab, withBody));
  undoStackRef.current.set(tabId, stack);
  redoStackRef.current.delete(tabId);
  lastHistoryPushRef.current.set(tabId, { key: changeKey, time: now });
}, []);

// Abas recarregadas por fora (sync, Save mesclado, agente): ver forgetHistory.
const forgetTabHistory = useCallback((tabIds: Iterable<string>) => {
  forgetHistory([undoStackRef.current, redoStackRef.current, lastHistoryPushRef.current], tabIds);
}, []);

// A árvore mudou por fora das abas (segredos tirados, "Save to all"): a aba sem
// edição passa a mostrar a request nova; com edição, o Save junta as duas
// (mergeTabSave). Sem isto o Save seguinte da aba desfazia a mudança.
const refreshOpenTabs = useCallback((before: CollectionItem[], after: CollectionItem[], exceptId?: string) => {
  const others = tabsRef.current.filter(t => t.id !== exceptId);
  const { reloaded, dirty } = tabsAfterSync(others, before, after, buildTabFromItem);
  for (const tab of dirty) rememberMergeBase(syncedUnderTabRef.current, tabsRef.current, tab.id, before);
  if (reloaded.length === 0) return;
  const ids = new Set(reloaded.map(t => t.id));
  for (const id of ids) syncedUnderTabRef.current.delete(id);
  forgetTabHistory(ids);
  setTabs(prev =>
    prev.map(t => {
      const item = !t.isDirty && ids.has(t.id) ? findNodeById(after, t.id) : null;
      return item ? reloadedTab(t, item, buildTabFromItem) : t;
    })
  );
}, [forgetTabHistory]);

// Grava a árvore com os segredos tirados e cria as variáveis extraídas no
// environment ativo.
//
// Só local, como todo save: o push continua sendo ação explícita. Tirar uma
// credencial da request não deve disparar um commit por conta própria.
const handleApplySecrets = useCallback(async (
  roots: CollectionItem[],
  variables: { key: string; value: string }[]
) => {
  const before = collectionsRef.current;
  setCollections(roots);
  // A aba aberta ainda tem o segredo: o próximo Save o gravaria de volta.
  refreshOpenTabs(before, roots);
  await saveWorkspaceCollections(selectedWorkspaceRef.current, roots);

  if (variables.length === 0) return;

  setEnvironments(prev => prev.map(env => {
    if (env.id !== selectedEnvId) return env;
    const existing = new Set(env.values.map(v => v.key));
    // Variável de mesmo nome já existente não é sobrescrita: o valor que
    // está lá pode ser o certo, e trocá-lo em silêncio quebraria quem o usa.
    const novas = variables
      .filter(v => !existing.has(v.key))
      .map(v => ({ id: crypto.randomUUID(), key: v.key, value: v.value, enabled: true, type: 'default' }));
    return novas.length ? { ...env, values: [...env.values, ...novas], isDirty: true } : env;
  }));
}, [selectedEnvId, setEnvironments, refreshOpenTabs]);

const updateTabById = useCallback((tabId: string, updates: Partial<Tab>) => {
  const isContentChange = isContentUpdate(updates);

  const historyKeys = getHistoryKeys(updates);
  if (historyKeys.length > 0) {
    pushTabHistory(tabId, historyKeys, changesBody(updates));
  }

  setTabs(prev => prev.map(tab =>
    tab.id === tabId ? { ...tab, ...updates, ...(isContentChange ? { isDirty: true } : {}) } : tab
  ));
}, [pushTabHistory]);

// Aplica um snapshot salvo (usado por undo/redo) sem passar pelo histórico,
// pra não gerar um novo passo de undo ao restaurar um estado anterior.
const applyTabSnapshot = useCallback((tabId: string, snapshot: TabSnapshot) => {
  setTabs(prev => prev.map(tab =>
    tab.id === tabId ? { ...tab, ...snapshot, isDirty: true } : tab
  ));
}, []);

const handleUndo = useCallback(() => {
  const tabId = activeTabIdRef.current;
  if (!tabId) return;
  const currentTab = tabsRef.current.find(t => t.id === tabId);
  if (!currentTab) return;

  const previous = stepHistory(undoStackRef.current, redoStackRef.current, currentTab);
  if (!previous) return;
  lastHistoryPushRef.current.delete(tabId);

  applyTabSnapshot(tabId, previous);
}, [applyTabSnapshot]);

const handleRedo = useCallback(() => {
  const tabId = activeTabIdRef.current;
  if (!tabId) return;
  const currentTab = tabsRef.current.find(t => t.id === tabId);
  if (!currentTab) return;

  const next = stepHistory(redoStackRef.current, undoStackRef.current, currentTab);
  if (!next) return;
  lastHistoryPushRef.current.delete(tabId);

  applyTabSnapshot(tabId, next);
}, [applyTabSnapshot]);

// Limpa o histórico de undo/redo de abas que não existem mais (fechadas).
const pruneTabHistory = useCallback((keepIds: Set<string>) => {
  for (const key of Array.from(undoStackRef.current.keys())) {
    if (!keepIds.has(key)) undoStackRef.current.delete(key);
  }
  for (const key of Array.from(redoStackRef.current.keys())) {
    if (!keepIds.has(key)) redoStackRef.current.delete(key);
  }
  for (const key of Array.from(lastHistoryPushRef.current.keys())) {
    if (!keepIds.has(key)) lastHistoryPushRef.current.delete(key);
  }
}, []);

// Ctrl+Z / Cmd+Z (undo) e Ctrl+Shift+Z / Cmd+Shift+Z / Ctrl+Y (redo), igual ao Postman.
// Dentro do Monaco (editor de body/scripts) deixamos o undo nativo do próprio
// editor agir — ele já tem histórico próprio e interceptar aqui quebraria isso.
// Campo fora da request (busca da árvore, Runner, Settings) também fica com o
// undo dele.
useEffect(() => {
  const handleKeyDown = (e: KeyboardEvent) => {
    const action = undoShortcut(e);
    if (!action) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest?.('.monaco-editor, [data-native-undo]')) return;
    if (!isRequestShortcut(e)) return;

    e.preventDefault();
    if (action === 'redo') handleRedo();
    else handleUndo();
  };

  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);
}, [handleUndo, handleRedo]);

// Ctrl+K / Cmd+K: abre o quick switcher (ver QuickSwitcher). Funciona até
// com foco num campo de texto (igual o Ctrl+K de outros apps), menos dentro
// do Monaco — lá "Ctrl+K" já é o prefixo dos atalhos dele (comentar linha,
// por exemplo), e interceptar aqui antes quebraria esse combo.
useEffect(() => {
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('.monaco-editor')) return;
    if (document.querySelector('[data-blocking-overlay]')) return;
    e.preventDefault();
    setQuickSwitcherOpen(true);
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}, []);

const updateActiveTab = useCallback((updates: Partial<Tab>) => {
  if (!activeTabId) return;
  updateTabById(activeTabId, updates);
}, [activeTabId, updateTabById]);

// O que a tela ajusta sozinha na aba (as tabelas de Params com a URL): sem
// marcar como não salva nem criar passo de undo.
const syncActiveTab = useCallback((updates: Partial<Tab>) => {
  setTabs(prev => prev.map(t => (t.id === activeTabId ? { ...t, ...updates } : t)));
}, [activeTabId]);

// Os botões do aviso da aba de Try chamam funções declaradas mais abaixo
// (saveTryTabAsRequest, handleUpdateExampleFromResponse).
const saveTryTabAsRequestRef = useRef<((tabId: string) => Promise<void>) | null>(null);
const updateExampleFromResponseRef = useRef<(() => void) | null>(null);

// `tryTabs`: o que fazer com abas de "Try" de example, que não existem na
// árvore. 'ask' (Ctrl+S numa aba) oferece as duas saídas; 'saveAsRequest'
// (salvar em lote antes de fechar) cria a request — fechar descartaria a
// edição, e quem pediu "salvar" não quer perdê-la.
const saveTabsList = useCallback(async (
  tabsToSave: Tab[],
  options: { tryTabs?: 'ask' | 'saveAsRequest' } = {}
) => {
  if (tabsToSave.length === 0) return new Set<string>();

  // Abas que NÃO foram gravadas (órfã, conflito, Try sem lugar). Quem fecha
  // abas depois do save precisa disto: fechar uma delas apagava a edição.
  const unsaved = new Set<string>();

  // Aba de Try não é "órfã": ela nunca foi gravada na árvore. Antes caía no
  // aviso de aba de outro workspace ("switch to the workspace they belong
  // to"), que não fazia sentido nenhum aqui.
  // Uma árvore só, gravada uma vez no fim: a request criada pela aba de Try
  // e as abas salvas normalmente entram na mesma.
  let tree = collections;
  let treeChanged = false;
  const tryTabs = tabsToSave.filter(t => !!t.tryOfExampleId && !findNodeById(collections, t.id));
  if (tryTabs.length > 0) {
    if ((options.tryTabs ?? 'ask') === 'saveAsRequest') {
      const result = placeTryTabsAsRequests(tree, tryTabs);
      if (result.placed.size > 0) {
        tree = result.tree;
        treeChanged = true;
        removeTabDrafts([...result.placed.keys()]);
        toast.success(
          result.placed.size === 1
            ? `Saved as a new request: "${[...result.placed.values()][0].name}"`
            : `Saved ${result.placed.size} example tries as new requests`
        );
      }
      // O que não teve onde ficar (example apagado) cai no aviso de órfã.
      tabsToSave = [...tabsToSave.filter(t => !tryTabs.includes(t)), ...result.failed];
    } else {
      const tab = tryTabs[0];
      toast.info(`"${tab.name}" is a try of an example`, {
        description:
          "It isn't saved in the collection. Save it as a new request next to the original, or keep this response in the example.",
        duration: 12000,
        action: { label: 'Save as request', onClick: () => void saveTryTabAsRequestRef.current?.(tab.id) },
        ...(tab.response
          ? { cancel: { label: 'Update example', onClick: () => updateExampleFromResponseRef.current?.() } }
          : {}),
      });
      for (const t of tryTabs) unsaved.add(t.id);
      tabsToSave = tabsToSave.filter(t => !tryTabs.includes(t));
    }
  }

  // Aba do "+" ainda sem pasta. Caía no aviso de órfã ("no longer exist in
  // this workspace"), que é falso, e não havia como salvá-la. Salvar é
  // escolher a pasta: com uma, a sidebar entra no modo de escolher pasta;
  // com várias (fechar tudo), cada uma é salva da própria aba.
  const neverSavedSplit = splitNeverSaved(tabsToSave, tree);
  if (neverSavedSplit.neverSaved.length > 0) {
    const fresh = neverSavedSplit.neverSaved;
    for (const t of fresh) unsaved.add(t.id);
    tabsToSave = neverSavedSplit.rest;
    if (fresh.length === 1) {
      setFlowPickerSession(null);
      setSavePickerTabId(fresh[0].id);
      setActiveTabId(fresh[0].id);
      toast.info(`Choose a folder for "${fresh[0].name}"`, {
        description: 'Click a folder in the sidebar to save the request there.',
        duration: 8000,
      });
    } else {
      toast.info(`${fresh.length} new tabs aren't in a collection yet`, {
        description: 'They stay open. Press Save in each one to choose its folder.',
        duration: 8000,
      });
    }
  }
  if (tabsToSave.length === 0) {
    if (treeChanged) {
      setCollections(tree);
      await saveWorkspaceCollections(selectedWorkspaceRef.current, tree);
    }
    return unsaved;
  }

  // Uma aba cujo id não está na árvore deste workspace não tem onde ser
  // gravada: updateItemInTree procura o nó, não acha, e devolve a árvore
  // intacta — sem erro. Antes seguíamos assim mesmo, limpando o "não salvo"
  // e apagando o rascunho: a edição sumia das duas pontas, em silêncio.
  //
  // Não é hipótese. Acontece ao restaurar uma sessão de abas salva noutro
  // workspace (sessões não guardam de qual vieram) e ao excluir da árvore uma
  // request que está aberta.
  const { missing } = partitionExisting(tree, tabsToSave.map(t => t.id));
  const orphanIds = new Set(missing);
  for (const id of orphanIds) unsaved.add(id);
  const savable = tabsToSave.filter(t => !orphanIds.has(t.id));

  if (orphanIds.size > 0) {
    const orphans = tabsToSave.filter(t => orphanIds.has(t.id));
    const only = orphans.length === 1 ? orphans[0] : null;
    const placeable = !!only && canPlaceInFolder(only);
    toast.error(only ? `Can't save "${only.name}"` : `Can't save ${orphans.length} tabs`, {
      description: only
        ? `It no longer exists in this workspace. Your changes are still in the tab — switch to the workspace it belongs to${placeable ? ', or save it as a new request in a folder' : ''}.`
        : 'They no longer exist in this workspace. Your changes are still in the tabs — switch to the workspace they belong to, or press Save in each one to put it in a folder.',
      duration: 12000,
      ...(only && placeable
        ? {
            action: {
              label: 'Save to folder…',
              onClick: () => {
                setFlowPickerSession(null);
                setSavePickerTabId(only.id);
                setActiveTabId(only.id);
              },
            },
          }
        : {}),
    });
  }

  if (savable.length === 0) {
    if (treeChanged) {
      setCollections(tree);
      await saveWorkspaceCollections(selectedWorkspaceRef.current, tree);
    }
    return unsaved;
  }

  let updatedCollections = tree;
  // Abas cuja request mudou num sync enquanto tinham edição: juntam com o
  // que chegou (merge de três vias). Conflito no mesmo campo não salva —
  // pergunta. Gravar a aba inteira por cima apagava a mudança do colega.
  const mergedTabs = new Map<string, CollectionItem>();
  const conflicted: { tab: Tab; fields: string[] }[] = [];
  savable.forEach(t => {
    const result = saveTabOnto(updatedCollections, t, syncedUnderTabRef.current.get(t.id));
    if (!result.ok) {
      conflicted.push({ tab: t, fields: result.conflicts });
      return;
    }
    if (result.merged) mergedTabs.set(t.id, result.merged);
    updatedCollections = result.tree;
  });
  const saved = savable.filter(t => !conflicted.some(c => c.tab.id === t.id));
  for (const { tab } of conflicted) unsaved.add(tab.id);

  for (const { tab, fields } of conflicted) {
    toast.warning(`"${tab.name}" changed in the last sync, and you edited the same part`, {
      description: `Not saved — both sides changed: ${fields.join(', ')}. Reload the tab to see the new version, or save yours over it.`,
      duration: 20000,
      action: {
        label: 'Save mine anyway',
        onClick: () => {
          syncedUnderTabRef.current.delete(tab.id);
          const current = tabsRef.current.find(x => x.id === tab.id) ?? tab;
          void saveTabsListRef.current?.([current]);
        },
      },
    });
  }
  if (saved.length === 0) {
    if (treeChanged) {
      setCollections(updatedCollections);
      await saveWorkspaceCollections(selectedWorkspaceRef.current, updatedCollections);
    }
    return unsaved;
  }

  setCollections(updatedCollections);
  await saveWorkspaceCollections(selectedWorkspaceRef.current, updatedCollections);

  // Só o que realmente foi gravado perde o "não salvo" e o rascunho. A aba
  // mesclada passa a mostrar o resultado (com o que veio do colega).
  // Editada enquanto gravava: o que foi digitado não está salvo. Continua com o
  // aviso (e com a base, se era um merge), e quem ia fechar a aba a mantém.
  const savedTabs = new Map(saved.map(t => [t.id, t]));
  for (const now of tabsRef.current) {
    const was = savedTabs.get(now.id);
    if (!was || !editedSince(was, now)) continue;
    savedTabs.delete(now.id);
    mergedTabs.delete(now.id);
    unsaved.add(now.id);
  }
  for (const id of savedTabs.keys()) syncedUnderTabRef.current.delete(id);
  forgetTabHistory(mergedTabs.keys());
  setTabs(prev =>
    prev.map(t => {
      const was = savedTabs.get(t.id);
      if (!was || editedSince(was, t)) return t;
      const merged = mergedTabs.get(t.id);
      return merged ? reloadedTab(t, merged, buildTabFromItem) : { ...t, isDirty: false };
    })
  );
  removeTabDrafts([...savedTabs.keys()]);

  // Save agora é SÓ local — o push virou ação explícita (botão de push do
  // workspace ou o Push do painel de sync). Antes cada Ctrl+S disparava um
  // push silencioso, o que gerava um commit por salvamento; com o autor do
  // commit sendo o usuário do Windows isso poluiria o histórico rápido, e
  // um agente iterando sobre scripts pioraria muito. Marca o workspace como
  // pendente pra não perder de vista que existe coisa local não enviada.
  // Não marca nada aqui: o setCollections acima dispara o efeito que compara
  // a árvore e marca exatamente a(s) collection(s) tocada(s). Marcar também
  // neste ponto só repetiria o trabalho, e sem saber qual collection era.
  return unsaved;
}, [collections, selectedWorkspace, forgetTabHistory]); // ✅

useEffect(() => {
  saveTabsListRef.current = tabs => saveTabsList(tabs);
}, [saveTabsList]);

// Salvar a aba em TODAS as requests com o mesmo nome.
//
// Existe porque o mesmo fluxo costuma estar duplicado em várias collections
// (Flow Tests repetido por workspace), e corrigir uma request significava
// repetir a correção à mão em cada cópia.
//
// Sempre passa por confirmação: é a única ação do app que escreve em vários
// itens de uma vez, e o que ela sobrescreve não tem desfazer.
const handleSaveToAllWithName = useCallback(() => {
  if (!activeTab) return;
  const matches = findRequestsByName(collections, activeTab.name, activeTab.id);
  if (matches.length === 0) {
    toast.info(`No other request is named "${activeTab.name}".`);
    return;
  }
  setSaveAllTargets(matches);
}, [activeTab, collections]);

const confirmSaveToAllWithName = useCallback(async () => {
  const targets = saveAllTargets;
  setSaveAllTargets(null);
  if (!activeTab || !targets?.length) return;

  // A aba em si é salva junto: seria estranho propagar para as cópias e
  // deixar a que está aberta ainda marcada como não salva.
  const own = saveTabOnto(collections, activeTab, syncedUnderTabRef.current.get(activeTab.id));
  if (!own.ok) {
    toast.warning(`"${activeTab.name}" changed in the last sync, and you edited the same part`, {
      description: `Nothing was saved — both sides changed: ${own.conflicts.join(', ')}. Press Save to choose a version, then save to all.`,
      duration: 20000,
    });
    return;
  }
  const source = own.merged ? reloadedTab(activeTab, own.merged, buildTabFromItem) : activeTab;
  let next = own.tree;
  for (const target of targets) {
    next = updateItemInTree(next, target.id, source);
  }

  setCollections(next);
  // As cópias abertas em outras abas mostram o que acabou de ser gravado.
  refreshOpenTabs(collections, next, activeTab.id);
  await saveWorkspaceCollections(selectedWorkspaceRef.current, next);

  // Aba do "+" ou órfã: não há onde gravar ela mesma, só as cópias. Marcá-la
  // como salva fazia o fechar não perguntar, e a aba se perdia.
  if (!findNodeById(collections, activeTab.id)) {
    toast.success(`Saved to ${targets.length} request${targets.length === 1 ? '' : 's'}.`, {
      description: "This tab isn't in a collection, so it is still unsaved. Press Save to choose a folder for it.",
    });
    return;
  }

  const now = tabsRef.current.find(t => t.id === activeTab.id);
  if (!now || !editedSince(activeTab, now)) {
    syncedUnderTabRef.current.delete(activeTab.id);
    if (own.merged) forgetTabHistory([activeTab.id]);
    setTabs(prev =>
      prev.map(t => {
        if (t.id !== activeTab.id || editedSince(activeTab, t)) return t;
        return own.merged ? reloadedTab(t, own.merged, buildTabFromItem) : { ...t, isDirty: false };
      })
    );
  }
  removeTabDrafts([activeTab.id]);

  toast.success(`Saved to ${targets.length + 1} requests.`);
}, [activeTab, collections, saveAllTargets, refreshOpenTabs, forgetTabHistory]);

// Fecha o menu do Save ao clicar fora ou com Esc. No mousedown, e não no
// click: o clique que escolhe outro controle já fecharia o menu junto, e com
// `click` o alvo poderia ter saído do DOM antes de o handler rodar.
useEffect(() => {
  if (!saveMenuOpen) return;
  const onPointerDown = (e: MouseEvent) => {
    if (!saveMenuRef.current?.contains(e.target as Node)) setSaveMenuOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setSaveMenuOpen(false);
  };
  window.addEventListener('mousedown', onPointerDown);
  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('mousedown', onPointerDown);
    window.removeEventListener('keydown', onKeyDown);
  };
}, [saveMenuOpen]);

const handleSaveActiveTab = useCallback(() => {
  if (!activeTab || !activeTab.isDirty) return;
  saveTabsList([activeTab]);
}, [activeTab, saveTabsList]); // ✅

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveActiveTab();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSaveActiveTab]);

  // Atalhos configuráveis (Settings → Shortcuts) pro Print Scrim e a
  // gravação de tela. Os padrões usam F9/Shift+F9, não Ctrl+Shift+S nem
  // Ctrl+Alt+S: o Edge/WebView2 (que o Tauri usa no Windows) reserva vários
  // Ctrl(+Alt/Shift)+<letra> pros próprios atalhos dele (Web Capture,
  // devtools, etc.), e o app não desliga os atalhos de navegador do
  // WebView2 — colidiam. Tecla de função não é reservada por navegador nenhum.
  const [scrimShortcuts, setScrimShortcuts] = useState<ScrimShortcuts>(DEFAULT_SCRIM_SHORTCUTS);
  useEffect(() => {
    void loadScrimShortcuts().then(setScrimShortcuts);
    const onChange = () => { void loadScrimShortcuts().then(setScrimShortcuts); };
    window.addEventListener(SCRIM_SHORTCUTS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(SCRIM_SHORTCUTS_CHANGED_EVENT, onChange);
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (scrimMode !== 'none') return; // já tem um print/gravação aberto
      if (settingsOpen) return; // na tela de Settings (ex. capturando um atalho novo), não aciona
      if (matchesCombo(e, scrimShortcuts.screenshot)) {
        e.preventDefault();
        setScrimMode('photo');
      } else if (matchesCombo(e, scrimShortcuts.startRecording)) {
        e.preventDefault();
        setScrimMode('video');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [scrimMode, scrimShortcuts, settingsOpen]);

  // Ctrl+Tab / Ctrl+Shift+Tab (Cmd no macOS) — cicla entre as abas abertas,
  // igual navegador/VSCode. Ctrl+Shift+Tab vai pra trás.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'Tab') return;
      if (tabs.length === 0) return;
      e.preventDefault();

      // Só entre as abas que a barra mostra: as de um grupo recolhido não
      // aparecem, e ativá-las deixava a aba ativa invisível.
      const next = cycleTabId(tabs, liveTabGroups, activeTabIdRef.current, e.shiftKey ? -1 : 1);
      if (next) setActiveTabId(next);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [tabs, liveTabGroups]);

  const handleNewTab = useCallback(() => {
    const newTab: Tab = {
      id:                  crypto.randomUUID(),
      name:                'New Request',
      method:              'GET',
      urlInput:            '',
      params:              [],
      queryParams:         [],
      requestHeadersValue: [],
      requestBodyValue:    '',
      bodyType:            'none',
      auth:                { type: 'none' },
      scripts:             { preRequest: '', postResponse: '' },
      isNew:               true,
      response:            null,
      responseTime:        0,
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, []);

  // "New session": limpa a mesa — fecha todas as abas (sem abrir nenhuma no
  // lugar) e desvincula do grupo atual.
  //
  // Com `save`, antes de fechar grava as abas alteradas nas suas requests da
  // collection — exatamente o que o Ctrl+S faz, uma por uma. Nenhum grupo é
  // criado nem atualizado aqui: o grupo carregado fica como estava salvo
  // (gravar num grupo continua sendo só o botão "Update").
  const handleNewSession = useCallback(async (save: boolean, name: string, keepTabs: boolean) => {
    // Levar as abas abertas pro grupo novo não fecha nada, então não há o que
    // salvar antes nem histórico de undo pra descartar.
    if (!keepTabs) {
      // Com save, a aba que ele recusou (órfã, conflito com o sync) fica
      // aberta: fechar junto apagava a edição que a pessoa pediu para salvar.
      let keep: string[] = [];
      if (save) {
        const dirtyTabs = tabs.filter(t => t.isDirty);
        if (dirtyTabs.length > 0) {
          const unsaved = await saveTabsList(dirtyTabs, { tryTabs: 'saveAsRequest' });
          keep = splitCloseAfterSave(tabs.map(t => t.id), unsaved).keep;
        }
      }
      const kept = new Set(keep);
      setTabs(prev => prev.filter(t => kept.has(t.id)));
      setActiveTabId(keep[0] ?? null);
      // Undo/redo das abas fechadas não serve mais pra nada e só ocuparia
      // memória.
      pruneTabHistory(kept);
    }

    // O grupo já entra como o atual: as abas abertas a partir daqui pertencem
    // a ele. Vai na frente da lista pra aparecer no topo mesmo que outro grupo
    // tenha sido salvo depois — a ordenação por data desempata o resto.
    const newSession: TabSession = {
      id: crypto.randomUUID(),
      name: name.trim(),
      // Sem resposta: a sessão guarda o conjunto de trabalho, não o retrato
      // de uma execução (ver lib/tabSessions.ts).
      tabs: keepTabs ? stripTabsForSession(tabs) : [],
      bases: keepTabs ? sessionBases(tabs, syncedUnderTabRef.current, collectionsRef.current) : undefined,
      activeTabId: keepTabs ? activeTabId : null,
      groups: keepTabs ? liveTabGroups : [],
      savedAt: Date.now(),
      // De onde a sessão veio. Abas apontam para requests por id, e id só vale
      // dentro de um workspace — sem isto não há como avisar que restaurar
      // noutro lugar abre abas órfãs.
      workspace: selectedWorkspace,
    };
    setTabSessions(prev => [newSession, ...prev]);
    setCurrentSessionId(newSession.id);
  }, [tabs, activeTabId, saveTabsList, pruneTabHistory]);



// ── Execução real do fechamento, sem confirmação ──────────────────────────
  const performCloseTab = useCallback((tabIdToClose: string) => {
    setTabs(prev => {
      const newTabs = prev.filter(t => t.id !== tabIdToClose);
      if (activeTabId === tabIdToClose && newTabs.length > 0) {
        // A vizinha entre as que a barra mostra: a da lista inteira podia
        // estar num grupo recolhido, e a aba ativa ficava invisível.
        setActiveTabId(neighborAfterClose(prev, liveTabGroups, tabIdToClose));
      } else if (newTabs.length === 0) {
        setActiveTabId(null);
      }
      pruneTabHistory(new Set(newTabs.map(t => t.id)));
      return newTabs;
    });
  }, [activeTabId, pruneTabHistory, liveTabGroups]);

  const performCloseOthers = useCallback((keepId: string) => {
    setTabs(prev => prev.filter(t => t.id === keepId));
    setActiveTabId(keepId);
    pruneTabHistory(new Set([keepId]));
  }, [pruneTabHistory]);

  const performCloseToRight = useCallback((fromId: string) => {
    setTabs(prev => {
      const idx = prev.findIndex(t => t.id === fromId);
      if (idx === -1) return prev;
      const kept = prev.slice(0, idx + 1);
      setActiveTabId(current => {
        if (current && kept.some(t => t.id === current)) return current;
        return fromId;
      });
      pruneTabHistory(new Set(kept.map(t => t.id)));
      return kept;
    });
  }, [pruneTabHistory]);

  const performCloseAllTabs = useCallback(() => {
    setTabs([]);
    setActiveTabId(null);
    pruneTabHistory(new Set());
  }, [pruneTabHistory]);

  // ── Camada de confirmação: se alguma tab a fechar estiver "isDirty",
  //    abre o modal em vez de fechar direto ─────────────────────────────────
  interface PendingCloseState {
    dirtyTabs: Tab[];
     tabIds: string[];  
    onConfirm: () => void;
  }
const [pendingClose, setPendingClose] = useState<PendingCloseState | null>(null);

const requestCloseTabs = useCallback((tabIds: string[], onConfirm: () => void) => {
  const dirty = tabs.filter(t => tabIds.includes(t.id) && t.isDirty);
  if (dirty.length === 0) {
    cleanupTabRequestStates(tabIds);
    onConfirm();
    return;
  }
  setPendingClose({ dirtyTabs: dirty, tabIds, onConfirm });
}, [tabs, cleanupTabRequestStates]);

// Carregar uma sessão de abas troca TODAS as abas abertas pelas dela. Ia
// direto, e a edição não salva de uma aba aberta sumia sem pergunta (só o
// "New session" confirmava). Passa pelo mesmo Save/Discard/Cancel de fechar
// abas; com "Save", uma aba que o save recusou fica aberta e a sessão não
// carrega por cima dela.
const handleLoadSessionAsk = useCallback((sessionId: string) => {
  const target = tabSessions.find(s => s.id === sessionId);
  if (!target) return;
  requestCloseTabs(tabs.map(t => t.id), () => {
    handleLoadSession(sessionId);
    // Nenhum undo serve mais: as abas são outras cópias, mesmo com o mesmo id.
    pruneTabHistory(new Set());
  });
}, [tabSessions, tabs, requestCloseTabs, handleLoadSession, pruneTabHistory]);

  /**
   * Quais campos cada aba pendente gravaria.
   *
   * Monta o item que o save produziria (mesma função do autosave) e compara
   * com o que está na árvore — a mesma pergunta que a tela de comparação com
   * o GitHub responde, pela mesma função.
   */
  const pendingChanges = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!pendingClose) return out;

    for (const tab of pendingClose.dirtyTabs) {
      const saved = findNodeById(collections, tab.id);
      out.set(tab.id, saved ? changedFieldLabels(saved, applyTabUpdatesToItem(saved, tab)) : []);
    }
    return out;
  }, [pendingClose, collections]);

  const handleCloseTab = useCallback((tabIdToClose: string, e: React.MouseEvent) => {
    e.stopPropagation();
    requestCloseTabs([tabIdToClose], () => performCloseTab(tabIdToClose));
  }, [requestCloseTabs, performCloseTab]);

  const handleCloseOthers = useCallback((keepId: string) => {
    const idsToClose = tabs.filter(t => t.id !== keepId).map(t => t.id);
    requestCloseTabs(idsToClose, () => performCloseOthers(keepId));
  }, [tabs, requestCloseTabs, performCloseOthers]);

  const handleCloseToRight = useCallback((fromId: string) => {
    const idx = tabs.findIndex(t => t.id === fromId);
    const idsToClose = idx === -1 ? [] : tabs.slice(idx + 1).map(t => t.id);
    requestCloseTabs(idsToClose, () => performCloseToRight(fromId));
  }, [tabs, requestCloseTabs, performCloseToRight]);

  const handleCloseAllTabs = useCallback(() => {
    const idsToClose = tabs.map(t => t.id);
    requestCloseTabs(idsToClose, () => performCloseAllTabs());
  }, [tabs, requestCloseTabs, performCloseAllTabs]);

  // ── Ações do modal ──────────────────────────────────────────────────────
const handlePendingCloseSaveAndClose = useCallback(async () => {
  if (!pendingClose) return;
  const { dirtyTabs, tabIds, onConfirm } = pendingClose;
  setPendingClose(null);
  // Espera o save e fecha só o que ele gravou: a aba recusada (órfã,
  // conflito com o sync) fica aberta e ativa, ao lado do aviso. Antes
  // fechava tudo e a edição sumia, logo depois de a pessoa escolher salvar.
  const unsaved = await saveTabsList(dirtyTabs, { tryTabs: 'saveAsRequest' });
  const { close, keep } = splitCloseAfterSave(tabIds, unsaved);
  cleanupTabRequestStates(close);
  if (keep.length === 0) {
    onConfirm();
    return;
  }
  const closing = new Set(close);
  setTabs(prev => {
    const next = prev.filter(t => !closing.has(t.id));
    pruneTabHistory(new Set(next.map(t => t.id)));
    return next;
  });
  setActiveTabId(keep[0]);
}, [pendingClose, saveTabsList, cleanupTabRequestStates, pruneTabHistory]);

const handlePendingCloseDiscard = useCallback(() => {
  if (!pendingClose) return;
  cleanupTabRequestStates(pendingClose.tabIds);
  pendingClose.onConfirm();
  setPendingClose(null);
}, [pendingClose, cleanupTabRequestStates]);

  const handlePendingCloseCancel = useCallback(() => {
    setPendingClose(null);
  }, []);



const handleRenameFromTree = (id: string, newName: string) => {
  renameInHistory(undoStackRef.current, id, newName);
  renameInHistory(redoStackRef.current, id, newName);
  setTabs(prev =>
    prev.map(tab =>
      tab.id === id ? { ...tab, name: newName } : tab
    )
  )
}

  const handleRequestSelect = useCallback((item: CollectionItem) => {
    if (item.type !== 'request' && item.type !== 'example') return;
    const existing = tabs.find(t => t.id === item.id);
    if (existing) {
      // Num grupo recolhido, a aba ficaria ativa sem aparecer na barra.
      setTabGroups(groups => expandGroupOfTab(tabs, groups, item.id));
      setActiveTabId(item.id);
      return;
    }

    setTabs(prev => [...prev, buildTabFromItemOrDraft(item)]);
    setActiveTabId(item.id);
  }, [tabs]);

  // Clique num achado do scanner de segredos (Settings → Security): fecha a
  // tela de Settings, abre a aba (se for request/example) e manda o
  // CollectionTree expandir/rolar/focar até o item — ver focusRequest.
  const handleJumpToItem = useCallback((requestId: string) => {
    setSettingsOpen(false);
    const item = findNodeById(collectionsRef.current, requestId);
    if (item && (item.type === 'request' || item.type === 'example')) {
      handleRequestSelect(item);
    }
    setFocusRequest({ id: requestId, nonce: Date.now() });
  }, [handleRequestSelect]);

  // Aba aberta primeiro: rascunho e aba de Try não existem na árvore.
  const handleOpenFromNetlog = useCallback((itemId: string) => {
    if (tabs.some(t => t.id === itemId)) {
      setSettingsOpen(false);
      setTabGroups(groups => expandGroupOfTab(tabs, groups, itemId));
      setActiveTabId(itemId);
      return;
    }
    if (findNodeById(collectionsRef.current, itemId)) handleJumpToItem(itemId);
    else toast.info('This request is no longer available in this workspace.');
  }, [tabs, handleJumpToItem]);

  /**
   * Abre uma pasta inteira em abas.
   *
   * Um `setTabs` só, e não `handleRequestSelect` em laço: aquele lê `tabs`
   * do closure, então quinze chamadas seguidas veriam todas a MESMA lista e
   * abririam quinze abas duplicadas das que já estavam abertas.
   */
  const handleOpenAllRequests = useCallback((items: CollectionItem[]) => {
    const requests = items.filter(i => i.type === 'request');
    if (requests.length === 0) return;

    const alreadyOpen = requests.filter(r => tabs.some(t => t.id === r.id)).length;

    setTabs(prev => {
      const known = new Set(prev.map(t => t.id));
      const added = requests
        .filter(r => !known.has(r.id))
        .map(r => buildTabFromItemOrDraft(r));
      return added.length > 0 ? [...prev, ...added] : prev;
    });

    // Foco na PRIMEIRA: quem abre uma pasta vai percorrer o fluxo do começo,
    // e cair na última deixa a pessoa no fim dele. Se ela já estava aberta
    // num grupo recolhido, o grupo abre: senão ficaria ativa e invisível.
    setTabGroups(groups => expandGroupOfTab(tabs, groups, requests[0].id));
    setActiveTabId(requests[0].id);

    const opened = requests.length - alreadyOpen;
    toast.success(
      opened === 0
        ? `All ${requests.length} requests were already open`
        : `${opened} request${opened === 1 ? '' : 's'} opened` +
            (alreadyOpen > 0 ? ` · ${alreadyOpen} already open` : '')
    );
  }, [tabs]);

  const handleUrlChange = useCallback((newUrl: string) => {
  if (!activeTab) return;
  // Mantém `queryParams` em dia mesmo editando a URL com outra sub-aba
  // aberta. É um merge: refazer a tabela só com o texto da URL apagava as
  // linhas desmarcadas, que nunca aparecem nele.
  const queryParams = activeTab.queryParams || [];
  updateActiveTab({ urlInput: newUrl, queryParams: mergeParamsFromUrl(newUrl, queryParams) ?? queryParams });
}, [activeTab, updateActiveTab]);

  const handlePathParamsChange = useCallback((params: QueryParam[]) => {
    updateActiveTab({ params });
  }, [updateActiveTab]);

  const updateRequestAuth = useCallback((next: AuthorizationDetails | ((prev: AuthorizationDetails) => AuthorizationDetails)) => {
  if (!activeTabId) return;
  if (typeof next !== 'function') {
    updateTabById(activeTabId, { auth: next });
    return;
  }
  // A auth de agora da aba em que se clicou: a função pode ser chamada minutos
  // depois (token OAuth), já com outra aba na frente.
  const current = tabsRef.current.find(t => t.id === activeTabId)?.auth;
  if (!current) return;
  const auth = next(current);
  if (auth !== current) updateTabById(activeTabId, { auth });
}, [activeTabId, updateTabById]);

  // Como updateRequestAuth: o "Load from server" responde depois, e parte do grpc
  // de agora da aba em que se clicou.
  const updateActiveGrpc = useCallback((next: GrpcRequestData | ((prev: GrpcRequestData) => GrpcRequestData)) => {
    if (!activeTabId) return;
    const tab = tabsRef.current.find(t => t.id === activeTabId);
    if (!tab) return;
    updateTabById(activeTabId, { grpc: typeof next === 'function' ? next(tab.grpc ?? emptyGrpcRequest()) : next });
  }, [activeTabId, updateTabById]);

  const updateRequestScript = useCallback((type: 'preRequest' | 'postResponse', value: string) => {
  if (!activeTab) return;
  const updated = {
    preRequest: activeTab.scripts?.preRequest ?? '',
    postResponse: activeTab.scripts?.postResponse ?? '',
    ...activeTab.scripts,
    [type]: value,
  };
  updateActiveTab({ scripts: updated });
}, [activeTab, updateActiveTab]);

  // O indicador é por workspace, então recalcula ao trocar de workspace.
  //
  // E zera as impressões da árvore junto: elas são do workspace anterior, e
  // comparar contra elas faria a primeira edição no workspace novo acusar
  // TODAS as collections como alteradas — nada em comum entre as duas
  // árvores. As impressões do workspace novo são tiradas pelos efeitos de
  // collections/environments logo abaixo. ANTES deles: depois, a supressão
  // ficava ligada e engolia a primeira edição (ela não marcava "para enviar").
  useEffect(() => {
    setPendingPush(readPendingPush(selectedWorkspace));
    rootPrintsRef.current = new Map();
    envPrintsRef.current = new Map();
    suppressPendingMarkRef.current = true;
    suppressEnvPendingMarkRef.current = true;
  }, [selectedWorkspace]);

useEffect(() => {
  if (!tabsHydrated.current || isSwitchingWorkspaceRef.current) return;
  if (skipNextEnvironmentsSaveRef.current === environments) {
    skipNextEnvironmentsSaveRef.current = null;
  } else {
    saveWorkspaceEnvironments(selectedWorkspace, environments)
      .catch(err => console.error('Erro ao salvar environments:', err));
  }

  // Environment editado também fica esperando push, e antes nada marcava
  // isso: só a árvore acendia o indicador. Quem só mexia numa variável via
  // painel não recebia aviso nenhum de que havia coisa local não enviada.
  // `isDirty` fica de fora: é controle de sync, não conteúdo. Incluí-lo faria
  // o markEnvironmentSynced do pós-push (que o zera) contar como alteração e
  // remarcar o environment como pendente logo depois de enviá-lo.
  //
  // Valor com cara de JWT também fica de fora: é o access token que um fluxo
  // OAuth2 renova sozinho (get_oauth2_token do MCP, passo de token do Runner,
  // "Get new access token"). Ele expira em uma hora e é de cada pessoa; contá-lo
  // como alteração acendia "pendente de push" a cada login e mandava o token
  // pro GitHub no push seguinte. Criar ou apagar a variável continua contando.
  // Só JWT em variável com nome de token (isSessionToken): uma chave de
  // serviço JWT fixa editada de propósito continua marcando pendência — e o
  // push tira o token de sessão do que sobe (withoutSessionTokens).
  const nextPrints = new Map(
    environments
      .filter(e => e?.id)
      .map(e => {
        // A cor é escolha desta máquina: a de lá nunca é recebida.
        const { isDirty: _ignored, color: _local, ...content } = e;
        const values = (content.values ?? []).map(v =>
          isSessionToken(v.key, v.value) ? { ...v, value: '[jwt]' } : v
        );
        return [e.id, JSON.stringify({ ...content, values })] as const;
      })
  );
  const previous = envPrintsRef.current;
  envPrintsRef.current = nextPrints;

  if (suppressEnvPendingMarkRef.current) {
    suppressEnvPendingMarkRef.current = false;
    return;
  }

  const changed = [...nextPrints.keys()].filter(id => previous.get(id) !== nextPrints.get(id));
  const removed = [...previous.keys()].filter(id => !nextPrints.has(id));
  if (changed.length === 0 && removed.length === 0) return;

  lastLocalEditRef.current = Date.now();
  if (changed.length > 0) markEnvironmentsPendingPush(selectedWorkspace, changed);
  if (removed.length > 0) markFullPushRequired(selectedWorkspace);
  setPendingPush(readPendingPush(selectedWorkspace));
}, [environments, selectedWorkspace]);

// Depois de um merge/pull: recarrega as abas abertas cujo item mudou. As
// que têm edição não salva ficam como estão, com um aviso que oferece
// recarregar (descartando a edição).
const refreshOpenTabsAfterSync = (before: CollectionItem[], after: CollectionItem[]) => {
  const { reloaded, dirty } = tabsAfterSync(tabsRef.current, before, after, buildTabFromItem);
  if (reloaded.length > 0) {
    const byId = new Map(reloaded.map(t => [t.id, t]));
    // Por id e só se continuar sem edição: entre o cálculo e o render a
    // pessoa pode ter digitado na aba.
    setTabs(prev => prev.map(t => (!t.isDirty && byId.has(t.id) ? byId.get(t.id)! : t)));
    forgetTabHistory(byId.keys());
    toast.info(syncText.tabsReloaded(reloaded.length, reloaded[0].name));
  }
  // Recarregada = a aba já mostra a versão nova: não há mais base a guardar.
  for (const tab of reloaded) syncedUnderTabRef.current.delete(tab.id);
  if (dirty.length > 0) {
    const ids = new Set(dirty.map(t => t.id));
    // A base da edição de cada aba: a request de ANTES deste sync — ou de um
    // anterior, se ela já tinha mudado embaixo da aba (a aba é dessa).
    for (const tab of dirty) {
      if (syncedUnderTabRef.current.has(tab.id)) continue;
      const was = findNodeById(before, tab.id);
      if (was) syncedUnderTabRef.current.set(tab.id, was);
    }
    const reloadDirtyTabs = () => {
      for (const id of ids) syncedUnderTabRef.current.delete(id);
      forgetTabHistory(ids);
      setTabs(prev =>
        prev.map(t => {
          if (!ids.has(t.id)) return t;
          const item = findNodeById(collectionsRef.current, t.id);
          return item ? reloadedTab(t, item, buildTabFromItem) : t;
        })
      );
    };
    // Cartão próprio (o quê, por quê, o que vem depois e as duas saídas):
    // o toast de texto corrido espremia tudo numa coluna estreita.
    toast.custom(
      id => (
        <TabMergeNotice
          text={syncText.tabsDirty(dirty.length, dirty[0].name)}
          onKeep={() => toast.dismiss(id)}
          onReload={() => {
            reloadDirtyTabs();
            toast.dismiss(id);
          }}
        />
      ),
      { duration: 20000 }
    );
  }
};

useEffect(() => {
  if (!tabsHydrated.current || isSwitchingWorkspaceRef.current) return;
  saveWorkspaceCollections(selectedWorkspace, collections)
    .catch(err => console.error('Erro ao salvar collections:', err));

  // Edições na árvore (criar/renomear/excluir/colar/reordenar) e o Save de
  // uma aba passam todos por aqui, porque todos acabam em setCollections.
  // Detectar num ponto só evita ter que passar o id da collection em cada
  // mutação — e evita que uma delas, esquecida, vire alteração que nunca é
  // enviada.
  const nextPrints = fingerprintRoots(collections);
  const previousTree = treeSeenRef.current;
  treeSeenRef.current = { workspace: selectedWorkspace, tree: collections };

  // Pull acabou de substituir a árvore pelo remoto: não há nada pendente, só
  // a referência a atualizar pra que a PRÓXIMA edição seja medida contra o
  // que veio de lá.
  if (suppressPendingMarkRef.current) {
    suppressPendingMarkRef.current = false;
    rootPrintsRef.current = nextPrints;
    // Abas abertas de itens que a sincronização mudou passam a mostrar a
    // versão nova (lib/sync/openTabsRefresh). Só no MESMO workspace: na
    // troca de workspace as abas já são as dele.
    if (previousTree && previousTree.workspace === selectedWorkspace && previousTree.tree !== collections) {
      refreshOpenTabsAfterSync(previousTree.tree, collections);
    }
    return;
  }

  const { changed, removed } = diffRoots(rootPrintsRef.current, nextPrints);
  rootPrintsRef.current = nextPrints;
  if (changed.length === 0 && removed.length === 0) return;

  lastLocalEditRef.current = Date.now();
  if (changed.length > 0) markCollectionsPendingPush(selectedWorkspace, changed);
  // Collection apagada não tem mais id pra marcar; só um push completo
  // reconcilia o arquivo que ficou no remoto.
  if (removed.length > 0) markFullPushRequired(selectedWorkspace);
  setPendingPush(readPendingPush(selectedWorkspace));

  // Editar e desfazer à mão deixava o ponto aceso pra sempre. Se a
  // collection voltou a ser exatamente o que foi sincronizado por último
  // (lib/syncBase.matchesSyncBase), a pendência sai. A base é lida do disco
  // (assíncrono): só limpa se a collection conferida ainda é a atual — uma
  // edição no meio do caminho já teria marcado de novo e não pode ser
  // apagada por esta resposta atrasada.
  if (changed.length > 0) {
    const workspace = selectedWorkspace;
    const checked = new Map(
      changed.map(id => [id, collections.find(c => c.id === id)] as const)
    );
    void loadSyncBase(workspace).then(base => {
      if (!base || selectedWorkspaceRef.current !== workspace) return;
      const back = [...checked]
        .filter(([id, root]) =>
          root &&
          collectionsRef.current.find(c => c.id === id) === root &&
          matchesSyncBase(base, root)
        )
        .map(([id]) => id);
      if (back.length === 0) return;
      clearCollectionsPendingPush(workspace, back);
      setPendingPush(readPendingPush(workspace));
    });
  }
}, [collections, selectedWorkspace]);

// useEffect(() => {
//   if (!tabsHydrated.current) return;
//   localStorage.setItem(COLLECTIONS_STORAGE_KEY, JSON.stringify(collections));
// }, [collections]);

// Leva pro environment o que o script devolveu.
//
// A regra de gravação mora em lib/envWrite.ts (applyEnvPatch) e chega aqui
// pelo patchEnvironmentVariables: a entrada habilitada da key é a alterada
// (pm.environment.set) ou removida (pm.environment.unset), duplicata
// desabilitada nunca é tocada, e id/description/type são herdados.
//
// NÃO grava em disco, de propósito. Antes gravava — e lia o array de uma
// variável atribuída DENTRO do updater do setState. O updater do React não
// roda na hora quando a chamada vem depois de um `await` (fora do handler
// de evento), então o que ia pro arquivo era o environment de ANTES do
// script, numa corrida com o efeito de auto-save. Era assim que o valor
// gravado por um fluxo sumia ao rodar o seguinte. Quem persiste é o efeito
// que observa `environments`, e só ele.
const syncEnvToGlobal = useCallback((
  previousEnvMap: Record<string, string>,
  currentEnvMap: Record<string, string>,
  /** Nome da request cujo script fez a gravação — vai no aviso de perda. */
  requestName?: string
) => {
  const envId = activeEnv?.id;
  if (!envId) return;

  // Apagar variável sem deixar rastro é o que faz um valor "sumir sozinho"
  // vinte passos adiante. Um script de limpeza no passo 01 é legítimo; o
  // problema é só ele ser invisível. O Console do app registra quem apagou,
  // o que havia, e em qual request — sem precisar abrir o DevTools.
  patchEnvironmentVariables(envId, previousEnvMap, currentEnvMap, loss => {
    const acao = loss.kind === 'removed' ? 'deleted' : loss.kind === 'blanked' ? 'emptied' : 'overwrote';
    pushLog(
      'warn',
      `Script ${acao} {{${loss.key}}}`,
      {
        requestName,
        source: 'script',
        detail:
          `Value lost: ${lostValueText(loss.key, loss.previous)}\n` +
          `Environment: ${activeEnv?.name ?? '?'}\n` +
          (loss.kind === 'removed'
            ? 'The script called pm.environment.unset() — or returned an env map without this key.'
            : loss.kind === 'blanked'
              ? 'The script wrote an empty value over it.'
              : 'The script set this variable while every entry with this key was disabled — the disabled value was replaced for good.'),
      }
    );
  });
}, [activeEnv?.id, activeEnv?.name, patchEnvironmentVariables, pushLog]);

  // Padrões + headers da request + auth, com override sem diferenciar
  // maiúsculas/minúsculas — regra única em lib/defaultHeaders.ts.
  const buildFinalHeaders = useCallback((tab: Tab, envMap: Record<string, string>): Record<string, string> => {
    return buildRequestHeaders({
      // Array.isArray (não só `|| []`) porque uma tab com o formato antigo
      // (Record<string,string>, ex. `{}`) é um valor truthy e passaria direto
      // pelo fallback. Só headers HABILITADOS entram na request de verdade.
      userHeaders: Array.isArray(tab.requestHeadersValue) ? tab.requestHeadersValue : [],
      disabledDefaults: tab.disabledDefaultHeaders,
      hasBody: requestHasBody(tab.bodyType, tab.requestBodyValue),
      auth: tab.auth,
      resolve: value => replaceWithEnv(value, envMap),
    });
  }, []);


const handleSendRequest = useCallback(async (mode: SendMode = 'send') => {
  if (!activeTab) return;
  if (activeTab.protocol === 'grpc') return;
  const tab = activeTab;
  const tabId = tab.id;

  // Os dois erros de script também voltam a null aqui — é a bolinha
  // vermelha "zerando" antes de rodar de novo. Sem isto, um erro de três
  // sends atrás continuaria aceso mesmo que desta vez o script rode limpo.
  patchTabRequestState(tabId, {
    isRequesting: true,
    startTime: Date.now(),
    error: null,
    debugResult: null,
    preRequestScriptError: null,
    postResponseScriptError: null,
  });

  // A resposta anterior sai de cena agora, não quando a nova chegar.
  //
  // Sem isto, uma falha de envio deixava o erro novo ao lado do status
  // antigo: a tela mostrava "Could not send request" e, logo acima, um
  // "201 Created · 430 ms" de minutos atrás. Num passo de token é leitura
  // perigosa — o 201 sugere que o token veio, quando a chamada nem saiu.
  updateTabById(tabId, { response: null, responseTime: 0, testResults: [] });



  const controller = new AbortController();
  abortControllersRef.current[tabId] = controller;

  try {
    let envMap: Record<string, string> = buildEnvMap(activeEnv?.values);

    // Base calculada a partir da própria tab (igual antes) — serve como
    // ponto de partida real pro pre-request script poder ler e alterar
    // (pm.request.headers/url/body/method), não só um stub decorativo.
    const resolvedUrl = buildRequestUrl(tab.urlInput || '', tab.params || [], tab.queryParams || []);
    let finalMethod = tab.method;
    let finalUrl = replaceWithEnv(resolvedUrl, envMap);
    let finalHeaders = buildFinalHeaders(tab, envMap);
    let finalBody = '';
    // Variables inválidas: com Pre-request, a decisão fica pra depois dele —
    // {"n": {{pageSize}}} só vira JSON quando o script grava pageSize.
    let graphqlPending = false;
    const graphqlFailed = (e: any) => {
      const msg = e?.message || 'GraphQL Variables contains invalid JSON.';
      patchTabRequestState(tabId, { error: msg });
      pushLog('error', msg, { requestName: tab.name, source: 'system' });
    };
    if (tab.bodyType === 'graphql') {
      try {
        finalBody = buildGraphQLRequestBody(tab.requestBodyValue || '', envMap);
      } catch (e: any) {
        if (!tab.scripts?.preRequest?.trim()) {
          graphqlFailed(e);
          return;
        }
        graphqlPending = true;
      }
    } else if (tab.bodyType !== 'none') {
      // Tira comentários "//"/"/* */" e vírgula sobrando que o editor
      // tolera mas que quebram tanto o servidor de destino quanto
      // JSON.parse(pm.request.body.raw) nos scripts (ver sanitizeJsonBody.ts).
      finalBody = sanitizeJsonBodyForSend(replaceWithEnv(tab.requestBodyValue || '', envMap));
    }

    // A mesma montagem acima, refeita depois do pre-request com as variáveis
    // que ele criar/alterar (ver resolveAfterPreRequest).
    const rebuildParts = (env: Record<string, string>) => ({
      url: replaceWithEnv(resolvedUrl, env),
      headers: buildFinalHeaders(tab, env),
      body: tab.bodyType === 'graphql'
        ? tryBuildGraphQLRequestBody(tab.requestBodyValue || '', env)
        : tab.bodyType !== 'none'
          ? sanitizeJsonBodyForSend(replaceWithEnv(tab.requestBodyValue || '', env))
          : '',
    });

    // Cancel apertado enquanto um script rodava (o sandbox não para no meio).
    // Dali em diante este envio não mexe mais na aba: ela pode já ter outro
    // Send em andamento, e o resultado deste apareceria por cima.
    const cancelledDuringScript = () => {
      if (!controller.signal.aborted) return false;
      pushLog('info', `${finalMethod} ${finalUrl} — cancelled`, { requestName: tab.name, source: 'system' });
      return true;
    };

    // pm.test do Pre-request também aparece na aba Tests (antes sumia).
    let preTests: TestResult[] = [];
    if (tab.scripts?.preRequest?.trim()) {
      try {
        const passedToScript = { url: finalUrl, headers: finalHeaders, body: finalBody };
        const envBefore = envMap;
        const preResult = await invoke<ScriptContext>('execute_script_backend', {
          script: tab.scripts.preRequest,
          context: {
            env: envMap,
            response: null,
            request: { method: finalMethod, ...passedToScript },
          },
        });
        // Antes de gravar as variáveis: um envio cancelado não muda o environment.
        if (cancelledDuringScript()) return;
        if (preResult?.env) { envMap = preResult.env; await syncEnvToGlobal(envBefore, envMap, tab.name); }
        if (preResult?.tests?.length) preTests = preResult.tests.map(t => ({ ...t, phase: 'pre-request' as const }));
        finalMethod = preResult?.request?.method || finalMethod;
        // Variáveis do pre-request valem nesta mesma request (como no Postman).
        ({ url: finalUrl, headers: finalHeaders, body: finalBody } = resolveAfterPreRequest({
          before: passedToScript,
          after: preResult?.request,
          rebuild: rebuildParts,
          env: envMap,
          envBefore,
          resolve: replaceWithEnv,
        }));
        // Script que lançou ABORTA o envio, como no Postman.
        //
        // Antes o erro só era registrado e a request saía assim mesmo — o
        // `throw` virava um aviso no console enquanto a chamada seguia com
        // exatamente os dados que o script tentou impedir. Uma guarda que
        // não guarda é pior que nenhuma: dá a impressão de proteção.
        if (preResult?.scriptError) {
          const message = `Pre-request script error: ${preResult.scriptError}`;
          pushLog('error', `Pre-request script error: ${firstLine(preResult.scriptError)}`, {
            requestName: tab.name,
            source: 'script',
            detail: preResult.scriptError,
          });
          // Acende a bolinha vermelha da aba "Pre-request" com um resumo
          // pronto pra tela — não o texto cru do sandbox (que começa com
          // "❌" e às vezes carrega o stack trace inteiro na frente).
          patchTabRequestState(tabId, {
            error: message,
            preRequestScriptError: parseScriptError(preResult.scriptError),
          });
          // Os testes que rodaram antes do erro continuam visíveis.
          if (preTests.length) updateTabById(tabId, { testResults: preTests });
          return;
        }
      } catch (e) {
        if (cancelledDuringScript()) return;
        // O próprio sandbox falhou (não compilou, travou). Também não envia:
        // o script não chegou a rodar, então nada garante que a request
        // esteja no estado que ele deixaria.
        const message = `Pre-request script error: ${e}`;
        pushLog('error', message, { requestName: tab.name, source: 'script' });
        patchTabRequestState(tabId, {
          error: message,
          // Aqui não é o formato "❌ ..." do sandbox — é o catch do próprio
          // invoke (IPC, parse, timeout). firstLine corta em 140 chars só
          // pro resumo; o detail guarda o erro inteiro.
          preRequestScriptError: { summary: firstLine(String(e)), detail: String(e) },
        });
        return;
      }
    }

    if (graphqlPending) {
      try {
        // O script pode ter trocado o body (pm.request.body): aí vale o dele.
        finalBody = finalBody || buildGraphQLRequestBody(tab.requestBodyValue || '', envMap);
      } catch (e: any) {
        graphqlFailed(e);
        return;
      }
    }

    // Cancel apertado enquanto o pre-request rodava: nem chega a enviar.
    if (controller.signal.aborted) {
      pushLog('info', `${finalMethod} ${finalUrl} — cancelled before sending`, { requestName: tab.name, source: 'system' });
      return;
    }

    const validationError = validateResolvedUrl(finalUrl);
    if (validationError) {
      patchTabRequestState(tabId, { error: validationError });
      pushLog('error', validationError, { requestName: tab.name, source: 'system' });
      return;
    }

    const reqStart = performance.now();
    let result: DataResponse;
    const requestId = crypto.randomUUID();
    httpRequestIdsRef.current[tabId] = requestId;
    try {
      result = await invoke<DataResponse>('make_http_request', {
        method: finalMethod, url: finalUrl, body: finalBody || null, headersInput: finalHeaders, requestId,
      });
    } catch (err: any) {
      if (controller.signal.aborted) {
        // Cancelar deixa o painel vazio: a resposta anterior já saiu no
        // início do envio, e ressuscitá-la aqui mostraria como atual algo
        // de outra chamada. O cancelamento fica registrado no console.
        pushLog('info', `${finalMethod} ${finalUrl} — cancelled`, { requestName: tab.name, source: 'system' });
        toast.info('Request cancelled');
        return;
      }
      const msg = typeof err === 'string' ? err : err?.message || 'Failed to fetch';
      recordNetlog({
        itemId: tabId, name: tab.name, method: finalMethod, url: finalUrl,
        status: 'ERR', failed: true, timeMs: Math.round(performance.now() - reqStart),
      });
      patchTabRequestState(tabId, { error: msg });
      // A request não saiu, mas o Pre-request rodou: os testes dele ficam
      // visíveis (como no Runner).
      if (preTests.length) updateTabById(tabId, { testResults: preTests });
      pushLog('error', `${finalMethod} ${finalUrl} — ${firstLine(msg)}`, {
        requestName: tab.name,
        source: 'response',
        detail: msg,
      });
      return;
    }
    // Resposta que chegou depois do Cancel (corrida entre os dois): descarta
    // inteira — não mostra, não roda post-response, não entra no histórico.
    if (controller.signal.aborted) {
      pushLog('info', `${finalMethod} ${finalUrl} — cancelled`, { requestName: tab.name, source: 'system' });
      return;
    }
    const reqEnd = performance.now();
    recordNetlog({
      itemId: tabId, name: tab.name, method: finalMethod, url: finalUrl,
      status: String(result.status), failed: result.status >= 400, timeMs: Math.round(reqEnd - reqStart),
    });

    // Requests que chegam ao servidor mas voltam com status de erro (4xx/5xx)
    // não geravam NENHUM log antes — só atualizavam o painel de response, o
    // que fazia falhas passarem despercebidas se o usuário não olhasse ali.
    if (result.status >= 400) {
      const bodySnippet = typeof result.body === 'string' ? result.body.slice(0, 500) : '';
      pushLog('error', `${finalMethod} ${finalUrl} — HTTP ${result.status}`, {
        requestName: tab.name,
        source: 'response',
        status: result.status,
        detail: bodySnippet || undefined,
      });
    }
    const responseBody = (() => {
      const b = (result as any)?.body ?? (result as any)?.Body;
      return typeof b === 'string' ? b : JSON.stringify(b || {}, null, 2);
    })();
    // Na ordem em que rodaram: Pre-request, depois Post-response.
    let testResults: TestResult[] = [...preTests];
    if (tab.scripts?.postResponse?.trim()) {
      try {
        const postResult = await invoke<ScriptContext>('execute_script_backend', {
          script: tab.scripts.postResponse,
          context: {
            env: envMap,
            // Sem o corpo: ele já vai em responseBody.
            response: { status: result.status, headers: result.headers },
            responseBody,
            request: { method: finalMethod, url: finalUrl, headers: finalHeaders, body: finalBody },
            responseTime: Math.round(reqEnd - reqStart),
          },
        });
        if (cancelledDuringScript()) return;
        if (postResult?.env) await syncEnvToGlobal(envMap, postResult.env, tab.name);
        if (postResult?.tests) testResults = [...preTests, ...postResult.tests.map(t => ({ ...t, phase: 'post-response' as const }))];
        if (postResult?.scriptError) {
          pushLog('error', `Post-response script error: ${firstLine(postResult.scriptError)}`, {
            requestName: tab.name,
            source: 'script',
            detail: postResult.scriptError,
          });
          // Diferente do pre-request, não há `return`: a resposta já chegou
          // e continua sendo mostrada — um post-response que quebra MEDE,
          // não bloqueia (ver SCRIPTING.md). A bolinha vermelha ainda assim
          // precisa acender, pra dizer qual das duas fases foi.
          patchTabRequestState(tabId, {
            postResponseScriptError: parseScriptError(postResult.scriptError),
          });
        }
      } catch (e) {
        if (cancelledDuringScript()) return;
        pushLog('error', `Post-response script error: ${e}`, { requestName: tab.name, source: 'script' });
        patchTabRequestState(tabId, {
          postResponseScriptError: { summary: firstLine(String(e)), detail: String(e) },
        });
      }
    }
    const finalResponse = new ApiResponse(result);
    const roundedResponseTime = Math.round(reqEnd - reqStart);
    updateTabById(tabId, { response: finalResponse, responseTime: roundedResponseTime, testResults });
    // Snapshot do request tal como estava no editor (não o resolvido/com env
    // já substituído) — assim, ao restaurar do histórico, os {{placeholders}}
    // continuam editáveis, igual o Postman faz no dele.
    pushResponseHistory(tabId, finalResponse, roundedResponseTime, {
      method: tab.method,
      urlInput: tab.urlInput,
      requestBodyValue: tab.requestBodyValue,
      bodyType: tab.bodyType,
      requestHeadersValue: tab.requestHeadersValue,
      auth: tab.auth,
      queryParams: tab.queryParams,
      params: tab.params,
      disabledDefaultHeaders: tab.disabledDefaultHeaders ?? [],
    });
    // pushResponseHistory não avisa a tela — sem isto, o ícone de
    // histórico só aparecia depois de trocar de aba e voltar (o useEffect
    // que recarrega responseHistory só dispara em mudança de activeTabId).
    if (tabId === activeTabIdRef.current) {
      setResponseHistory(getResponseHistory(tabId));
    }
    if (mode === 'send-and-download') {
      try { await saveResponseToFile(finalResponse, tab.urlInput); }
      catch (e) { reportSaveError(e); }
    }
  } catch (error: any) {
    patchTabRequestState(tabId, { error: error?.message || 'Failed to fetch' });
  } finally {
    // Só limpa se ainda for o controller DESTE envio (um Send novo logo após
    // o Cancel já registrou o seu).
    if (abortControllersRef.current[tabId] === controller) {
      delete abortControllersRef.current[tabId];
      delete httpRequestIdsRef.current[tabId];
      patchTabRequestState(tabId, { isRequesting: false });
    }
  }
}, [activeTab, activeEnv, buildFinalHeaders, syncEnvToGlobal, updateTabById, patchTabRequestState]);

  // ── gRPC (fase 1: unário) ───────────────────────────────────────────────
  // A chamada roda no Rust (grpc_invoke). Não dá pra abortar a chamada lá;
  // "Cancel" só descarta o resultado — o id da chamada em andamento por aba
  // diz se a resposta que chegou ainda interessa.
  const grpcCallRef = useRef<Record<string, string>>({});
  const resolveWithActiveEnvRef = useRef<(text: string) => string>(text => text);
  const cancelGrpcStreamRef = useRef<(streamId: string) => void>(() => {});

  const handleGrpcInvoke = useCallback(async () => {
    const tab = activeTab;
    if (!tab || tab.protocol !== 'grpc' || !tab.grpc) return;
    const grpc = tab.grpc;

    const envMap = buildEnvMap(activeEnv?.values);
    const resolve = (text: string) => replaceWithEnv(text, envMap);

    const callId = crypto.randomUUID();
    const callStart = performance.now();
    grpcCallRef.current[tab.id] = callId;
    patchTabRequestState(tab.id, { isRequesting: true, startTime: Date.now(), error: null });

    try {
      const result = await invoke<GrpcCallResult>('grpc_invoke', {
        target: resolve(grpc.target),
        useTls: grpc.useTls,
        insecureTls: !!grpc.insecureTls,
        descriptorSet: grpc.descriptorSet ?? '',
        method: grpc.method,
        message: resolve(grpc.message),
        metadata: grpc.metadata
          .filter(m => m.enabled && m.key.trim())
          .map(m => ({ key: m.key, value: resolve(m.value) })),
        timeoutMs: grpc.timeoutMs ?? null,
      });
      if (grpcCallRef.current[tab.id] !== callId) return;
      recordNetlog({
        itemId: tab.id, name: tab.name, method: 'gRPC', url: grpc.method,
        status: result.statusName, failed: result.statusCode !== 0, timeMs: result.timeMs,
      });
      updateTabById(tab.id, { grpcResult: result, grpcStream: null });
      pushLog(
        result.statusCode === 0 ? 'info' : 'error',
        `gRPC ${grpc.method} → ${result.statusCode} ${result.statusName} (${result.timeMs} ms)`,
        {
          requestName: tab.name,
          source: 'response',
          ...(result.statusMessage ? { detail: result.statusMessage } : {}),
        }
      );
    } catch (e) {
      if (grpcCallRef.current[tab.id] !== callId) return;
      const message = e instanceof Error ? e.message : String(e);
      recordNetlog({
        itemId: tab.id, name: tab.name, method: 'gRPC', url: grpc.method,
        status: 'ERR', failed: true, timeMs: Math.round(performance.now() - callStart),
      });
      updateTabById(tab.id, { grpcResult: null });
      patchTabRequestState(tab.id, { error: message });
      pushLog('error', `gRPC ${grpc.method || '(no method)'} failed`, {
        requestName: tab.name,
        source: 'response',
        detail: message,
      });
    } finally {
      if (grpcCallRef.current[tab.id] === callId) {
        delete grpcCallRef.current[tab.id];
        patchTabRequestState(tab.id, { isRequesting: false });
      }
    }
  }, [activeTab, activeEnv, patchTabRequestState, updateTabById, pushLog]);

  const handleGrpcCancel = useCallback(() => {
    if (!activeTabId) return;
    const stream = tabsRef.current.find(t => t.id === activeTabId)?.grpcStream;
    if (stream?.active) {
      cancelGrpcStreamRef.current(stream.streamId);
      return;
    }
    delete grpcCallRef.current[activeTabId];
    patchTabRequestState(activeTabId, { isRequesting: false });
  }, [activeTabId, patchTabRequestState]);

  // ── gRPC streaming (fase 2) ─────────────────────────────────────────────
  // O Rust emite "grpc-stream-event" pra cada coisa que acontece no stream;
  // aqui cada evento vai pra aba dona do stream (streamId → tabId).
  const grpcStreamTabRef = useRef<Record<string, string>>({});
  // Streams cuja conexão ainda está abrindo: o Rust só os conhece depois de
  // abertos, então um Cancel nesse meio tempo é cumprido quando abrirem.
  const openingStreamsRef = useRef(new Map<string, { cancelled: boolean }>());
  const MAX_STREAM_EVENTS = 2000;

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen<GrpcStreamEvent>('grpc-stream-event', ({ payload }) => {
      const tabId = grpcStreamTabRef.current[payload.streamId];
      if (!tabId) return;
      const finished = payload.kind === 'end' || payload.kind === 'error';
      // setTabs direto (não updateTabById): evento de stream não é edição,
      // não marca a aba como alterada nem entra no undo.
      setTabs(prev =>
        prev.map(t => {
          const current = t.grpcStream;
          if (t.id !== tabId || !current || current.streamId !== payload.streamId) return t;
          const events = [...current.events, payload];
          const overflow = Math.max(0, events.length - MAX_STREAM_EVENTS);
          const cut = overflow ? events.slice(0, overflow) : [];
          return {
            ...t,
            grpcStream: {
              ...current,
              events: overflow ? events.slice(overflow) : events,
              droppedEvents: current.droppedEvents + overflow,
              droppedSent: current.droppedSent + cut.filter(e => e.kind === 'sent').length,
              droppedReceived: current.droppedReceived + cut.filter(e => e.kind === 'message').length,
              active: finished ? false : current.active,
            },
          };
        })
      );
      if (finished) {
        delete grpcStreamTabRef.current[payload.streamId];
        patchTabRequestState(tabId, { isRequesting: false });
      }
    })
      .then(fn => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(err => console.error('Erro ao escutar grpc-stream-event:', err));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [patchTabRequestState]);

  const handleGrpcStartStream = useCallback(async (kind: GrpcMethodKind) => {
    const tab = activeTab;
    if (!tab || tab.protocol !== 'grpc' || !tab.grpc) return;
    const grpc = tab.grpc;
    const resolve = resolveWithActiveEnvRef.current;

    const streamId = crypto.randomUUID();
    const initial: GrpcStreamState = {
      streamId,
      methodKind: kind,
      active: true,
      sendingClosed: kind === 'server',
      events: [],
      droppedEvents: 0,
      droppedSent: 0,
      droppedReceived: 0,
    };
    grpcStreamTabRef.current[streamId] = tab.id;
    const opening = { cancelled: false };
    openingStreamsRef.current.set(streamId, opening);
    setTabs(prev => prev.map(t => (t.id === tab.id ? { ...t, grpcStream: initial, grpcResult: null } : t)));
    patchTabRequestState(tab.id, { isRequesting: true, startTime: Date.now(), error: null });

    try {
      await invoke('grpc_stream_start', {
        streamId,
        target: resolve(grpc.target),
        useTls: grpc.useTls,
        insecureTls: !!grpc.insecureTls,
        descriptorSet: grpc.descriptorSet ?? '',
        method: grpc.method,
        metadata: grpc.metadata
          .filter(m => m.enabled && m.key.trim())
          .map(m => ({ key: m.key, value: resolve(m.value) })),
        // Server stream: a mensagem do editor é a única que vai, e o envio
        // fecha logo. Client/bidi: abre vazio e cada "Send" manda uma.
        initialMessage: kind === 'server' ? resolve(grpc.message) : null,
        closeAfterInitial: kind === 'server',
        timeoutMs: grpc.timeoutMs ?? null,
      });
      if (opening.cancelled) {
        invoke('grpc_stream_cancel', { streamId }).catch(() => {});
        return;
      }
      pushLog('info', `gRPC stream ${grpc.method} opened`, { requestName: tab.name, source: 'response' });
    } catch (e) {
      // Cancelado antes: a aba já pode ter outro stream, e este erro não é dele.
      if (opening.cancelled) return;
      // Não chegou a abrir (conexão, schema, JSON inválido).
      delete grpcStreamTabRef.current[streamId];
      const message = e instanceof Error ? e.message : String(e);
      setTabs(prev =>
        prev.map(t => (t.id === tab.id && t.grpcStream?.streamId === streamId ? { ...t, grpcStream: null } : t))
      );
      patchTabRequestState(tab.id, { isRequesting: false, error: message });
      pushLog('error', `gRPC stream ${grpc.method || '(no method)'} failed`, {
        requestName: tab.name,
        source: 'response',
        detail: message,
      });
    } finally {
      openingStreamsRef.current.delete(streamId);
    }
  }, [activeTab, patchTabRequestState, pushLog]);

  const handleGrpcSendOnStream = useCallback(async () => {
    const tab = activeTab;
    const stream = tab?.grpcStream;
    if (!tab?.grpc || !stream?.active || stream.sendingClosed) return;
    try {
      await invoke('grpc_stream_send', {
        streamId: stream.streamId,
        message: resolveWithActiveEnvRef.current(tab.grpc.message),
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }, [activeTab]);

  const handleGrpcEndStream = useCallback(async () => {
    const tab = activeTab;
    const stream = tab?.grpcStream;
    if (!tab || !stream?.active) return;
    await invoke('grpc_stream_end', { streamId: stream.streamId }).catch(() => {});
    setTabs(prev =>
      prev.map(t =>
        t.id === tab.id && t.grpcStream?.streamId === stream.streamId
          ? { ...t, grpcStream: { ...t.grpcStream, sendingClosed: true } as GrpcStreamState }
          : t
      )
    );
  }, [activeTab]);

  const cancelGrpcStream = useCallback((streamId: string) => {
    const tabId = grpcStreamTabRef.current[streamId];
    delete grpcStreamTabRef.current[streamId];
    const opening = openingStreamsRef.current.get(streamId);
    if (opening) opening.cancelled = true;
    invoke('grpc_stream_cancel', { streamId }).catch(() => {});
    if (tabId) {
      setTabs(prev =>
        prev.map(t =>
          t.id === tabId && t.grpcStream?.streamId === streamId
            ? { ...t, grpcStream: { ...t.grpcStream, active: false } as GrpcStreamState }
            : t
        )
      );
      patchTabRequestState(tabId, { isRequesting: false });
    }
  }, [patchTabRequestState]);

  useEffect(() => {
    cancelGrpcStreamRef.current = cancelGrpcStream;
  }, [cancelGrpcStream]);

  // Aba fechada com stream aberto: cancela no Rust também (senão a conexão
  // ficaria aberta sem ninguém olhando).
  useEffect(() => {
    const openTabIds = new Set(tabs.map(t => t.id));
    for (const [streamId, tabId] of Object.entries(grpcStreamTabRef.current)) {
      if (!openTabIds.has(tabId)) cancelGrpcStream(streamId);
    }
  }, [tabs, cancelGrpcStream]);

  // Botão principal do painel gRPC: unário chama; streaming abre o stream.
  const handleGrpcRun = useCallback((kind: GrpcMethodKind) => {
    if (kind === 'unary') handleGrpcInvoke();
    else handleGrpcStartStream(kind);
  }, [handleGrpcInvoke, handleGrpcStartStream]);

  // Resolve {{variáveis}} pro painel gRPC (reflection e grpcurl).
  const resolveWithActiveEnv = useCallback((text: string) => {
    const envMap = buildEnvMap(activeEnv?.values);
    return replaceWithEnv(text, envMap);
  }, [activeEnv]);
  useEffect(() => {
    resolveWithActiveEnvRef.current = resolveWithActiveEnv;
  }, [resolveWithActiveEnv]);

  // O "Try" de example é declarado mais abaixo (depende de collections);
  // o atalho lê por ref.
  const tryExampleRef = useRef<() => void>(() => {});

  // Ctrl+Enter (Cmd+Enter no macOS) — atalho igual Postman/Insomnia pra
  // disparar o Send sem precisar clicar no botão. Cancela em vez de enviar
  // se já tiver uma requisição em andamento (mesmo comportamento do botão).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        // O Ctrl+Enter do Runner e o da descrição na árvore chegam aqui
        // também: sem isto, a request da aba saía junto.
        if (!isRequestShortcut(e)) return;
        e.preventDefault();
        if (activeTab?.protocol === 'grpc') {
          const stream = activeTab.grpcStream;
          if (stream?.active && !stream.sendingClosed) handleGrpcSendOnStream();
          else if (isRequesting) handleGrpcCancel();
          else handleGrpcRun(activeTab.grpc?.methodKind ?? 'unary');
        }
        else if (isRequesting) handleCancelRequest();
        else if (activeTab?.kind === 'example') tryExampleRef.current();
        else handleSendRequest('send');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isRequesting, handleCancelRequest, handleSendRequest, activeTab?.kind, activeTab?.protocol, activeTab?.grpcStream, activeTab?.grpc?.methodKind, handleGrpcRun, handleGrpcCancel, handleGrpcSendOnStream]);



  const handleDownloadResponse = useCallback(async () => {
    if (!activeTab?.response) return;
    try { await saveResponseToFile(activeTab.response, activeTab.urlInput); }
    catch (e) { reportSaveError(e); }
  }, [activeTab]);

const handleClearResponseBody = useCallback(() => {
  if (!activeTab?.response) return;
  updateActiveTab({ response: null, responseTime: 0, testResults: [] });
  setConfirmClearResponse(false);
}, [activeTab, updateActiveTab]);

const handleLoadResponseFromHistory = useCallback((entry: ResponseHistoryEntry) => {
  updateActiveTab(historyEntryUpdates(entry));
  // Sem isso, carregar uma resposta do histórico enquanto a tela de erro do
  // último envio está sendo exibida não tinha efeito nenhum na tela: a
  // condição que mostra o RequestErrorScreen (ver renderResponseBody) só
  // olha pro erro da aba, não pro response — o response até era trocado,
  // mas a tela de erro continuava por cima.
  // O erro de script também é do último envio, não desta resposta.
  if (activeTabId) {
    patchTabRequestState(activeTabId, { error: null, preRequestScriptError: null, postResponseScriptError: null });
  }
}, [updateActiveTab, activeTabId, patchTabRequestState]);

const handleOpenResponseInNewWindow = useCallback(async () => {
  if (!activeTab?.response) return;

  const content = responseText(activeTab.response);

  const storageKey = `response-viewer:${crypto.randomUUID()}`;
  // Falhar aqui é falhar em abrir a janela, não em salvar uma preferência:
  // avisa e não segue, senão a janela abriria vazia sem explicação.
  if (!safeSetItem(storageKey, content)) {
    toast.error('Not enough local storage to open the response in a new window');
    return;
  }

  try {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const label = `response-${Date.now()}`;

    // Abre CENTRALIZADA no mesmo monitor da janela principal. Usar a posição
    // bruta da janela principal (via outerPosition) quebrava quando ela
    // estava maximizada: em setup com vários monitores, `center: true` do
    // Tauri centraliza no monitor PRIMÁRIO, não no monitor onde a janela
    // principal realmente está — daí a nova janela "pulava" pro outro
    // monitor. `currentMonitor()` retorna o monitor da janela em foco (a
    // principal, já que foi ela que disparou o clique), então centralizamos
    // manualmente dentro da área útil (workArea) DESSE monitor.
    const NEW_WIN_WIDTH = 900;
    const NEW_WIN_HEIGHT = 700;
    let position: { x: number; y: number } | null = null;
    try {
      const monitor = await currentMonitor();
      if (monitor) {
        const { position: workPosPhysical, size: workSizePhysical } = monitor.workArea;
        const workPosLogical = workPosPhysical.toLogical(monitor.scaleFactor);
        const workSizeLogical = workSizePhysical.toLogical(monitor.scaleFactor);
        position = {
          x: Math.round(workPosLogical.x + (workSizeLogical.width - NEW_WIN_WIDTH) / 2),
          y: Math.round(workPosLogical.y + (workSizeLogical.height - NEW_WIN_HEIGHT) / 2),
        };
      }
    } catch (e) {
      console.error('Não foi possível ler o monitor da janela principal:', e);
    }

    const win = new WebviewWindow(label, {
      url: `/response-viewer?key=${encodeURIComponent(storageKey)}&title=${encodeURIComponent(activeTab.name)}&lang=${responseLanguage(activeTab.response.headers, content)}`,
      title: `Response — ${activeTab.name}`,
      width: NEW_WIN_WIDTH,
      height: NEW_WIN_HEIGHT,
      minWidth: 480,
      minHeight: 320,
      ...(position ? { x: position.x, y: position.y } : { center: true }),
      // Sem decorações nativas (barra branca do SO) — a própria página
      // renderiza sua barra de título escura com os controles, igual a
      // janela principal.
      decorations: false,
    });

    win.once('tauri://error', (e) => {
      console.error('Erro ao abrir janela de resposta:', e);
    });
  } catch (e) {
    console.error('Falha ao criar janela:', e);
  }
}, [activeTab]);

// Mesma ideia do handleOpenResponseInNewWindow acima, mas genérico — cada
// componente (script, response) do Collection Runner tem seu PRÓPRIO botão
// e abre sua PRÓPRIA janela, em vez de uma janela só com os dois juntos.
const handleOpenTextInNewWindow = useCallback(async (
  content: string, title: string, lang: 'json' | 'javascript' = 'json'
) => {
  const storageKey = `response-viewer:${crypto.randomUUID()}`;
  if (!safeSetItem(storageKey, content)) {
    toast.error('Not enough local storage to open this in a new window');
    return;
  }

  try {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const label = `response-${Date.now()}`;

    const NEW_WIN_WIDTH = 900;
    const NEW_WIN_HEIGHT = 700;
    let position: { x: number; y: number } | null = null;
    try {
      const monitor = await currentMonitor();
      if (monitor) {
        const { position: workPosPhysical, size: workSizePhysical } = monitor.workArea;
        const workPosLogical = workPosPhysical.toLogical(monitor.scaleFactor);
        const workSizeLogical = workSizePhysical.toLogical(monitor.scaleFactor);
        position = {
          x: Math.round(workPosLogical.x + (workSizeLogical.width - NEW_WIN_WIDTH) / 2),
          y: Math.round(workPosLogical.y + (workSizeLogical.height - NEW_WIN_HEIGHT) / 2),
        };
      }
    } catch (e) {
      console.error('Não foi possível ler o monitor da janela principal:', e);
    }

    const win = new WebviewWindow(label, {
      url: `/response-viewer?key=${encodeURIComponent(storageKey)}&title=${encodeURIComponent(title)}&lang=${lang}`,
      title,
      width: NEW_WIN_WIDTH,
      height: NEW_WIN_HEIGHT,
      minWidth: 480,
      minHeight: 320,
      ...(position ? { x: position.x, y: position.y } : { center: true }),
      decorations: false,
    });

    win.once('tauri://error', (e) => {
      console.error('Erro ao abrir janela de texto:', e);
    });
  } catch (e) {
    console.error('Falha ao criar janela:', e);
  }
}, []);

// `keepBodyComments`: por padrão o body vai LIMPO (sem os comentários "//"
// e vírgulas sobrando que o editor tolera), igual ao que o app realmente
// envia — antes o curl saía com os comentários e não rodava se colado num
// terminal, já que o JSON ficava inválido. Com a flag ligada os comentários
// são preservados, pra quem quer compartilhar o body documentado.
// Monta a request RESOLVIDA que alimenta os geradores de snippet: URL com
// {{variáveis}} e :path params já substituídos, headers finais (auth
// incluída) e body resolvido. Antes isto montava a string do curl direto;
// agora devolve a forma normalizada, e quem escreve o texto de cada
// linguagem é o codeSnippets, que é puro e testável.
const buildSnippetRequest = useCallback((keepBodyComments = false): SnippetRequest | null => {
  if (!activeTab) return null;
  const envMap      = buildEnvMap(activeEnv?.values);
  const resolvedUrl = buildRequestUrl(activeTab.urlInput || '', activeTab.params || [], activeTab.queryParams || []);
  const finalUrl    = replaceWithEnv(resolvedUrl, envMap);
  const finalHeaders = buildFinalHeaders(activeTab, envMap);

  let body: string | undefined;
  if (activeTab.bodyType === 'graphql' && activeTab.requestBodyValue) {
    try {
      body = buildGraphQLRequestBody(activeTab.requestBodyValue, envMap);
    } catch {
      // variables inválidas: não quebra a geração do snippet, só omite o body
    }
  } else if (activeTab.bodyType !== 'none' && activeTab.requestBodyValue) {
    const resolvedBody = replaceWithEnv(activeTab.requestBodyValue, envMap);
    body = keepBodyComments ? resolvedBody : sanitizeJsonBodyForSend(resolvedBody);
  }

  return { method: activeTab.method, url: finalUrl, headers: finalHeaders, body };
}, [activeTab, activeEnv, buildFinalHeaders]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      sidebarGroupRef.current?.setLayout({
        'sidebar-panel': next ? 0 : 20,
        'main-panel': next ? 100 : 80,
      });
      return next;
    });
  }, []);

  const consoleErrorCount = useMemo(
    () => logs.filter(l => l.level === 'error').length,
    [logs]
  );
  const consoleWarningCount = useMemo(
    () => logs.filter(l => l.level === 'warn').length,
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const bySearch = consoleSearch.trim().toLowerCase();
    return logs.filter(l => {
      if (consoleFilter !== 'all' && l.level !== consoleFilter) return false;
      if (bySearch) {
        const haystack = `${l.message} ${l.requestName ?? ''} ${l.detail ?? ''}`.toLowerCase();
        if (!haystack.includes(bySearch)) return false;
      }
      return true;
    });
  }, [logs, consoleFilter, consoleSearch]);

  useEffect(() => {
    if (!consoleOpen) return;
    const el = consoleLogListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filteredLogs, consoleOpen]);

  const handleCopyResponse = useCallback(async () => {
  if (!activeTab?.response) return;
  const text = responseText(activeTab.response);
  try {
    await navigator.clipboard.writeText(text);
    setCopiedResponse(true);
    setTimeout(() => setCopiedResponse(false), 1500);
  } catch (e) {
    console.log('Copy error:', e);
  }
  }, [activeTab]);

  // "Save as Example" no painel de resposta — segunda forma de criar um
  // Saved Example (a primeira é "Add Example" vazio, pelo menu de contexto
  // da árvore). Igual o Postman: pega a resposta atual e salva como filho
  // da própria request na árvore, já abrindo o editor pra dar um nome.
  // Clique num resultado da aba Tests: abre Scripts no pm.test dele.
  const handleOpenTestInScript = useCallback((index: number) => {
    const results = activeTab?.testResults;
    const result = results?.[index];
    if (!activeTab || !result) return;
    // O 2º resultado "Status 200" é o 2º pm.test "Status 200".
    const occurrence = results.slice(0, index).filter(r => r.name === result.name).length;
    const location = findTestInScripts(activeTab.scripts, result.name, occurrence);
    updateActiveTab({ activeRequestTab: 'scripts' });
    requestScriptReveal(activeTab.id, location?.phase ?? 'postResponse', location?.line ?? null);
    if (!location) {
      toast.info(`Couldn't find pm.test("${result.name}") in the scripts`, {
        description: 'Its name is probably built while the script runs. Opened the Post-response script.',
      });
    }
  }, [activeTab, updateActiveTab]);

  // "Add as expected": a resposta que chegou vira o esperado no Post-response
  // da aba — status, campos do topo e o código de erro do body. Clicar de
  // novo troca o bloco (ver withExpectedResponse).
  const handleAddResponseAsExpected = useCallback(() => {
    if (!activeTab?.response) return;
    const { status, parsedBody, isBinary } = activeTab.response;
    const current = activeTab.scripts?.postResponse ?? '';
    const next = withExpectedResponse(current, expectedResponseTests(status, parsedBody, isBinary));
    updateRequestScript('postResponse', next);
    const errors = isBinary ? null : errorCodesOf(parsedBody);
    toast.success(`Expected response added to the Post-response script`, {
      description: `Status ${status}${errors ? ` + ${errors.codes.join(', ')}` : ''}. Send again to check it — clicking again replaces this block.`,
    });
  }, [activeTab, updateRequestScript]);

  const handleSaveResponseAsExample = useCallback(() => {
    if (!activeTab?.response) return;

    // A tab só corresponde a um node real da árvore se o id dela existir lá
    // (tabs "soltas"/não salvas não têm onde pendurar o example).
    const requestNode = findNodeById(collections, activeTab.id);
    if (!requestNode || requestNode.type !== 'request') {
      toast.error('Save the request in a collection before adding an example to it.');
      return;
    }

    const newExample: CollectionItem = {
      id:   crypto.randomUUID(),
      // Status + a mensagem da notificação do body (lib/exampleName): é o
      // que diferencia um cenário de erro do outro na árvore.
      name: exampleNameFor(activeTab.response.status, statusText(activeTab.response.status), activeTab.response.parsedBody),
      type: 'example',
      method: activeTab.method as CollectionItem['method'],
      // Snapshot da request original no momento do save — mesmo padrão que
      // createExample (useCollectionTree.ts) usa pro "Add Example" vazio, e
      // o que o Postman de verdade guarda em cada Saved Example. URL, headers,
      // params, auth, body e scripts vêm da ABA, não do que está salvo na árvore: é a
      // request que gerou esta resposta, mesmo que a edição ainda não tenha
      // sido salva.
      // O Post-response ganha os testes de que esta resposta é o esperado
      // (status e formato do body), que o "Try" do example roda.
      request: applyTabUpdatesToItem(requestNode, {
        urlInput: activeTab.urlInput,
        params: activeTab.params,
        queryParams: activeTab.queryParams,
        requestHeadersValue: activeTab.requestHeadersValue,
        disabledDefaultHeaders: activeTab.disabledDefaultHeaders,
        auth: activeTab.auth,
        requestBodyValue: activeTab.requestBodyValue ?? '',
        bodyType: activeTab.bodyType,
        scripts: {
          preRequest: activeTab.scripts?.preRequest ?? '',
          postResponse: withExpectedBehavior(
            activeTab.scripts?.postResponse,
            expectedBehaviorTests(activeTab.response.status, activeTab.response.parsedBody, activeTab.response.isBinary)
          ),
        },
      }).request,
      example: exampleFromResponse(activeTab.response),
    };

    setCollections(prev => addNode(prev, activeTab.id, newExample));
    // Abre direto como aba, igual o Postman — sem painel lateral.
    handleRequestSelect(newExample);
  }, [activeTab, collections, handleRequestSelect]);

  // "Try" de um example: abre a request dele numa aba nova (solta, fora da
  // collection) e envia lá. O example em si nunca recebe a resposta — só se
  // o usuário clicar em "Update example" na aba de Try.
  const pendingTrySendRef = useRef<string | null>(null);
  const handleTryExample = useCallback(() => {
    const tab = activeTab;
    if (!tab || tab.kind !== 'example') return;

    // A doc da aba de Try é a da request dona do example (o endpoint que ela
    // documenta), não a nota do example — senão salvar a aba de Try criava a
    // request "(copy)" com a nota do example como documentação.
    const ownerId = findParentId(collectionsRef.current, tab.id);
    const ownerDocs = ownerId ? findNodeById(collectionsRef.current, ownerId)?.description ?? '' : '';

    const tryTab: Tab = {
      ...tab,
      description: ownerDocs,
      id: crypto.randomUUID(),
      name: `${tab.name} (Try)`,
      kind: 'request',
      exampleDraft: undefined,
      tryOfExampleId: tab.id,
      response: null,
      responseTime: 0,
      testResults: undefined,
      isDirty: false,
      // Cópias, pra editar a aba de Try não mexer no example.
      requestHeadersValue: tab.requestHeadersValue.map(h => ({ ...h, id: crypto.randomUUID() })),
      params: tab.params.map(p => ({ ...p, id: crypto.randomUUID() })),
      queryParams: tab.queryParams.map(p => ({ ...p, id: crypto.randomUUID() })),
    };
    pendingTrySendRef.current = tryTab.id;
    setTabs(prev => [...prev, tryTab]);
    setActiveTabId(tryTab.id);
  }, [activeTab]);
  useEffect(() => {
    tryExampleRef.current = handleTryExample;
  }, [handleTryExample]);

  // Envia a aba de Try assim que ela vira a aba ativa (handleSendRequest
  // sempre age sobre a aba ativa).
  useEffect(() => {
    if (pendingTrySendRef.current && activeTab?.id === pendingTrySendRef.current) {
      pendingTrySendRef.current = null;
      handleSendRequest('send');
    }
  }, [activeTab?.id, handleSendRequest]);

  // Grava a resposta da aba de Try no example de origem — ação explícita.
  const replaceExampleRef = useRef<(tab: Tab, force: boolean) => void>(() => {});
  const updateExampleFrom = useCallback((tab: Tab, force: boolean) => {
    if (!tab.response || !tab.tryOfExampleId) return;
    const exampleNode = findNodeById(collections, tab.tryOfExampleId);
    if (!exampleNode || exampleNode.type !== 'example') {
      toast.error('The original example no longer exists.');
      return;
    }
    // O example aberto com edição não salva: a resposta e os testes editados lá
    // seriam trocados. Só com um sim.
    if (!force && tabsRef.current.some(t => t.id === exampleNode.id && t.isDirty)) {
      toast.warning(`"${exampleNode.name}" has unsaved changes in its tab`, {
        description: 'Updating replaces the response and the expected-behavior script being edited there.',
        duration: 12000,
        action: { label: 'Replace them', onClick: () => replaceExampleRef.current(tab, true) },
      });
      return;
    }

    const updated = exampleFromResponse(tab.response, exampleNode.example?.previewLanguage);
    // Os testes de "comportamento esperado" do example vão junto com a
    // resposta: sem isto o example passava a mostrar um 404 enquanto os
    // testes dele seguiam exigindo o 200 de quando foi salvo, e o próximo
    // Try falhava contra o próprio example. Só troca o bloco gerado; se o
    // usuário o tirou, nada é recolocado.
    const newTests = expectedBehaviorTests(tab.response.status, tab.response.parsedBody, tab.response.isBinary);
    const exampleScripts = exampleNode.request?.scripts;
    const nextExampleScript = replaceExpectedBehavior(exampleScripts?.postResponse, newTests);
    const nextTryScript = replaceExpectedBehavior(tab.scripts?.postResponse, newTests);
    setCollections(prev =>
      patchNode(prev, exampleNode.id, {
        example: updated,
        ...(nextExampleScript !== null && exampleNode.request
          ? {
              request: {
                ...exampleNode.request,
                scripts: { preRequest: exampleScripts?.preRequest ?? '', postResponse: nextExampleScript },
              },
            }
          : {}),
      })
    );
    // Aba do example aberta: mostra a resposta (e os testes) novos lá também;
    // a aba de Try fica com os mesmos testes, pra o próximo envio já passar.
    setTabs(prev =>
      prev.map(t => {
        if (t.id === exampleNode.id) {
          return {
            ...t,
            exampleDraft: toExampleDraft(updated),
            ...(nextExampleScript !== null ? { scripts: { preRequest: t.scripts?.preRequest ?? '', postResponse: nextExampleScript } } : {}),
          };
        }
        if (t.id === tab.id && nextTryScript !== null) {
          return { ...t, scripts: { preRequest: t.scripts?.preRequest ?? '', postResponse: nextTryScript } };
        }
        return t;
      })
    );
    toast.success(`Example "${exampleNode.name}" updated with this response.`, {
      description: nextExampleScript !== null ? `Its expected-behavior tests now check status ${tab.response.status}.` : undefined,
    });
  }, [collections]);
  useEffect(() => {
    replaceExampleRef.current = updateExampleFrom;
  }, [updateExampleFrom]);
  const handleUpdateExampleFromResponse = useCallback(() => {
    if (activeTab) updateExampleFrom(activeTab, false);
  }, [activeTab, updateExampleFrom]);

  // "Save as request" de uma aba de Try (aviso do Ctrl+S, ver saveTabsList):
  // cria a request ao lado da original e a aba PASSA A SER essa request —
  // os próximos Ctrl+S salvam nela normalmente.
  const saveTryTabAsRequest = useCallback(async (tabId: string) => {
    const tab = tabsRef.current.find(t => t.id === tabId);
    if (!tab?.tryOfExampleId) return;
    const result = placeTryTabsAsRequests(collectionsRef.current, [tab]);
    const item = result.placed.get(tab.id);
    if (!item) {
      toast.error('The original example no longer exists — there is nowhere to put this request.');
      return;
    }
    collectionsRef.current = result.tree;
    setCollections(result.tree);
    await saveWorkspaceCollections(selectedWorkspaceRef.current, result.tree);
    setTabs(prev =>
      prev.map(t =>
        t.id === tab.id ? { ...t, id: item.id, name: item.name, tryOfExampleId: undefined, isDirty: editedSince(tab, t) } : t
      )
    );
    setActiveTabId(prev => (prev === tab.id ? item.id : prev));
    removeTabDrafts([tab.id]);
    toast.success(`Saved as a new request: "${item.name}"`);
  }, []);
  useEffect(() => {
    saveTryTabAsRequestRef.current = saveTryTabAsRequest;
    updateExampleFromResponseRef.current = handleUpdateExampleFromResponse;
  }, [saveTryTabAsRequest, handleUpdateExampleFromResponse]);

  // Pull de TODOS os workspaces do repositório (GitHubStorageClient chama
  // isso uma vez por workspace remoto encontrado). O workspace-alvo é um
  // parâmetro — não é necessariamente o workspace ativo no app — então:
  //   1. garante que o workspace existe localmente (cria se precisar);
  //   2. persiste os dados direto no storage daquele workspace;
  //   3. só atualiza o estado em tela (setCollections/setEnvironments) se
  //      for, por coincidência, o workspace que já está ativo agora.
  const handlePullWorkspaceData = useCallback(async (
    workspaceName: string,
    rawCollections: unknown[],
    rawEnvironments: unknown[],
    // `fromCommit`: restauração de um commit ANTIGO — o GitHub de hoje é
    // outro, então isto não vira a base da sincronização.
    options?: { fromCommit?: boolean }
  ) => {
    if (!workspaceName) return;

    const existing = await listWorkspaces();
    if (!existing.some(w => w.path === workspaceName)) {
      await createWorkspaceStore(workspaceName);
    }

    const collectionsResult = importData(rawCollections);
    let collections = backfillExampleRequests(collectionsResult.collections ?? []);

    let environments: Environment[] = [];
    const environmentsResult = importData(rawEnvironments);
    if (environmentsResult.environments) {
      const incoming = environmentsResult.environments.map(env => ({
        id: env.id,
        name: env.name,
        values: env.values.map(v => ({
          id: crypto.randomUUID(),
          key: v.key,
          value: v.value,
          enabled: v.enabled,
          type: v.type,
          description: v.description,
        })),
        color: undefined,
        _postman_variable_scope: 'environment',
      }));
      environments = Array.from(new Map(incoming.map(env => [env.id, env])).values());
    }

    const { collections: existingCollections, environments: existingEnvironments } = await loadWorkspaceLocalData(workspaceName);
    const localEnvironments = (Array.isArray(existingEnvironments) ? existingEnvironments : []) as Environment[];
    // Nenhum arquivo de environment lá: os daqui ficam (o workspace pode
    // nunca ter enviado os seus). Antes virava lista vazia e os apagava.
    const keepLocalEnvironments = rawEnvironments.length === 0;
    if (keepLocalEnvironments) environments = localEnvironments;
    // Token de sessão (sobe vazio) e cor são desta máquina (lib/sync/pulledEnvironments).
    else environments = withLocalOnlyValues(environments, localEnvironments);

    // Pelo mesmo motivo dos ambientes locais: favoritar é marca pessoal e não
    // sobe pro GitHub, então nunca volta num pull. Como o pull substitui a
    // árvore inteira, sem recolocar as marcas daqui baixar atualizações
    // apagaria os favoritos do usuário.
    const starMarks = collectStarMarks(
      Array.isArray(existingCollections) ? existingCollections : []
    );
    collections = applyStarMarks(collections, starMarks);

    await Promise.all([
      saveWorkspaceCollections(workspaceName, collections),
      saveWorkspaceEnvironments(workspaceName, environments),
    ]);

    // O local desse workspace acabou de ser substituído pelo remoto, então
    // não há mais nada "salvo mas não enviado" nele — menos os environments
    // daqui que ficaram (nenhum lá): esses continuam esperando o push.
    const envPendingBefore = readPendingPush(workspaceName).environments;
    clearWorkspacePendingPush(workspaceName);
    if (keepLocalEnvironments && envPendingBefore.length > 0) markEnvironmentsPendingPush(workspaceName, envPendingBefore);

    // Restaurar um commit é o contrário de um pull: o que voltou é a versão
    // ANTIGA, diferente do GitHub de hoje, e precisa subir. Antes a pendência
    // era zerada como num pull — nada aparecia em "↑ para enviar", e o "Pull
    // de todos" seguinte via o workspace como sem alteração e substituía o
    // que tinha sido restaurado sem perguntar. Marca tudo o que voltou (o
    // push mescla e não envia o que já for igual) e, se alguma collection
    // daqui não existia naquele commit, a exclusão também fica pendente.
    if (options?.fromCommit) {
      if (collections.length > 0) markCollectionsPendingPush(workspaceName, collections.map(c => c.id));
      if (!keepLocalEnvironments && environments.length > 0) markEnvironmentsPendingPush(workspaceName, environments.map(e => e.id));
      const restoredIds = new Set(collections.map(c => c.id));
      const before = Array.isArray(existingCollections) ? (existingCollections as CollectionItem[]) : [];
      if (before.some(c => c?.id && !restoredIds.has(c.id))) markFullPushRequired(workspaceName);
    }

    // E o que veio vira a base (substituindo a anterior) — senão o merge
    // seguinte lia como "alterado aqui" o que só tinha vindo de lá.
    // A base dos environments: sem os tokens de sessão (o que está lá), e
    // intocada quando eles não vieram de lá.
    if (!options?.fromCommit) {
      void recordSyncBase(
        workspaceName,
        { ...nodeHashes(collections), ...(keepLocalEnvironments ? {} : environmentHashes(withoutSessionTokens(environments))) },
        keepLocalEnvironments ? [] : [ENV_BASE_PREFIX],
        'all'
      );
    }

    if (selectedWorkspaceRef.current === workspaceName) {
      suppressPendingMarkRef.current = true;
        suppressEnvPendingMarkRef.current = true;
      setCollections(collections);
      setEnvironments(environments);
      setEnvVersion(v => v + 1);
      setPendingPush(readPendingPush(workspaceName));
    }
  }, [importData, setEnvironments]);

  // A pasta do workspace foi apagada do GitHub e o daqui fica ("The local
  // workspace will not be affected"). A base da sincronização tinha tudo
  // como sincronizado: o sync seguinte lia as collections como "apagadas
  // lá" e as tirava daqui, sem revisão nem Desfazer. Sem base, ele volta a
  // ser um workspace que nunca subiu — e o que existe aqui fica marcado pra
  // enviar, pro próximo push o recriar inteiro.
  const handleRemoteWorkspaceDeleted = useCallback(async (workspaceName: string) => {
    await forgetRemoteBaseKeepLocal(workspaceName);
  }, []);

  // Abre a janela de histórico de commits do workspace (ícone de relógio no
  // menu de workspaces) — de lá dá pra baixar o estado dos arquivos em um
  // commit específico, e não só a versão mais recente da branch.
  const handleOpenCommitHistory = useCallback((workspaceName: string) => {
    githubSyncRef.current?.openCommitHistory(workspaceName);
  }, []);

  // Compara o remoto recém-buscado com o que está na tela, sem aplicar nada.
  //
  // Passa o remoto pelo MESMO importData/backfill do pull antes de comparar.
  // Sem isso a comparação seria entre formatos diferentes (o do arquivo e o
  // da árvore) e acusaria diferença em toda collection, sempre.
  const handleCompareRemote = useCallback((
    _workspaceName: string,
    rawCollections: unknown[],
    // A base da última sincronização. 'snapshot' = comparar com um commit
    // antigo (restaurar): não há conflito com ele, e nada muda de pasta.
    base: NodeHashes | null | 'snapshot',
    isPushConflict?: boolean
  ) => {
    // Do ref: no envio logo depois de uma revisão, o render com a mescla pode
    // ainda não ter vindo, e esta revisão mostraria a árvore de antes dela.
    const collections = collectionsRef.current;
    const imported = importData(rawCollections);
    const importedTree = backfillExampleRequests(imported.collections ?? []);
    const fetchedTree = base === 'snapshot' ? snapshotInPlace(collections, importedTree) : importedTree;
    const { nodes, remote: remoteTree, base: reviewBase, links } =
      base === 'snapshot'
        ? { nodes: diffTrees(collections, fetchedTree), remote: fetchedTree, base: null, links: {} }
        : reviewInput(collections, fetchedTree, base);
    const comparison = compareWorkspaces(collections, remoteTree);

    const names = new Map<string, string>();
    for (const c of [...collections, ...remoteTree]) {
      if (c?.id) names.set(c.id, c.name);
    }
    const summary = describeComparison(comparison, id => names.get(id));

    // Guarda o diff e abre a tela de revisão. A frase de status continua
    // existindo pra quem fecha a janela sem decidir nada.
    setDiffNodes(nodes);
    setDiffNames(names);
    setDiffRemoteTree(remoteTree);
    setDiffTarget('collections');
    setDiffReviewScope('collections');
    // Junto com os nós: a seleção inicial da revisão sai dela.
    setDiffBase(reviewBase);
    setDiffLinks(links);
    if (nodes.length > 0) {
      // Veio de um conflito de push (não do "Check remote updates" manual):
      // marca pra handleApplyDiff reenviar o push inteiro depois da mescla.
      // Só aqui dentro — sem diferença nenhuma pra mostrar, a tela nem abre,
      // e a flag ficaria presa esperando uma mescla que nunca vai rolar.
      if (isPushConflict) setPushAllAfterDiff(true);
      openReviewDialog();
    }

    if (nodes.length === 0) return { summary, hasChanges: false };
    return { summary: `${summary} (${nodes.length} item${nodes.length === 1 ? '' : 's'})`, hasChanges: true };
  }, [collections, importData, setPushAllAfterDiff]);

  // Conflito ao enviar um workspace pelo menu (handlePushSingleWorkspace) —
  // esse workspace pode não ser o selecionado agora, então a base local do
  // merge é o snapshot que veio junto do conflito (ver pushSingleWorkspace em
  // GitHubStorageClient), nunca `collections`: misturar os dois aplicaria a
  // mescla certa no workspace errado.
  const handleWorkspacePushConflict = useCallback((
    workspaceName: string,
    localCollections: unknown[],
    localEnvironments: unknown[],
    rawRemoteCollections: unknown[],
    // A base DELE, não a do workspace aberto.
    base: NodeHashes | null,
  ) => {
    const imported = importData(rawRemoteCollections);
    const localTree = (localCollections as CollectionItem[]) ?? [];
    const { nodes, remote: remoteTree, base: reviewBase, links } =
      reviewInput(localTree, backfillExampleRequests(imported.collections ?? []), base);
    if (nodes.length === 0) return false;

    const names = new Map<string, string>();
    for (const c of [...localTree, ...remoteTree]) {
      if (c?.id) names.set(c.id, c.name);
    }

    setDiffNodes(nodes);
    setDiffNames(names);
    setDiffRemoteTree(remoteTree);
    setDiffTarget('collections');
    setDiffReviewScope('collections');
    setDiffBase(reviewBase);
    setDiffLinks(links);
    setDiffLocalOverride({ collections: localTree, environments: (localEnvironments as Environment[]) ?? [] });
    setPushWorkspaceAfterDiff(workspaceName);
    openReviewDialog();
    return true;
  }, [importData, setPushWorkspaceAfterDiff]);

  // Guarda o estado de antes de um pull/revisão — o "Desfazer" volta a ele.
  // Só o workspace aberto (é o que tem a árvore em memória).
  // Snapshot tirado ANTES de abrir uma revisão (antes de mesclar marcadores e
  // environments, que não esperam a revisão). O apply da revisão o usa em vez
  // de tirar outro — tirado no apply, o Desfazer já não voltava esses dois.
  const undoPrimedRef = useRef<typeof undoRef.current>(null);
  const takeUndoSnapshot = useCallback(async (workspaceName: string) => {
    if (workspaceName !== selectedWorkspaceRef.current) return;
    undoVoidedByPushRef.current = false;
    undoRef.current = {
      workspace: workspaceName,
      at: Date.now(),
      collections: collectionsRef.current,
      environments: environmentsRef.current,
      pending: readPendingPush(workspaceName),
      base: await loadSyncBase(workspaceName),
      remote: await currentSyncRemote(),
      synced: (await githubSyncRef.current?.snapshotSynced(workspaceName)) ?? {},
      markers: markersRef.current,
    };
  }, []);

  // Volta ao estado de antes do último pull/revisão — árvore, environments,
  // pendências, base e o registro de sincronizado. Os quatro juntos: voltar
  // só a árvore faria o próximo push "desfazer" no GitHub o que tinha vindo.
  const undoLastPull = useCallback(async (force = false) => {
    const snap = undoRef.current;
    const decision = undoDecision({
      snapshot: snap,
      voidedByPush: undoVoidedByPushRef.current,
      now: Date.now(),
      currentWorkspace: selectedWorkspaceRef.current,
      lastLocalEdit: lastLocalEditRef.current,
      force,
    });
    if (decision.kind === 'nothing') return;
    if (decision.kind === 'voided') {
      toast.error(syncText.undoAfterPush);
      return;
    }
    // Trocou de repositório/branch depois do pull: a base guardada é do outro.
    if (decision.kind === 'expired' || (snap && snap.remote !== (await currentSyncRemote()))) {
      undoRef.current = null;
      toast.error(syncText.undoExpired);
      return;
    }
    // Editou depois do pull: desfazer volta TUDO ao de antes dele, e essas
    // edições iriam junto, sem aviso. Pergunta antes.
    if (decision.kind === 'confirmEdits') {
      toast.warning(syncText.undoLosesEdits, {
        duration: 15000,
        action: { label: syncText.undoAnyway, onClick: () => void undoLastPull(true) },
      });
      return;
    }
    if (!snap) return;
    // Um sync por vez (lib/sync/syncLock): desfazer grava a árvore e a base
    // daqui, e no meio de um push um sobrescrevia o outro — o push aplicava
    // a mescla que montou antes, ou o Desfazer gravava a base antiga por
    // cima da que o push acabou de registrar. Ocupado: o Desfazer continua
    // valendo pra depois.
    const lock = acquireSyncLock('undo pull');
    if (!lock) {
      toast.error(SYNC_BUSY_MESSAGE);
      return;
    }
    try {
      undoRef.current = null;
      const workspace = snap.workspace;
      // Só no que vai mudar: sem mudança o efeito não roda, e a supressão
      // ligada engoliria a próxima edição.
      if (snap.collections !== collectionsRef.current) suppressPendingMarkRef.current = true;
      if (snap.environments !== environmentsRef.current) suppressEnvPendingMarkRef.current = true;
      collectionsRef.current = snap.collections;
      environmentsRef.current = snap.environments;
      setCollections(snap.collections);
      setEnvironments(snap.environments);
      await saveWorkspaceCollections(workspace, snap.collections);

      clearWorkspacePendingPush(workspace);
      if (snap.pending.collections.length) markCollectionsPendingPush(workspace, snap.pending.collections);
      if (snap.pending.environments.length) markEnvironmentsPendingPush(workspace, snap.pending.environments);
      if (snap.pending.requiresFullPush) markFullPushRequired(workspace);
      setPendingPush(readPendingPush(workspace));

      // Marcadores e a base deles também voltam (MARKER_BASE_PREFIX: o que o
      // pull gravou sai, e o do snapshot entra).
      markersRef.current = snap.markers;
      setMarkers(snap.markers);
      await saveWorkspaceMarkers(workspace, snap.markers);
      if (snap.base) await recordSyncBase(workspace, snap.base, [ENV_BASE_PREFIX, MARKER_BASE_PREFIX], 'all');
      else await clearSyncBase(workspace);
      await githubSyncRef.current?.restoreSynced(workspace, snap.synced);
      toast.success(syncText.undoDone);
    } finally {
      releaseSyncLock(lock);
    }
  }, [setEnvironments, syncText]);

  // Histórico de decisões de conflito (lib/sync/conflictHistory).
  const handleShowConflictHistory = useCallback(async () => {
    const t = syncText;
    const entries = await loadConflictHistory();
    setSyncList({
      title: t.historyTitle,
      subtitle: t.historySubtitle,
      sections: [{
        title: t.historyTitle,
        tone: 'neutral',
        items: entries.map(e => ({
          primary: e.item,
          secondary: [t.choiceLabels[e.choice], e.workspace, new Date(e.at).toLocaleString(), e.fields?.join(', ')]
            .filter(Boolean)
            .join(' · '),
        })),
        emptyText: t.historyEmpty,
      }],
    });
  }, [syncText]);

  // "Quem mudou este item?": percorre os últimos commits do arquivo da
  // collection e compara o item versão a versão — o primeiro commit em que
  // ele difere da versão anterior é quem mexeu por último.
  const handleWhoChangedItem = useCallback(async (rootId: string, nodeId: string) => {
    const workspaceName = pushWorkspaceAfterDiff ?? selectedWorkspaceRef.current;
    const limit = 15;
    const history = await githubSyncRef.current?.fileHistoryOf(workspaceName, rootId, limit);
    if (!history) return null;
    const { commits, read } = history;
    // undefined = não deu pra ler aquela versão; null = o item não existia nela.
    const nodeAt = async (sha: string): Promise<CollectionItem | null | undefined> => {
      const raw = await read(sha);
      if (!raw) return undefined;
      const tree = backfillExampleRequests(importData(Array.isArray(raw) ? raw : [raw]).collections ?? []);
      return findNodeById(tree, nodeId) ?? null;
    };
    const asChange = (index: number, kind: ItemChange['kind'], fields: string[]): ItemChange => ({
      authorName: commits[index].authorName,
      date: commits[index].date,
      message: commits[index].message,
      kind,
      fields,
    });

    let newer = commits.length ? await nodeAt(commits[0].sha) : undefined;
    for (let i = 0; i < commits.length; i++) {
      const isOldest = i + 1 >= commits.length;
      // Sem commit mais antigo na lista: se ela não encheu, o arquivo nasceu aqui.
      const older = isOldest ? (commits.length < limit ? null : undefined) : await nodeAt(commits[i + 1].sha);
      if (newer !== undefined && older !== undefined) {
        if (newer && !older) return { change: asChange(i, 'created', []), searched: commits.length };
        if (!newer && older) return { change: asChange(i, 'deleted', []), searched: commits.length };
        if (newer && older) {
          const fields = fieldDiffs(newer, older).map(f => f.field);
          if (fields.length > 0) return { change: asChange(i, 'changed', fields), searched: commits.length };
        }
      }
      newer = older;
    }
    return { change: null, searched: commits.length };
  }, [importData, pushWorkspaceAfterDiff]);

  // Aviso antecipado de conflito (aviso em segundo plano do GitHubSync): o
  // mesmo merge do push/pull, só que SEM aplicar nada — devolve os itens que
  // mudaram dos dois lados. Só pro workspace aberto (é o que tem a árvore
  // daqui em memória).
  // O merge de teste do push/pull SEM aplicar nada, sobre o GitHub de agora
  // lido em modo prévia (peek) — o que o aviso em segundo plano e a Central
  // de Sincronização mostram. Só pro workspace aberto (é o que tem a árvore
  // daqui em memória). `null` = não deu pra ler o GitHub inteiro.
  const peekSyncMerge = useCallback(async (workspaceName: string) => {
    if (workspaceName !== selectedWorkspaceRef.current) return null;
    // peek: o aviso roda sozinho, até com uma revisão aberta — se marcasse
    // a versão como lida, a revisão registraria como sincronizado o que
    // ninguém viu, e o push que a segue passaria por cima.
    const remoteKey = await currentSyncRemote();
    const remote = await githubSyncRef.current?.fetchWorkspace(workspaceName, undefined, undefined, { peek: true });
    if (!remote) return null;
    // failedReason só vem quando a senha não abre os arquivos: "tente de novo" não ajuda.
    if (remote.failedPaths.length > 0) throw remote.failedReason ? new SyncSetupError(syncText.scWrongPassphrase) : new Error(syncText.scReadFailed);
    const remoteTree = backfillExampleRequests(importData(remote.collections).collections ?? []);
    // Base de outro GitHub: a prévia mostra o que o push faria (sem gravar nada).
    const sameRemote = await isBaseFromRemote(workspaceName, remote);
    const base = sameRemote ? await loadSyncBase(workspaceName) : null;
    const othersPending = !sameRemote || (!base && (await syncRemoteChanged(workspaceName)));
    const result = rebaseCollections(
      collectionsRef.current,
      remoteTree,
      base,
      new Set(othersPending ? collectionsRef.current.map(c => c.id) : readPendingPush(workspaceName).collections)
    );
    const byId = new Map(result.nodes.map(n => [n.id, n]));
    // O que mudou nas variáveis de environment (só os nomes: valor costuma
    // ser token) — pro aviso dizer isso também.
    const remoteEnvs = importData(remote.environments).environments ?? [];
    const envResult = rebaseEnvironments(environmentsRef.current, remoteEnvs, base);
    // A versão da última sincronização das collections com item mudado —
    // é ela que deixa a "Ver diferença" do aviso mostrar QUEM mudou cada
    // trecho (três painéis). Uma leitura por collection, guardada por sha
    // (syncedVersionOf); sem ela a visão fica de duas vias.
    const touchedRoots = [
      ...new Set([...result.incomingDetails, ...result.conflictDetails, ...result.outgoingDetails].map(d => byId.get(d.id)?.rootId).filter(Boolean)),
    ] as string[];
    const baseRoots = new Map<string, CollectionItem | null>();
    await Promise.all(
      touchedRoots.map(async rootId => {
        try {
          const raw = await githubSyncRef.current?.syncedVersionOf(workspaceName, rootId);
          const tree = raw ? backfillExampleRequests(importData(Array.isArray(raw) ? raw : [raw]).collections ?? []) : [];
          baseRoots.set(rootId, tree.find(c => c.id === rootId) ?? (tree.length === 1 ? tree[0] : null));
        } catch {
          baseRoots.set(rootId, null);
        }
      })
    );
    const baseItemOf = (node: DiffNode): CollectionItem | null | undefined => {
      const root = baseRoots.get(node.rootId);
      return root ? findNodeById([root], node.id) ?? null : undefined;
    };
    // O catálogo de marcadores não entra no merge das collections: o que
    // receber mudaria aqui (o mesmo mergeCatalogs do pull, sem aplicar).
    const markers = markerChangesFromRemote(markersRef.current, remote.markers ?? null, base);
    // Existe lá e não deu pra ler: o push também o deixa de fora.
    const markersKnown = !!remote.markers || remote.markersMissing;
    const markersOutgoing = markersKnown ? markerChangesToSend(markersRef.current, remote.markers, base) : undefined;
    // shas/idsByPath/wsRemotePath: pro "Descartar" marcar como sincronizado
    // exatamente o que ele acabou de igualar (ver markDiscardedSynced) — a
    // prévia nunca entra em lastFetched (de propósito, ver fetchRemoteWorkspace),
    // então quem descarta tem que levar essa versão consigo.
    return {
      result, envResult, baseItemOf, markers, markersOutgoing, remoteKey, remoteTree, remoteEnvs, remoteMarkers: markersKnown ? remote.markers ?? [] : null,
      wsRemotePath: workspaceRemotePath(workspaceName), shas: remote.shas, idsByPath: remote.idsByPath,
    };
  }, [importData, syncText]);

  const handleConflictPreview = useCallback(async (workspaceName: string, changedRootIds: string[] = []) => {
    const merge = await peekSyncMerge(workspaceName);
    if (!merge) return null;
    const { result, envResult, baseItemOf } = merge;
    const byId = new Map(result.nodes.map(n => [n.id, n]));
    // O que a Central mostra no ⚠ da barra, sem precisar abri-la.
    setKnownConflicts(workspaceName, result.conflicts.length);
    // A prévia do aviso: quais itens vieram do GitHub e, de cada um, o
    // valor daqui, o de lá e o da última sincronização (lib/sync/remoteChangeAlert).
    const preview = buildRemoteChangePreview(result, envResult.incomingNames, baseItemOf);
    // Nada a trazer (a mudança já está aqui: push seu de outra máquina, pull
    // anterior): o aviso mostra o que o último commit de cada collection
    // mudou, pra "Ver diferença" sempre ter o que abrir.
    if (preview.items.length === 0 && changedRootIds.length > 0) {
      const toTree = (raw: unknown) =>
        backfillExampleRequests(importData(Array.isArray(raw) ? raw : [raw]).collections ?? []);
      const perRoot = await Promise.all(
        changedRootIds.slice(0, 5).map(async rootId => {
          try {
            const history = await githubSyncRef.current?.fileHistoryOf(workspaceName, rootId, 2);
            if (!history?.commits.length) return [];
            const [newerRaw, olderRaw] = await Promise.all([
              history.read(history.commits[0].sha),
              history.commits[1] ? history.read(history.commits[1].sha) : Promise.resolve(null),
            ]);
            if (!newerRaw) return [];
            // Sem commit anterior o arquivo nasceu nesse; sem conseguir ler, idem.
            return commitChangeItems(olderRaw ? toTree(olderRaw) : null, toTree(newerRaw), collectionsRef.current);
          } catch {
            return [];
          }
        })
      );
      const items = perRoot.flat();
      if (items.length > 0) Object.assign(preview, { items, fromCommit: true });
    }
    return {
      conflicts: result.conflicts.map(id => {
        const node = byId.get(id);
        return node ? node.path.slice(-2).join(' / ') : id;
      }),
      incoming: result.incoming + result.fieldMerged,
      preview,
    };
  }, [importData, peekSyncMerge]);

  // Central de Sincronização: as três listas (receber, enviar, conflitos)
  // do mesmo merge de teste (lib/sync/syncOverview). Lança quando não deu
  // pra ler o GitHub — a Central mostra o erro em vez de "nada a fazer".
  const handleSyncOverview = useCallback(async (): Promise<SyncOverview> => {
    const workspace = selectedWorkspaceRef.current;
    const merge = await peekSyncMerge(workspace);
    if (!merge) throw new Error(syncText.scReadFailed);
    setKnownConflicts(workspace, merge.result.conflicts.length);
    // O que a Central acabou de ler do GitHub: é contra isto que o
    // "Descartar" volta um item (sem ler de novo).
    lastSyncPeekRef.current = {
      workspace, remote: merge.remoteKey, remoteTree: merge.remoteTree, remoteEnvs: merge.remoteEnvs, remoteMarkers: merge.remoteMarkers,
      wsRemotePath: merge.wsRemotePath, shas: merge.shas, idsByPath: merge.idsByPath,
    };
    const overview = withContentPreviews(
      buildSyncOverview(merge.result, merge.envResult, merge.baseItemOf, merge.markers, merge.markersOutgoing),
      collectionsRef.current,
      merge.result.remote
    );
    // "Não sincronizado" aceso sem nada a enviar (marcado antes de os tokens
    // de sessão ficarem de fora, ou por uma edição que já subiu por outro
    // caminho): a Central acabou de confirmar com o GitHub, então apaga.
    // Antes ele ficava aceso, e o "Só enviar" desabilitado não o zerava.
    const pendingEnvIds = new Set(readPendingPush(workspace).environments);
    const sendingEnvs = new Set([...overview.envOutgoing, ...overview.envKeptMine].map(name => name.split(' › ')[0]));
    for (const env of environmentsRef.current) {
      if (env.isDirty && !pendingEnvIds.has(env.id) && !sendingEnvs.has(env.name)) markEnvironmentSynced(env.id);
    }
    return overview;
  }, [peekSyncMerge, syncText, markEnvironmentSynced]);

  // Descartada a última exclusão, nada mais falta apagar no GitHub: o "para
  // enviar" que ela acendeu sai.
  const settleDiscardedDeletion = useCallback(async (workspace: string) => {
    const base = readPendingPush(workspace).requiresFullPush ? await loadSyncBase(workspace) : null;
    if (base && !pendingSinceBase(base, collectionsRef.current, environmentsRef.current).deleted) clearFullPushRequired(workspace);
    setPendingPush(readPendingPush(workspace));
  }, []);

  // "Descartar" da Central: o item (ou a variável) daqui volta a ser o do
  // GitHub — o que a Central acabou de ler. Nada é enviado. Com "Desfazer"
  // (o mesmo snapshot do pull: árvore, environments, pendência e base).
  const handleSyncDiscard = useCallback(async (target: { itemId?: string; envName?: string; label: string }): Promise<SyncActionResult> => {
    const workspace = selectedWorkspaceRef.current;
    const peek = lastSyncPeekRef.current;
    const failed = (message: string): SyncActionResult => ({ result: 'failed', messages: [{ type: 'error', message }] });
    if (!peek || peek.workspace !== workspace || peek.remote !== (await currentSyncRemote())) return failed(syncText.scDiscardStale);
    // Um sync por vez (lib/sync/syncLock): descartar grava a árvore (ou os
    // environments) daqui, e no meio de um push começado fora da Central —
    // que não desativa os botões dela — o push aplicava a mescla que montou
    // antes, e o descarte se perdia sem aviso.
    const lock = acquireSyncLock('discard');
    if (!lock) return failed(SYNC_BUSY_MESSAGE);
    try {
      // Sem a pasta, tudo parece criado aqui: descartar apagaria o que só mudou de nome lá.
      if (await stopIfRenamedOnGitHub(workspace, { collectionPaths: Object.keys(peek.shas), envPaths: [] })) return failed(syncText.scDiscardStale);
      // Antes de gravar a base abaixo: a de outro repositório não pode passar por deste.
      await forgetBaseOfOtherRemote(workspace, { collectionPaths: Object.keys(peek.shas), envPaths: [] });
      await takeUndoSnapshot(workspace);
      const undo = { label: syncText.undo, run: () => void undoLastPull() };
      const fetched = { wsRemotePath: peek.wsRemotePath, shas: peek.shas, idsByPath: peek.idsByPath };

      if (target.envName) {
        const next = discardEnvironmentChange(environmentsRef.current, peek.remoteEnvs, target.envName);
        if (next === environmentsRef.current) return failed(syncText.scDiscardNothing(target.label));
        const envName = target.envName.split(' › ')[0];
        // Pelo id: descartar o nome novo devolve o antigo.
        const before = environmentsRef.current.find(e => e.name === envName);
        const env = next.find(e => (before ? e.id === before.id : e.name === envName));
        const theirs = peek.remoteEnvs.find(e => e.id === env?.id) ?? peek.remoteEnvs.find(e => e.name === envName);
        suppressEnvPendingMarkRef.current = true;
        environmentsRef.current = next;
        setEnvironments(next);
        // Pendência dos environments: só o que ainda difere do GitHub.
        if (env) {
          if (envPendingAfterDiscard(env, theirs) === 'mark') markEnvironmentsPendingPush(workspace, [env.id]);
          else {
            clearEnvironmentsPendingPush(workspace, [env.id]);
            markEnvironmentSynced(env.id);
          }
        } else if (before) clearEnvironmentsPendingPush(workspace, [before.id]);
        // O que ficou igual ao GitHub vira base: com a antiga, o valor de lá
        // parecia mudança SUA, e a próxima do colega era desfeita no push.
        await recordAdoptedBase(workspace, adoptedRemoteEnvBase(next, peek.remoteEnvs, await loadSyncBase(workspace)));
        await settleDiscardedDeletion(workspace);
        // Sem nada mais a receber, o arquivo conta como visto, e o "↓N mudou
        // no GitHub" (e o aviso) deixa de contá-lo.
        const seen = environmentsSeenAfterDiscard(next, peek.remoteEnvs, await loadSyncBase(workspace), env?.name ?? envName);
        if (seen) await githubSyncRef.current?.markDiscardedSynced(seen, fetched);
        return { result: 'done', messages: [{ type: 'success', message: syncText.scDiscarded(target.label), action: undo }] };
      }

      const base = await loadSyncBase(workspace);
      const aligned = alignIds(collectionsRef.current, peek.remoteTree, base);
      const { tree, action } = discardLocalChange(collectionsRef.current, aligned.remote, target.itemId!);
      if (action === 'none') return failed(syncText.scDiscardNothing(target.label));
      const rootOf = (forest: CollectionItem[]) =>
        forest.find(c => c.id === target.itemId || !!findNodeById([c], target.itemId!));
      const rootId = (rootOf(collectionsRef.current) ?? rootOf(aligned.remote))?.id;

      suppressPendingMarkRef.current = true;
      collectionsRef.current = tree;
      setCollections(tree);
      await adoptArrivingMarkers(workspace, tree, markersRef.current, peek.remoteMarkers ?? null, base);
      await saveWorkspaceCollections(workspace, tree);
      // O que ficou igual ao GitHub vira base (mesma razão do environment acima).
      await recordAdoptedBase(workspace, alignedBaseUpdate(adoptedRemoteBase(tree, aligned.remote, aligned.base), aligned.links, base));
      // Pendência da collection: continua só se ainda sobrar diferença nela.
      if (rootId) {
        const pending = pendingAfterDiscard(tree, aligned.remote, rootId);
        if (pending === 'mark') markCollectionsPendingPush(workspace, [rootId]);
        else if (pending === 'clear') clearCollectionsPendingPush(workspace, [rootId]);
        await settleDiscardedDeletion(workspace);
        const waiting = new Set(readPendingPush(workspace).collections);
        if (!collectionStillIncoming(tree, peek.remoteTree, await loadSyncBase(workspace), waiting, rootId)) {
          await githubSyncRef.current?.markDiscardedSynced({ rootIds: [rootId] }, fetched);
        }
      }
      return { result: 'done', messages: [{ type: 'success', message: syncText.scDiscarded(target.label), action: undo }] };
    } finally {
      releaseSyncLock(lock);
    }
  }, [setEnvironments, markEnvironmentSynced, takeUndoSnapshot, undoLastPull, adoptArrivingMarkers, settleDiscardedDeletion, stopIfRenamedOnGitHub, syncText]);

  // "Descartar tudo" da Central: o workspace fica igual ao GitHub que ela
  // acabou de ler — nada do que iria no commit sobra. Nada é enviado, e o
  // "Desfazer" é o mesmo do descarte de um item.
  const handleSyncDiscardAll = useCallback(async (): Promise<SyncActionResult> => {
    const workspace = selectedWorkspaceRef.current;
    const peek = lastSyncPeekRef.current;
    const failed = (message: string): SyncActionResult => ({ result: 'failed', messages: [{ type: 'error', message }] });
    // Trocou de repositório ou branch com a Central aberta: o que ela leu é do outro.
    if (!peek || peek.workspace !== workspace || peek.remote !== (await currentSyncRemote())) return failed(syncText.scDiscardStale);
    // Workspace que nunca subiu: "igual ao GitHub" seria apagar tudo.
    if (peek.remoteTree.length === 0) return failed(syncText.scDiscardEverythingEmpty);
    const lock = acquireSyncLock('discard');
    if (!lock) return failed(SYNC_BUSY_MESSAGE);
    try {
      // Como no descarte de um item: a base de outro repositório não pode passar por deste.
      await forgetBaseOfOtherRemote(workspace, { collectionPaths: Object.keys(peek.shas), envPaths: [] });
      await takeUndoSnapshot(workspace);
      // Os marcadores que os itens de lá usam (união, como no pull).
      if (peek.remoteMarkers) await handlePullMarkers(workspace, peek.remoteMarkers);
      // Casados só pelo nome: o daqui adota o id de lá, e o ativo continua ativo.
      await adoptRemoteEnvIdsHere(workspace, peek.remoteEnvs);
      // Trocou de workspace nessas esperas: a árvore aberta já é de outro.
      if (selectedWorkspaceRef.current !== workspace) return failed(syncText.scDiscardStale);

      const next = discardEverything(
        { collections: collectionsRef.current, environments: environmentsRef.current },
        { collections: peek.remoteTree, environments: peek.remoteEnvs }
      );
      suppressPendingMarkRef.current = true;
      suppressEnvPendingMarkRef.current = true;
      collectionsRef.current = next.collections;
      environmentsRef.current = next.environments;
      setCollections(next.collections);
      setEnvironments(next.environments);
      // Junto com a árvore: a união acima mantinha o que você mudou no catálogo.
      if (peek.remoteMarkers) {
        markersRef.current = peek.remoteMarkers;
        setMarkers(peek.remoteMarkers);
      }
      clearWorkspacePendingPush(workspace);
      setPendingPush(readPendingPush(workspace));
      setKnownConflicts(workspace, 0);
      await saveWorkspaceCollections(workspace, next.collections);
      await saveWorkspaceEnvironments(workspace, next.environments);
      if (peek.remoteMarkers) await saveWorkspaceMarkers(workspace, peek.remoteMarkers);
      // Local = GitHub: vira a base. Com a antiga, o que veio junto pareceria
      // mudança sua, e a próxima do colega ali viraria conflito falso.
      await recordSyncBase(
        workspace,
        { ...nodeHashes(peek.remoteTree), ...environmentHashes(peek.remoteEnvs) },
        [ENV_BASE_PREFIX],
        'all'
      );
      // Workspace inteiro igual ao GitHub lido agora: zera o "↓N mudou no
      // GitHub" (ver os dois chamados equivalentes em handleSyncDiscard).
      const fetched = { wsRemotePath: peek.wsRemotePath, shas: peek.shas, idsByPath: peek.idsByPath };
      await githubSyncRef.current?.markDiscardedSynced('collections', fetched);
      await githubSyncRef.current?.markDiscardedSynced('environments', fetched);
      const undo = { label: syncText.undo, run: () => void undoLastPull() };
      return { result: 'done', messages: [{ type: 'success', message: syncText.scDiscardedEverything, action: undo }] };
    } finally {
      releaseSyncLock(lock);
    }
  }, [setEnvironments, handlePullMarkers, adoptRemoteEnvIdsHere, takeUndoSnapshot, undoLastPull, syncText]);

  // "Abrir" da Central: a request (ou o example) numa aba. A Central continua
  // aberta — ela não trava o app (modal={false}), e dá pra movê-la pra ver a
  // aba e voltar pra lista sem esperar o GitHub de novo.
  const handleSyncOpenItem = useCallback((itemId: string) => {
    const item = findNodeById(collectionsRef.current, itemId);
    if (!item || (item.type !== 'request' && item.type !== 'example')) return;
    handleRequestSelect(item);
  }, [handleRequestSelect]);

  // Atalhos pra Central: a collection da árvore (filtrada na raiz dela), o
  // environment e o workspace do menu (abre nele, trocando se preciso).
  const handleOpenSyncFor = useCallback((item: CollectionItem, tab?: SyncCenterTab) => {
    const root = collectionsRef.current.find(c => c.id === item.id || !!findNodeById([c], item.id));
    if (!root) {
      openSyncCenter({ tab });
      return;
    }
    if (root.id === item.id) {
      openSyncCenter({ tab, filter: { rootId: root.id, label: root.name } });
      return;
    }
    // Pasta ou request: a Central recorta nela (pelo id e pelo caminho de
    // nomes, que pega também o que é novo lá dentro).
    openSyncCenter({
      tab,
      filter: { rootId: root.id, itemId: item.id, pathPrefix: namePathTo(root, item.id) ?? undefined, label: item.name },
    });
  }, []);
  // "Enviar esta pasta/request…" da árvore: a Central filtrada no item, na
  // aba "Para enviar" — o envio parcial passa pelo mesmo lugar que o resto,
  // com o resultado (e o erro) aparecendo lá. Antes enviava direto, e o
  // resultado ia pro painel do GitHub, que quase nunca está aberto.
  const handleOpenSyncToSend = useCallback((item: CollectionItem) => {
    handleOpenSyncFor(item, 'outgoing');
  }, [handleOpenSyncFor]);
  const handleOpenSyncForEnvironment = useCallback((env: Environment) => {
    openSyncCenter({ tab: env.isDirty ? 'outgoing' : undefined, filter: { environmentName: env.name, label: env.name } });
  }, []);
  const handleSyncWorkspace = useCallback(async (path: string) => {
    if (path !== selectedWorkspaceRef.current) await handleSelectWorkspace(path);
    // A troca falhou (o handleSelectWorkspace já avisou por toast): abrir a
    // Central agora mostraria — e sincronizaria — o workspace ERRADO, o que
    // continuou aberto, sem nada dizendo isso.
    if (selectedWorkspaceRef.current !== path) return;
    openSyncCenter();
  }, [handleSelectWorkspace]);

  // Quem mexeu por último na collection (pra "Recebidos") — o mesmo da revisão.
  const handleSyncCenterLastChange = useCallback(
    (rootId: string) => githubSyncRef.current?.lastChangeOf(selectedWorkspaceRef.current, rootId) ?? Promise.resolve(null),
    []
  );

  // Abre a revisão de environments com um diff já calculado.
  const openEnvironmentReview = useCallback((
    nodes: DiffNode[],
    remoteEnvs: Environment[],
    // O que começa em "Mine" — ver envKeepMineIds. Ausente (restaurar um
    // commit): a escolha é toda de quem está restaurando.
    keepMine: ReadonlySet<string> | null = null
  ) => {
    const names = new Map<string, string>();
    for (const e of [...environments, ...remoteEnvs]) names.set(e.id, e.name);

    setDiffEnvKeepMine(keepMine);
    setDiffNodes(nodes);
    setDiffNames(names);
    setDiffRemoteEnvs(remoteEnvs);
    setDiffTarget('environments');
    setDiffReviewScope('environments');
    // Environments não entram na base: lá a identidade é a key da
    // variável, não um id de nó.
    setDiffBase(null);
    openReviewDialog();
  }, [environments]);

  /**
   * O botão Pull do painel de sync: traz o workspace ATUAL passando pela
   * revisão, em vez de substituir tudo de uma vez.
   *
   * Antes o Pull baixava todos os workspaces do repositório e trocava o
   * local inteiro, sem mescla — enquanto o Push, ao lado, só enviava o
   * workspace atual. Agora os dois falam do mesmo workspace, e o "trocar
   * tudo" virou uma ação separada e explícita no painel.
   *
   * Collections primeiro, environments depois (são telas diferentes). O
   * catálogo de marcadores é mesclado direto, por união, como no pull de
   * uma collection — não há o que decidir ali.
   */
  const handlePullWorkspaceWithReview = useCallback(async () => {
    if (pullingCollectionRef.current) return;
    // Um sync por vez (lib/sync/syncLock): um pull no meio de um push
    // aplicava aqui a árvore dele por cima da que o push tinha mesclado.
    // Com outro rodando, espera a vez (a fila da trava).
    pullingCollectionRef.current = true;
    const lock = await waitForSyncTurn('pull');
    if (!lock) {
      pullingCollectionRef.current = false;
      toast.info(SYNC_BUSY_MESSAGE);
      reportSyncStatus('error', SYNC_BUSY_MESSAGE);
      return;
    }

    const workspace = selectedWorkspaceRef.current;
    try {
      const remote = await githubSyncRef.current?.fetchWorkspace(
        workspace,
        undefined,
        `Checking "${workspace}" on GitHub...`
      );
      if (!remote) return;

      if (await stopIfRenamedOnGitHub(workspace, remote)) return;
      if (remote.collectionPaths.length === 0 && remote.envPaths.length === 0) {
        toast.info(`"${workspace}" isn't on GitHub yet — push it first.`);
        reportSyncStatus('info', `"${workspace}" isn't on GitHub yet — push it first.`);
        return;
      }
      // Algum arquivo não baixou: sem ele, a collection (ou o environment)
      // pareceria "apagado no GitHub" — tanto pra mescla automática quanto
      // pro "Safe defaults" da revisão, que apagaria daqui. Não aplica nada.
      if (remote.failedPaths.length > 0) {
        const description = `${remote.failedPaths.length} file(s) could not be read from GitHub: ${remote.failedPaths
          .map(p => p.split('/').pop())
          .join(', ')}. ${remote.failedReason ?? 'Try again.'}`;
        toast.error('Pull cancelled — nothing was changed here', { description });
        reportSyncStatus('error', `Pull cancelled — nothing was changed here. ${description}`, settingsAction(!!remote.failedReason));
        return;
      }

      // "Cancelar" da Central: leu, mas nada foi aplicado ainda.
      if (isSyncCancelRequested()) {
        reportSyncStatus('error', SYNC_CANCELLED_MESSAGE);
        return;
      }
      const remoteEnvs = importData(remote.environments).environments ?? [];
      // Antes de casar os environments, que grava na base (como no push).
      await forgetBaseOfOtherRemote(workspace, remote);
      // Casados só pelo nome: o daqui adota o id de lá antes da revisão.
      await adoptRemoteEnvIdsHere(workspace, remoteEnvs);

      // Arquivo antigo de uma renomeação ainda no GitHub (mesmo id de outro):
      // a leitura usou o mais novo. Diz isso, em vez de calar.
      if (remote.supersededPaths?.length) {
        const names = remote.supersededPaths.map(p => p.split('/').pop()).join(', ');
        const note = `GitHub still has old file(s) left from a rename: ${names}. The newest version was used; your next push removes the old file(s).`;
        toast.info(note, { duration: 12000 });
        reportSyncStatus('info', note);
      }

      // Estado de antes — pro "Desfazer" do toast no fim. ANTES dos
      // marcadores: mesclados primeiro, o Desfazer não os voltava.
      await takeUndoSnapshot(workspace);
      // Quantos marcadores o merge do catálogo muda aqui — calculado antes de
      // aplicar, pra mensagem dizer que algo chegou mesmo quando é só isso.
      const markerChanges = remote.markers
        ? markerChangeCount(markerChangesFromRemote(markersRef.current, remote.markers, await loadSyncBase(workspace)))
        : 0;
      if (remote.markers) await handlePullMarkers(workspace, remote.markers);

      // Mesma mescla do push (lib/sync/rebase + envMerge): o que mudou só no
      // GitHub entra sozinho, o que é seu fica, e a revisão só abre se
      // sobrar conflito de verdade — já filtrada nele.
      const remoteTree = backfillExampleRequests(importData(remote.collections).collections ?? []);
      const base = await loadSyncBase(workspace);
      // Último ponto seguro do pull: daqui em diante a mescla é aplicada.
      if (isSyncCancelRequested()) {
        reportSyncStatus('error', SYNC_CANCELLED_MESSAGE);
        return;
      }
      const result = rebaseCollections(
        collectionsRef.current,
        remoteTree,
        base,
        new Set(readPendingPush(workspace).collections)
      );
      const envResult = rebaseEnvironments(environmentsRef.current, remoteEnvs, base);

      // Environments nunca perguntam (envMerge): aplica e registra o GitHub
      // visto como base deles.
      if (envResult.incoming > 0) {
        suppressEnvPendingMarkRef.current = true;
        environmentsRef.current = envResult.merged;
        setEnvironments(envResult.merged);
      }
      void recordSyncBase(workspace, environmentHashes(remoteEnvs), [ENV_BASE_PREFIX]);

      if (result.conflicts.length > 0) {
        // O apply da revisão usa o snapshot de antes dos marcadores e dos
        // environments que acabaram de entrar.
        undoPrimedRef.current = undoRef.current;
        await githubSyncRef.current?.markReviewed(workspace, 'environments').catch(() => undefined);
        setDiffConflictsOnly(true);
        handleCompareRemote(workspace, remote.collections, base);
        return;
      }

      // Aplica JÁ, sem espera no meio: a mescla foi calculada sobre a árvore
      // de agora (collectionsRef), e um await aqui deixaria uma edição feita
      // nesse intervalo ser trocada pela mescla.
      const incoming = result.incoming + result.fieldMerged;
      if (incoming > 0) {
        suppressPendingMarkRef.current = true;
        collectionsRef.current = result.merged;
        setCollections(result.merged);
      }
      await githubSyncRef.current?.markReviewed(workspace, 'environments').catch(() => undefined);
      if (incoming > 0) await saveWorkspaceCollections(workspace, result.merged);

      // O que ainda difere do GitHub é seu e continua esperando push; o
      // resto deixa de estar pendente. A exclusão pendente (requiresFullPush)
      // não tem id pra reaparecer na comparação, então é preservada.
      const hadRemovals = readPendingPush(workspace).requiresFullPush;
      clearCollectionsPendingPush(workspace, [...new Set([...result.merged, ...remoteTree].map(c => c.id))]);
      const still = compareWorkspaces(result.merged, result.remote);
      const stillIds = [...still.modified, ...still.onlyLocal];
      if (stillIds.length > 0) markCollectionsPendingPush(workspace, stillIds);
      if (hadRemovals) markFullPushRequired(workspace);
      setPendingPush(readPendingPush(workspace));

      // O GitHub que acabou de ser visto vira a base (mesma regra da revisão),
      // substituindo a anterior — o que sumiu de lá sai da base.
      void recordSyncBase(workspace, { ...nodeHashes(result.remote), ...result.links }, [], 'all');
      await githubSyncRef.current?.markReviewed(workspace, 'collections').catch(() => undefined);

      const total = incoming + envResult.incoming;
      const yours = result.outgoing + envResult.keptMine;
      const waiting = yours > 0 ? 'Your own changes were kept and are waiting to be pushed.' : undefined;
      if (total === 0) {
        // Nada mudou: nada a desfazer. Marcadores que chegaram contam.
        if (markerChanges === 0) undoRef.current = null;
        const upToDate = markerChanges > 0
          ? `"${workspace}" is up to date with GitHub — ${markerChanges} marker change(s) came in.`
          : `"${workspace}" is up to date with GitHub.`;
        toast.success(upToDate, { description: waiting });
        reportSyncStatus('success', waiting ? `${upToDate} ${waiting}` : upToDate);
      } else {
        const sections = mergeReportSections(result, envResult, true);
        reportSyncStatus('success', `Pulled ${total} change(s) from GitHub into "${workspace}".${waiting ? ` ${waiting}` : ''}`, {
          label: syncText.undo,
          run: () => void undoLastPull(),
        });
        toast.success(`Pulled ${total} change(s) from GitHub into "${workspace}".`, {
          description: waiting,
          duration: 15000,
          action: { label: syncText.reportDetails, onClick: () => setSyncList({ title: syncText.reportTitle(workspace), sections }) },
          cancel: { label: syncText.undo, onClick: () => void undoLastPull() },
        });
      }
    } catch (e) {
      toast.error('Could not read GitHub', { description: (e as Error)?.message ?? String(e) });
      reportSyncStatus('error', `Could not read GitHub: ${(e as Error)?.message ?? String(e)}`, settingsAction(e instanceof SyncSetupError));
    } finally {
      pullingCollectionRef.current = false;
      releaseSyncLock(lock);
    }
  }, [environments, importData, adoptRemoteEnvIdsHere, handleCompareRemote, handlePullMarkers, openEnvironmentReview, setEnvironments, takeUndoSnapshot, mergeReportSections, undoLastPull, stopIfRenamedOnGitHub, syncText]);

  // Envia UM environment, com o mesmo merge por variável do push do
  // workspace (lib/sync/envMerge) — o "Só enviar" da Central aberta a partir
  // de um environment. Sem isto o botão mandava o workspace inteiro, com as
  // collections pela metade junto; antes da Central, o "Save environment"
  // mandava só ele. 3 tentativas: alguém pode enviar entre a leitura e o commit.
  const handlePushEnvironmentOnly = useCallback(async (env: Environment) => {
    // O push num fluxo só (runPush): lê, mescla variável a variável, grava.
    await runPushRef.current?.({ workspace: selectedWorkspaceRef.current, scope: { kind: 'environment', envId: env.id }, mode: 'normal' });
  }, []);

  // Ações da Central de Sincronização — os MESMOS caminhos de sempre, sem
  // sync novo:
  //   receive / resolve → o pull com merge (handlePullWorkspaceWithReview):
  //                       o que é só de lá entra, conflito abre a revisão;
  //   send              → o push (handlePushEverything), que também mescla o
  //                       que veio de lá antes de enviar. Com a Central
  //                       filtrada, só aquela collection ou aquele environment;
  //   all               → receber e, se não parou em conflito nem em erro e
  //                       há o que enviar, enviar.
  // O que o push e o pull disseram no caminho volta em `messages`: com a
  // Central aberta, o painel do GitHub está fechado e o resultado sumia.
  const runSyncAction = useCallback(async (
    action: SyncAction,
    scope: SyncActionScope = {},
    // O que a Central contou em "Para enviar" (o merge de teste). A pendência
    // marcada nem sempre o acompanha — e "Sincronizar tudo" pulava o envio
    // com a Central mostrando ↑N.
    hint: { outgoing?: boolean; message?: string } = {}
  ): Promise<SyncActionResult> => {
    const workspace = selectedWorkspaceRef.current;
    const message = hint.message?.trim();
    commitMessageRef.current = message ? { workspace, message } : null;
    reviewRequestedRef.current = false;
    resetSyncCancel();
    const capture = captureSyncStatus();
    setSyncCenterBusy(true);
    let review = false;
    let reviewedOnReceive = false;
    try {
      // "Receber só este" (escopo de UM item, de uma linha da Central):
      // só ele, sem o pull do workspace inteiro.
      const receiveOne = action === 'receive' && !!(scope.itemId || scope.rootId);
      if (receiveOne) {
        const id = (scope.itemId ?? scope.rootId)!;
        // Pelo ref: o handleReceiveItem é declarado mais abaixo.
        await receiveItemRef.current?.(id, scope.label ?? id);
        review = reviewRequestedRef.current;
        reviewedOnReceive = review;
      } else if (action === 'receive' || action === 'resolve' || action === 'all') {
        await handlePullWorkspaceWithReview();
        review = reviewRequestedRef.current;
        reviewedOnReceive = review;
      }
      // Cancelado no receber: o envio de "tudo" nem começa.
      if (!review && !isSyncCancelRequested() && (action === 'send' || action === 'all')) {
        // Envio com escopo (Central filtrada, ou o "Enviar" de uma linha): só
        // aquele item — collection, pasta, request ou environment.
        const scoped = action === 'send' && !!(scope.environmentName || scope.itemId || scope.rootId);
        const env = scoped && scope.environmentName
          ? environmentsRef.current.find(e => e.name === scope.environmentName)
          : undefined;
        const targetId = scope.itemId ?? scope.rootId;
        const item = scoped && !scope.environmentName && targetId
          ? findNodeById(collectionsRef.current, targetId)
          : undefined;
        const receiveFailed = action === 'all' && capture.peek().some(m => m.type === 'error');
        const pickedEnvs = (scope.environmentNames ?? []).map(name => environmentsRef.current.find(e => e.name === name));
        if (action === 'send' && scope.picks) {
          if (pickedEnvs.every(e => !!e)) {
            await runPushRef.current?.({ workspace, scope: { kind: 'items', picks: scope.picks, envIds: pickedEnvs.map(e => e.id) }, mode: 'normal' });
          } else {
            reportSyncStatus('error', 'A selected environment no longer exists here — nothing was sent.');
          }
        } else if (receiveFailed) {
          // O pedido era "receber e enviar", e o receber já falhou: pára aqui
          // em vez de enviar por cima de um GitHub que não deu pra ler.
          reportSyncStatus('info', 'Nothing was sent, because receiving from GitHub failed.');
        } else if (scoped && !env && !item) {
          // O item sumiu daqui (apagado com a Central aberta, por exemplo).
          // Antes isto caía no push do workspace inteiro — o oposto do pedido.
          reportSyncStatus('error', `"${scope.label ?? scope.environmentName ?? targetId}" no longer exists here — nothing was sent.`);
        } else if (env) {
          await handlePushEnvironmentOnly(env);
        } else if (item) {
          // Collection, pasta ou request: o handlePushCollection decide (pelo
          // ref, porque é declarado mais abaixo).
          await pushCollectionRef.current?.(item);
        } else if (action === 'send' || hint.outgoing || !isPendingEmpty(readPendingPush(workspace))) {
          // "Tudo" sem nada daqui pra enviar (nem pela pendência, nem pelo que
          // a Central mostrou) não faz commit à toa.
          await runPushRef.current?.({ workspace, scope: { kind: 'workspace' }, mode: 'normal' });
        }
        review = reviewRequestedRef.current;
      }
    } catch (e) {
      reportSyncStatus('error', (e as Error)?.message ?? String(e));
    } finally {
      setSyncCenterBusy(false);
    }
    const messages = capture.stop();
    if (!review) commitMessageRef.current = null;
    // Cancelada: o que terminou antes fica nas mensagens; o resto vira um
    // aviso só (e não "falhou").
    if (isSyncCancelRequested()) {
      resetSyncCancel();
      return asCancelled(messages, syncText.scCancelledResult);
    }
    return {
      result: review ? 'review' : messages.some(m => m.type === 'error') ? 'failed' : 'done',
      messages,
      // Parou no conflito do RECEBER: o envio de "tudo" ainda não rodou.
      ...(review && reviewedOnReceive && action === 'all' ? { continueSend: true } : {}),
    };
  }, [handlePullWorkspaceWithReview, handlePushEnvironmentOnly, syncText]);
  useEffect(() => {
    runSyncActionRef.current = runSyncAction;
  }, [runSyncAction]);

  // "Cancelar" da Central: para no próximo ponto seguro (ver syncCenterStore).
  const handleSyncCancel = useCallback(() => requestSyncCancel(), []);

  // Restaurar um commit do workspace aberto (janela de histórico): mesma
  // revisão do Pull, com o commit no lugar do GitHub de hoje.
  const handleReviewSnapshot = useCallback((
    workspaceName: string,
    rawCollections: unknown[],
    rawEnvironments: unknown[],
    label: string
  ) => {
    // Token de sessão fica fora da restauração, como fica do pull: o commit
    // tem o token vazio (ou o antigo de alguém), e escolher "GitHub" trocava o
    // token daqui por ele — e era preciso fazer login de novo. Os tokens
    // daqui entram na versão do commit (withLocalOnlyValues), e a diferença é
    // medida sem eles.
    const remoteEnvs = withLocalOnlyValues(
      withoutSessionTokens(importData(rawEnvironments).environments ?? []),
      environments
    );
    const envNodes = diffEnvironments(withoutSessionTokens(environments), withoutSessionTokens(remoteEnvs));
    const { hasChanges } = handleCompareRemote(workspaceName, rawCollections, 'snapshot');
    // handleCompareRemote marca o escopo pra registrar como sincronizado —
    // um commit antigo não é o GitHub de agora.
    setDiffReviewScope(null);
    if (hasChanges) {
      setDiffSnapshotLabel(label);
      if (envNodes.length > 0) setPendingEnvReview({ nodes: envNodes, remoteEnvs });
      return;
    }
    if (envNodes.length > 0) {
      setDiffSnapshotLabel(label);
      openEnvironmentReview(envNodes, remoteEnvs);
      return;
    }
    toast.success(`"${workspaceName}" already matches that commit.`);
  }, [environments, importData, handleCompareRemote, openEnvironmentReview]);

  // A collection como estava na última sincronização — a terceira coluna da
  // revisão ("o que você mudou" / "o que mudou no GitHub").
  const handleSyncedVersion = useCallback(async (rootId: string): Promise<CollectionItem | null> => {
    const workspaceName = pushWorkspaceAfterDiff ?? selectedWorkspaceRef.current;
    const raw = await githubSyncRef.current?.syncedVersionOf(workspaceName, rootId);
    if (!raw) return null;
    const tree = backfillExampleRequests(importData(Array.isArray(raw) ? raw : [raw]).collections ?? []);
    return tree.find(c => c.id === rootId) ?? (tree.length === 1 ? tree[0] : null);
  }, [importData, pushWorkspaceAfterDiff]);

  // Quem mexeu por último no GitHub, pro detalhe da revisão. O workspace é o
  // do conflito quando a revisão é de OUTRO workspace (menu de workspaces).
  const handleLastRemoteChange = useCallback(
    (rootId: string) =>
      githubSyncRef.current?.lastChangeOf(pushWorkspaceAfterDiff ?? selectedWorkspaceRef.current, rootId) ??
      Promise.resolve(null),
    [pushWorkspaceAfterDiff]
  );

  const applyDiffLocked = useCallback(async (
    selectedIds: Set<string>,
    overrides: OverrideMap,
    decisions: ReviewDecision[],
    // A trava do Aplicar (handleApplyDiff): o envio que a mescla destrava segue com ela.
    lockToken: string
  ) => {
    const workspace = selectedWorkspaceRef.current;
    setDiffConflictsOnly(false);

    // O que foi decidido nos conflitos vai pro histórico (restaurar um
    // commit não é conflito).
    if (!diffSnapshotLabel && decisions.length > 0) {
      const at = new Date().toISOString();
      void recordConflictDecisions(
        decisions.map(d => ({ at, workspace: pushWorkspaceAfterDiff ?? workspace, item: d.item, choice: d.choice, fields: d.fields }))
      );
    }
    // "Desfazer" só faz sentido quando nada é enviado depois: aí o GitHub
    // continua o que era e dá pra voltar o local ao de antes.
    const pushFollows = !!(pushAfterDiff || pushAllAfterDiff || pushWorkspaceAfterDiff || pushItemAfterDiff);
    const primed = undoPrimedRef.current;
    undoPrimedRef.current = null;
    if (!pushFollows && !diffSnapshotLabel) {
      if (!(primed && primed === undoRef.current && primed.workspace === workspace)) await takeUndoSnapshot(workspace);
    } else undoRef.current = null;
    const offerUndo = () => {
      if (!undoRef.current) return;
      reportSyncStatus('success', 'Changes from GitHub applied.', { label: syncText.undo, run: () => void undoLastPull() });
      toast.success('Changes from GitHub applied.', {
        duration: 15000,
        cancel: { label: syncText.undo, onClick: () => void undoLastPull() },
      });
    };

    // O que foi comparado passa a ser a versão sincronizada (o contador
    // "mudou no GitHub" zera pra isso). ANTES de qualquer push abaixo: o push
    // registra a versão que gravou, e registrar a comparada depois a
    // substituiria pela antiga.
    const reviewScope = diffReviewScope;
    setDiffReviewScope(null);
    if (reviewScope) {
      try {
        await githubSyncRef.current?.markReviewed(pushWorkspaceAfterDiff ?? workspace, reviewScope);
      } catch {
        /* só afeta o contador */
      }
    }

    if (diffTarget === 'environments') {
      const chosen = applyEnvironmentChanges(environments, diffRemoteEnvs, selectedIds, overrides);
      // Nome e variáveis desabilitadas não aparecem na revisão: entram pela
      // regra do pull (a base gravada abaixo os dá como vistos). Restaurar um
      // commit só traz o que foi escolhido.
      const merged = diffSnapshotLabel
        ? chosen
        : withNamesAndDisabled(chosen, environments, diffRemoteEnvs, await loadSyncBase(workspace));
      // Suprime a marcação automática pelo mesmo motivo do de collections: a
      // mescla não é "edição local", boa parte dela acabou de vir de lá.
      // Restaurar um commit é o contrário: o que voltou PRECISA subir.
      if (!diffSnapshotLabel) suppressEnvPendingMarkRef.current = true;
      // O GitHub que acabou de ser visto vira a base dos environments — mesma
      // regra das collections abaixo. Restaurar um commit não conta.
      if (!diffSnapshotLabel) {
        const remoteIds = diffRemoteEnvs.map(e => envVarsPrefix(e.id));
        void recordSyncBase(workspace, environmentHashes(diffRemoteEnvs), remoteIds);
      }
      setDiffSnapshotLabel(null);
      environmentsRef.current = merged;
      setEnvironments(merged);
      // A marcação automática foi suprimida acima — então o que ainda difere
      // do GitHub (você escolheu "Mine") é marcado aqui. Sem isto a escolha
      // não aparecia como "↑ para enviar". Sem os tokens de sessão, que não
      // sobem (lib/jwt).
      if (!diffSnapshotLabel) {
        const localIds = new Set(merged.map(e => e.id));
        const differ = [
          ...new Set(diffEnvironments(withoutSessionTokens(merged), withoutSessionTokens(diffRemoteEnvs)).map(n => n.rootId)),
        ].filter(id => localIds.has(id));
        if (differ.length > 0) {
          markEnvironmentsPendingPush(workspace, differ);
          setPendingPush(readPendingPush(workspace));
        }
      }
      setDiffOpen(false);
      offerUndo();

      return;
    }

    // Conflito no push de OUTRO workspace (handleWorkspacePushConflict) — a
    // base local do merge é o snapshot que veio com o conflito, nunca
    // `collections`: esse é sempre o workspace SELECIONADO, que pode não ter
    // nada a ver com o que está em conflito. Pela mesma razão, a pendência de
    // push abaixo (toda escopada no workspace selecionado) não se aplica
    // aqui — o reenvio que acontece no fim já cuida disso via onPushCompleted.
    const pendingWorkspace = pushWorkspaceAfterDiff;
    if (pendingWorkspace) {
      const localBase = diffLocalOverride?.collections ?? [];
      // Com o que o colega MOVEU — mesma regra do workspace aberto, abaixo.
      const merged = applyReview(localBase, diffRemoteTree, diffBase, diffNodes, { selected: selectedIds, overrides });
      setPushWorkspaceAfterDiff(null);
      setDiffLocalOverride(null);
      setDiffOpen(false);
      if (pendingWorkspace === workspace) {
        suppressPendingMarkRef.current = true;
        collectionsRef.current = merged;
        setCollections(merged);
      }
      await saveWorkspaceCollections(pendingWorkspace, merged);
      // O GitHub revisado vira a base ANTES do envio (como no workspace
      // aberto, abaixo): é ela que faz o decidido subir sem perguntar de novo.
      const reviewed = reviewedBase(diffRemoteTree, 'all');
      await recordSyncBase(pendingWorkspace, { ...reviewed.hashes, ...diffLinks }, [], reviewed.replaceRoots);
      try {
        await runPushRef.current?.({ workspace: pendingWorkspace, scope: { kind: 'workspace' }, mode: 'normal', lockToken });
      } catch {
        /* reportado pelo painel de sync */
      }
      return;
    }

    // Itens que o colega MOVEU de pasta (e o que editou neles) só aparecem
    // na revisão em conflito — o diff não os lista. Sem isto ficavam no lugar antigo,
    // com o conteúdo antigo; a base gravada abaixo diz "pasta nova", e o
    // push seguinte desfazia a mudança dele no GitHub. Mesma regra do merge
    // do push (lib/sync/rebase). Restaurar um commit não move nada.
    const merged = diffSnapshotLabel
      ? structuredClone(applySelectedChanges(collections, diffRemoteTree, selectedIds, overrides))
      : applyReview(collections, diffRemoteTree, diffBase, diffNodes, { selected: selectedIds, overrides });

    // Suprime a marcação automática: o efeito de `collections` acusaria a
    // mescla inteira como edição local, quando boa parte dela acabou de vir
    // do GitHub e já está igual lá.
    suppressPendingMarkRef.current = true;
    // O ref já na hora: o envio que segue a revisão (runPush) lê a árvore dele.
    collectionsRef.current = merged;
    setCollections(merged);
    await saveWorkspaceCollections(workspace, merged);

    // Restaurar um commit: o que voltou é edição local a enviar, e a base
    // fica como estava (ela fala do GitHub de hoje, não daquele commit).
    if (diffSnapshotLabel) {
      const restoredRoots = [...new Set(diffNodes.filter(n => selectedIds.has(n.id)).map(n => n.rootId))];
      if (restoredRoots.length > 0) markCollectionsPendingPush(workspace, restoredRoots);
      setPendingPush(readPendingPush(workspace));
      setDiffOpen(false);
      const envReview = pendingEnvReview;
      setPendingEnvReview(null);
      if (envReview) openEnvironmentReview(envReview.nodes, envReview.remoteEnvs);
      else setDiffSnapshotLabel(null);
      return;
    }

    // E recalcula a pendência comparando o resultado com o remoto. Zerar tudo
    // (o que o pull faz) passaria a mentir depois de uma aplicação parcial:
    // o que foi recusado continua diferente lá, e continua esperando push.
    //
    // `requiresFullPush` é preservado: ele marca uma collection APAGADA
    // localmente, que não tem id pra reaparecer na comparação — recalcular
    // sem ele esqueceria a exclusão, e o arquivo ficaria órfão no remoto.
    //
    // ANTES de qualquer push abaixo: o push grava a pendência e a base do que
    // subiu (handlePushCompleted) antes de terminar, e fazer isto depois
    // remarcava como pendente o que acabara de subir e regravava a base com
    // o GitHub de antes do push — conflitos falsos no sync seguinte.
    //
    // E só do que foi REVISADO (lib/syncBase.reviewedBase): numa revisão de
    // uma collection (ou subpasta), o que colegas mudaram nas outras não foi
    // visto nem aplicado; gravá-lo como sincronizado fazia o push seguinte
    // mandar a versão antiga daqui por cima.
    const scope: 'all' | { rootIds: string[] } | { nodeIds: string[] } =
      reviewScope === 'collections' || reviewScope === 'environments'
        ? 'all'
        : reviewScope
          ? { rootIds: reviewScope.rootIds }
          : { nodeIds: diffNodes.map(n => n.id) };
    const reviewedRoots =
      scope === 'all'
        ? null
        : 'rootIds' in scope
          ? scope.rootIds
          : [...new Set(diffNodes.map(n => n.rootId))];
    const inScope = <T extends { id: string }>(roots: T[]) =>
      reviewedRoots ? roots.filter(r => reviewedRoots.includes(r.id)) : roots;
    const hadRemovals = readPendingPush(workspace).requiresFullPush;
    // Só as collections: a revisão não diz nada sobre os environments, e
    // a pendência deles (edição não enviada) tem que continuar.
    clearCollectionsPendingPush(
      workspace,
      reviewedRoots ?? [...new Set([...collections, ...merged, ...diffRemoteTree].map(c => c.id))]
    );
    const stillDiffer = compareWorkspaces(inScope(merged), inScope(diffRemoteTree));
    const pendingIds = [...stillDiffer.modified, ...stillDiffer.onlyLocal];
    if (pendingIds.length > 0) markCollectionsPendingPush(workspace, pendingIds);
    // O remoto que acabou de ser visto vira o estado comum: é dele que os
    // dois lados passam a divergir. Gravar a MESCLA diria que o que você
    // recusou já está lá.
    const reviewed = reviewedBase(diffRemoteTree, scope);
    const update =
      scope === 'all'
        ? { hashes: { ...reviewed.hashes, ...diffLinks }, dropKeys: [] }
        : alignedBaseUpdate(reviewed, diffLinks, await loadSyncBase(workspace));
    await recordSyncBase(workspace, update.hashes, [], reviewed.replaceRoots, update.dropKeys);
    if (hadRemovals) markFullPushRequired(workspace);
    setPendingPush(readPendingPush(workspace));

    // Fecha ANTES do envio: se um colega mexeu num item decidido com ela aberta,
    // o envio abre outra revisão, e fechar depois a esconderia.
    setDiffOpen(false);

    // Conflito no push: o envio recomeça com o resultado da mescla.
    // Reenviar o item ANTIGO mandaria de volta exatamente a versão que
    // acabou de ser reconciliada.
    const pending = pushAfterDiff;
    setPushAfterDiff(null);
    const pendingAll = pushAllAfterDiff;
    setPushAllAfterDiff(false);
    setPushItemAfterDiff(null);
    if (pending) {
      const reconciled = findNodeById(merged, pending.id);
      if (reconciled) {
        try {
          // Direto pelo ref, e não pelo handlePushCollection: aquele é
          // declarado depois daqui, e citá-lo na lista de dependências
          // quebraria no render.
          await runPushRef.current?.({ workspace, scope: { kind: 'collection', rootId: reconciled.id }, mode: 'normal', lockToken });
        } catch {
          /* reportado pelo painel de sync */
        }
      }
    } else if (pushItemAfterDiff) {
      // Envio de UM item: recomeça em cima da mescla que acabou de ser
      // aplicada (o ref já com ela — o render que atualizaria ainda não veio).
      const item = pushItemAfterDiff;
      collectionsRef.current = merged;
      // A promessa fica guardada: quem abriu esta revisão pela Central
      // espera o envio terminar pra mostrar o resultado (ver
      // handleApplyDiffAndReturn).
      deferredPushRef.current = new Promise<void>(resolve => {
        setTimeout(() => {
          void Promise.resolve(pushItemRef.current?.(item)).catch(() => undefined).finally(resolve);
        }, 0);
      });
    } else if (pendingAll) {
      // Mesma ideia do pending acima, só que pro push INTEIRO: a mescla virou
      // o novo estado local (merged), e é ele que precisa subir — reenviar
      // `collections` (ainda a árvore de antes da mescla) mandaria de volta
      // exatamente a versão que acabou de ser reconciliada.
      try {
        await runPushRef.current?.({ workspace, scope: { kind: 'workspace' }, mode: 'normal', lockToken });
      } catch {
        /* reportado pelo painel de sync */
      }
    }

    // Pull revisado: as collections acabaram; se os environments também
    // mudaram, a revisão deles abre agora (ver handlePullWorkspaceWithReview).
    const envReview = pendingEnvReview;
    setPendingEnvReview(null);
    if (!envReview && !pushFollows) offerUndo();
    if (envReview && !pending && !pendingAll) openEnvironmentReview(envReview.nodes, envReview.remoteEnvs);
    // `diffTarget`, `environments` e `diffRemoteEnvs` entram de verdade: sem
    // eles o callback aplicaria o ramo de environment com dados congelados da
    // primeira renderização — e escreveria valores velhos por cima dos atuais.
  }, [collections, diffRemoteTree, diffTarget, environments, diffRemoteEnvs, setEnvironments, pushAfterDiff, pushAllAfterDiff, pushWorkspaceAfterDiff, pushItemAfterDiff, diffLocalOverride, pendingEnvReview, openEnvironmentReview, diffReviewScope, diffSnapshotLabel, diffNodes, diffBase, diffLinks, takeUndoSnapshot, undoLastPull, syncText, setPushAfterDiff, setPushAllAfterDiff, setPushItemAfterDiff, setPushWorkspaceAfterDiff]);

  // Aplicar a revisão de um pull é a parte que GRAVA: a árvore e a base da
  // sincronização daqui. A revisão fica aberta o tempo que a pessoa quiser,
  // e a trava do pull (lib/sync/syncLock) saía quando ela abria — um push
  // podia rodar entre abrir e aplicar, ou no meio do Aplicar, e um gravava
  // por cima do outro. O envio que a mescla destrava (runPush) segue com a
  // mesma trava, pelo token.
  const handleApplyDiff = useCallback(async (
    selectedIds: Set<string>,
    overrides: OverrideMap,
    decisions: ReviewDecision[] = []
  ): Promise<boolean> => {
    const lock = acquireSyncLock('apply review');
    if (!lock) {
      toast.error(SYNC_BUSY_MESSAGE, { description: 'Nothing was applied. The review stays open — apply it again when the sync finishes.' });
      return false;
    }
    try {
      await applyDiffLocked(selectedIds, overrides, decisions, lock);
      return true;
    } finally {
      releaseSyncLock(lock);
    }
  }, [applyDiffLocked]);

  // A revisão aberta por uma ação da Central: aplica e VOLTA pra Central, com
  // o resultado do que veio depois (o envio que a mescla destrava, o
  // "Desfazer"). Antes a Central fechava pra revisão e não voltava — e o
  // resultado desse envio ia pro painel do GitHub, que estava fechado.
  const handleApplyDiffAndReturn = useCallback(async (...args: Parameters<typeof handleApplyDiff>) => {
    const resume = takeResumeAfterReview();
    if (!resume) {
      await handleApplyDiff(...args);
      return;
    }
    // Ocupado (um push rodando): nada aplicado, a revisão continua aberta e
    // a volta pra Central continua valendo pra quando ela for aplicada.
    if (syncLockHolder()) {
      markResumeAfterReview(resume);
      await handleApplyDiff(...args);
      return;
    }
    const capture = captureSyncStatus();
    reviewRequestedRef.current = false;
    let continueSend = resume.continueSend === true;
    try {
      await handleApplyDiff(...args);
      const deferred = deferredPushRef.current;
      deferredPushRef.current = null;
      if (deferred) await deferred;
      // "Sincronizar tudo" que parou no conflito do receber: com a revisão
      // aplicada (e sem outra aberta), o envio que faltava roda agora. Antes
      // a Central voltava e era preciso clicar "Só enviar".
      if (continueSend && !reviewRequestedRef.current) {
        continueSend = false;
        // Um tick: o envio lê a árvore e os environments do último render.
        await new Promise(resolve => setTimeout(resolve, 0));
        const workspace = selectedWorkspaceRef.current;
        if (resume.outgoing || !isPendingEmpty(readPendingPush(workspace))) {
          await runPushRef.current?.({ workspace, scope: { kind: 'workspace' }, mode: 'normal' });
        }
      }
    } catch (e) {
      reportSyncStatus('error', (e as Error)?.message ?? String(e));
    }
    const messages = [...resume.messages, ...capture.stop()];
    // A aplicação abriu outra revisão (a dos environments, ou um conflito no
    // envio): a Central volta depois dela. Se foi a dos environments, o envio
    // de "tudo" continua esperando; se foi o conflito do envio, a própria
    // revisão reenvia ao ser aplicada.
    if (reviewRequestedRef.current) {
      markResumeAfterReview({ ...resume, messages: withoutActions(messages), continueSend });
      return;
    }
    commitMessageRef.current = null;
    openSyncCenter({
      tab: resume.tab,
      filter: resume.filter,
      result: { result: messages.some(m => m.type === 'error') ? 'failed' : 'done', messages },
    });
  }, [handleApplyDiff]);

  // Baixar o que mudou no GitHub SÓ desta collection e abrir a comparação.
  //
  // Busca o workspace inteiro (os arquivos remotos são por collection, mas a
  // resolução de caminhos é do workspace) e então FILTRA o diff pelo id dela.
  // Filtrar basta pra limitar o alcance: o applySelectedChanges só altera o
  // que está selecionado, e aqui não há como selecionar nó de outra.
  const handlePullCollection = useCallback(async (item: CollectionItem) => {
    // Clicar duas vezes dispararia duas buscas e abriria a janela com o
    // resultado da que terminasse por último — que não é necessariamente a
    // última pedida.
    if (pullingCollectionRef.current) return;
    pullingCollectionRef.current = true;

    const workspace = selectedWorkspaceRef.current;
    try {
      const remote = await githubSyncRef.current?.fetchWorkspace(
        workspace,
        undefined,
        `Checking "${item.name}" on GitHub...`
      );
      if (!remote) {
        setPushAfterDiff(null);
        setPushItemAfterDiff(null);
        return;
      }
      // Arquivo que não baixou some da árvore remota, e a collection dele
      // apareceria como "apagada no GitHub" — já marcada, e o Apply a
      // apagaria daqui. Mesma regra do pull do workspace inteiro.
      if (remote.failedPaths.length > 0) {
        toast.error('Pull cancelled — nothing was changed here', {
          description: `${remote.failedPaths.length} file(s) could not be read from GitHub. ${remote.failedReason ?? 'Try again.'}`,
        });
        reportSyncStatus('error', `Could not read ${remote.failedPaths.length} file(s) from GitHub — nothing was changed or sent. ${remote.failedReason ?? 'Try again.'}`);
        // Sem revisão, o envio que esperava por ela não acontece: desmarca
        // (senão a próxima revisão aplicada enviaria este item).
        setPushAfterDiff(null);
        setPushItemAfterDiff(null);
        return;
      }

      if (await stopIfRenamedOnGitHub(workspace, remote)) {
        setPushAfterDiff(null);
        setPushItemAfterDiff(null);
        return;
      }

      // Fechava um ponto cego: pull de UMA collection só comparava a
      // árvore, nunca o catálogo de marcadores (renomear/recolorir um
      // marcador existente nunca chegava aqui antes). Mesma mescla do pull
      // do workspace inteiro — união, nunca substituição (handlePullMarkers).
      await forgetBaseOfOtherRemote(workspace, remote);
      // Desfazer: o estado de ANTES dos marcadores (ver undoPrimedRef).
      await takeUndoSnapshot(workspace);
      undoPrimedRef.current = undoRef.current;
      if (remote.markers) await handlePullMarkers(workspace, remote.markers);

      // Do ref, pelo mesmo motivo de handleCompareRemote.
      const collections = collectionsRef.current;
      const imported = importData(remote.collections);
      const fetchedTree = backfillExampleRequests(imported.collections ?? []);
      // Recorta pela SUBÁRVORE: numa Sprint com cinco User Stories, trazer a
      // atualização de uma sem mexer nas outras é o caso comum. Numa
      // collection raiz o recorte coincide com ela inteira.
      const { nodes: allNodes, remote: remoteTree, base, links } =
        reviewInput(collections, fetchedTree, await loadSyncBase(workspace));
      const nodes = filterSubtree(allNodes, item.id);

      if (nodes.length === 0) {
        // A revisão não abre: o envio que esperava por ela (pushAfterDiff /
        // pushItemAfterDiff) é desmarcado. Sem isto ficava guardado, e a
        // próxima revisão aplicada — de qualquer coisa — enviava este item.
        setPushAfterDiff(null);
        setPushItemAfterDiff(null);
        setDiffConflictsOnly(false);
        toast.success(`"${item.name}" already matches GitHub.`);
        reportSyncStatus('success', `"${item.name}" already matches GitHub.`);
        return;
      }

      const names = new Map<string, string>();
      for (const c of [...collections, ...remoteTree]) {
        if (c?.id) names.set(c.id, c.name);
      }

      setDiffNodes(nodes);
      setDiffNames(names);
      setDiffRemoteTree(remoteTree);
      setDiffTarget('collections');
      // O arquivo remoto é por collection RAIZ: só uma revisão da raiz
      // inteira cobre o arquivo todo. Numa subpasta, o resto do arquivo não
      // foi visto — não dá pra chamá-lo de sincronizado.
      setDiffReviewScope(collections.some(c => c.id === item.id) ? { rootIds: [item.id] } : null);
      setDiffBase(base);
      setDiffLinks(links);
      openReviewDialog();
    } catch (e) {
      toast.error('Could not read GitHub', {
        description: (e as Error)?.message ?? String(e),
      });
      reportSyncStatus('error', `Could not read GitHub: ${(e as Error)?.message ?? String(e)}`);
      setPushAfterDiff(null);
      setPushItemAfterDiff(null);
    } finally {
      pullingCollectionRef.current = false;
    }
  }, [collections, importData, handlePullMarkers, takeUndoSnapshot, setPushAfterDiff, setPushItemAfterDiff, stopIfRenamedOnGitHub]);

  // "Receber só este" (Central): traz do GitHub SÓ um item — collection,
  // pasta ou request —, sem mexer no resto da árvore. Mesma mescla do pull
  // (lib/sync/rebase) recortada pela subárvore: o que mudou só lá entra, o
  // que é seu fica; conflito dentro do item abre a revisão só dele.
  const receiveItemLocked = useCallback(async (itemId: string, label: string) => {
    const workspace = selectedWorkspaceRef.current;
    const fail = (title: string, description?: string, setup = false) => {
      toast.error(title, description ? { description } : undefined);
      reportSyncStatus('error', description ? `${title}: ${description}` : title, settingsAction(setup));
    };
    let remote;
    try {
      remote = await githubSyncRef.current?.fetchWorkspace(workspace, undefined, `Checking "${label}" on GitHub...`);
    } catch (e) {
      fail('Could not read GitHub', (e as Error)?.message ?? String(e), e instanceof SyncSetupError);
      return;
    }
    if (!remote) {
      fail('GitHub sync is not set up — nothing was received.');
      return;
    }
    if (remote.failedPaths.length > 0) {
      fail('Nothing was received', `${remote.failedPaths.length} file(s) could not be read from GitHub. ${remote.failedReason ?? 'Try again.'}`, !!remote.failedReason);
      return;
    }
    throwIfSyncCancelled();
    if (await stopIfRenamedOnGitHub(workspace, remote)) return;

    // O catálogo de marcadores vem junto, como no pull de uma collection
    // (união, nunca substituição): sem ele, um marcador que o colega criou e
    // pôs no item recebido chegava como marca invisível até o próximo pull.
    await forgetBaseOfOtherRemote(workspace, remote);
    // Desfazer: o estado de ANTES dos marcadores e do item (como no pull).
    await takeUndoSnapshot(workspace);
    if (remote.markers) await handlePullMarkers(workspace, remote.markers);

    const remoteTree = backfillExampleRequests(importData(remote.collections).collections ?? []);
    const base = await loadSyncBase(workspace);
    // Depois das esperas (e do remap de marcadores): a árvore de agora.
    const local = collectionsRef.current;
    const result = rebaseCollections(local, remoteTree, base, new Set(readPendingPush(workspace).collections));
    const inItem = (id: string) => result.nodes.some(n => n.id === id && isInSubtree(n, itemId));

    // Conflito dentro do item: a revisão, só dele (handlePullCollection).
    if (result.conflicts.some(inItem)) {
      const node = findNodeById(local, itemId) ?? findNodeById(remoteTree, itemId);
      if (!node) {
        fail(`"${label}" no longer exists — nothing was received.`);
        return;
      }
      setDiffConflictsOnly(true);
      await handlePullCollection(node);
      return;
    }

    // Movido de uma collection pra outra: receber só um lado deixaria o item
    // nas duas (ou em nenhuma).
    const crossed = movedAcrossCollections(local, result.merged, itemId);
    if (crossed) {
      fail('Nothing was received', `"${crossed}" was moved to another collection. Receive the whole workspace to bring both.`);
      return;
    }

    // A collection do item, dos dois lados e já mesclada.
    const rootOf = (tree: CollectionItem[]) => tree.find(c => c.id === itemId || !!findNodeById(c.item ?? [], itemId));
    const localRoot = rootOf(local);
    const remoteRoot = rootOf(remoteTree);
    const mergedRoot = rootOf(result.merged) ?? (localRoot ? result.merged.find(c => c.id === localRoot.id) : undefined);
    if (!localRoot && !remoteRoot) {
      fail(`"${label}" no longer exists — nothing was received.`);
      return;
    }

    let next: CollectionItem[];
    let nextRoot: CollectionItem | undefined;
    if (!localRoot) {
      // Collection inteira nova no GitHub: entra como veio.
      nextRoot = structuredClone(remoteRoot!);
      next = [...local, nextRoot];
    } else if (!mergedRoot) {
      // Collection apagada no GitHub (e intocada aqui): sai daqui.
      next = local.filter(c => c.id !== localRoot.id);
    } else {
      // Só o item, na versão mesclada, dentro da collection daqui.
      nextRoot = withSubtreeFrom(localRoot, mergedRoot, itemId) ?? removeItemFrom(localRoot, itemId);
      next = local.map(c => (c.id === localRoot.id ? nextRoot! : c));
    }
    if (sameContent(next, local)) {
      toast.success(`"${label}" already matches GitHub — nothing to receive.`);
      reportSyncStatus('success', `"${label}" already matches GitHub — nothing to receive.`);
      return;
    }

    throwIfSyncCancelled();
    suppressPendingMarkRef.current = true;
    collectionsRef.current = next;
    setCollections(next);
    await saveWorkspaceCollections(workspace, next);
    // Vira base só o que ficou igual ao GitHub (o item recebido): o resto da
    // collection, com as suas mudanças, continua como estava.
    await recordAdoptedBase(
      workspace,
      alignedBaseUpdate(
        adoptedRemoteBase(nextRoot ? [nextRoot] : [], [rootOf(result.remote)].filter(root => !!root), result.base),
        result.links,
        base
      )
    );
    // As abas abertas do item recebido são recarregadas pelo efeito de
    // `collections` (suppressPendingMarkRef acima), como num pull.

    // Nada mais a trazer nesta collection (nem conflito) além do item: o
    // arquivo dela no GitHub passa a contar como lido — sem isto o "↓ N
    // mudou no GitHub" da barra continuava contando-o até um pull do
    // workspace inteiro. Sobrando outra mudança lá, ele segue "a receber".
    const rootIds = new Set([localRoot?.id, remoteRoot?.id].filter((id): id is string => !!id));
    const nodeById = new Map(result.nodes.map(n => [n.id, n]));
    const othersPending = [...result.incomingDetails.map(d => d.id), ...result.conflicts].some(id => {
      const node = nodeById.get(id);
      return !!node && rootIds.has(node.rootId) && !isInSubtree(node, itemId);
    });
    if (!othersPending && rootIds.size > 0) {
      await githubSyncRef.current?.markReviewed(workspace, { rootIds: [...rootIds] }).catch(() => undefined);
    }

    // Desfazer, como no pull: volta o item (e o catálogo, a base e o
    // registro de sincronizado) ao de antes de receber.
    const undo = () => void undoLastPull();
    toast.success(`"${label}" received from GitHub.`, {
      duration: 15000,
      cancel: { label: syncText.undo, onClick: undo },
    });
    reportSyncStatus('success', `"${label}" received from GitHub.`, { label: syncText.undo, run: undo });
  }, [importData, handlePullCollection, handlePullMarkers, takeUndoSnapshot, undoLastPull, stopIfRenamedOnGitHub, syncText]);

  const handleReceiveItem = useCallback(async (itemId: string, label: string) => {
    // Um sync por vez (lib/sync/syncLock).
    const lock = await waitForSyncTurn('receive');
    if (!lock) {
      toast.info(SYNC_BUSY_MESSAGE);
      reportSyncStatus('error', SYNC_BUSY_MESSAGE);
      return;
    }
    try {
      await receiveItemLocked(itemId, label);
    } finally {
      releaseSyncLock(lock);
    }
  }, [receiveItemLocked]);

  useEffect(() => {
    receiveItemRef.current = handleReceiveItem;
  }, [handleReceiveItem]);

  // ── O push, num fluxo só (lib/sync/pushPipeline) ─────────────────────────
  // Antes eram cinco caminhos (workspace aberto, workspace pelo menu, uma
  // collection, um item, um environment), cada um com a sua versão de "lê o
  // GitHub → mescla → aplica aqui → grava a base → envia → registra" — e
  // quase todo bug de sync nasceu de um deles fazer um passo diferente.
  // Agora todo push passa por aqui:
  //
  //   1. lê o GitHub (estrito: arquivo que não leu cancela);
  //   2. decide (preparePush): o que sobe, o que entra aqui, a base;
  //   3. conflito no alcance → abre a revisão (o envio continua ao aplicá-la);
  //   4. aplica aqui o que veio de lá + grava a base disso (antes do commit);
  //   5. grava no GitHub (commitPush: um commit, checagem de versão);
  //   6. alguém enviou no meio → volta ao 1, da árvore daqui (até 3 vezes);
  //   7. deu certo → base do que subiu, pendência, avisos (finishPush).
  const runPush = useCallback(async (request: PushRequest): Promise<'pushed' | 'review' | 'nothing' | 'failed'> => {
    const gh = githubSyncRef.current;
    const { workspace, scope } = request;
    const fail = (message: string, setup = false) => {
      gh?.report('error', message, setup);
      reportSyncStatus('error', message);
    };
    if (!gh) {
      fail('GitHub sync is not set up — nothing was sent.');
      return 'failed';
    }
    const label =
      scope.kind === 'environment'
        ? environmentsRef.current.find(e => e.id === scope.envId)?.name ?? workspace
        : scope.kind === 'workspace'
          ? workspace
          : scope.kind === 'items'
            ? `${scope.picks.length + scope.envIds.length} selected item(s)`
            : findNodeById(collectionsRef.current, scope.kind === 'item' ? scope.itemId : scope.rootId)?.name ?? workspace;

    // Um sync por vez (lib/sync/syncLock): o push inteiro — leitura, mescla,
    // gravação — sem um pull aplicando outra árvore no meio.
    // Chamado de dentro de uma operação travada (o Aplicar da revisão): segue
    // com a trava dela.
    const inherited = holdsSyncLock(request.lockToken) ? request.lockToken! : null;
    // Sem herdar: espera a vez se outro sync estiver rodando (fila).
    const ownLock = inherited ? null : await waitForSyncTurn('push');
    const lock = inherited ?? ownLock;
    if (!lock) {
      fail(SYNC_BUSY_MESSAGE);
      return 'failed';
    }
    const mode = request.mode;
    const written = commitMessageRef.current?.workspace === workspace ? commitMessageRef.current.message : undefined;
    const message = request.message ?? written;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        throwIfSyncCancelled();
        const isCurrent = workspace === selectedWorkspaceRef.current;

        // 1. O GitHub de agora.
        const remote = await gh.fetchWorkspace(workspace, undefined, `Checking "${label}" on GitHub...`);
        if (remote.failedPaths.length > 0) {
          fail(
            `Could not read ${remote.failedPaths.length} file(s) from GitHub (${remote.failedPaths
              .map(p => p.split('/').pop())
              .join(', ')}). Nothing was pushed. ${remote.failedReason ?? 'Try again.'}`,
            !!remote.failedReason
          );
          return 'failed';
        }
        if (await stopIfRenamedOnGitHub(workspace, remote)) return 'failed';
        const remoteTree = backfillExampleRequests(importData(remote.collections).collections ?? []);
        const remoteEnvs = importData(remote.environments).environments ?? [];
        if (await forgetBaseOfOtherRemote(workspace, remote)) {
          reportSyncStatus('info', `"${workspace}" has no synced files in this repository — nothing was removed here, and everything counts as yours to push.`);
        }
        // Casados só pelo nome: o daqui adota o id de lá antes do merge — e
        // antes de ler a base, que muda junto.
        if (isCurrent) await adoptRemoteEnvIdsHere(workspace, remoteEnvs);
        const base = await loadSyncBase(workspace);

        // A árvore DAQUI de agora (depois das esperas).
        const stored = isCurrent ? null : await loadWorkspaceLocalData(workspace);
        const local = {
          collections: isCurrent ? collectionsRef.current : ((stored?.collections as CollectionItem[]) ?? []),
          environments: isCurrent ? environmentsRef.current : ((stored?.environments as Environment[]) ?? []),
        };
        let markers = isCurrent ? markersRef.current : ((await loadWorkspaceMarkers(workspace)) as Marker[]);
        throwIfSyncCancelled();

        // 2. A decisão.
        const prepared = preparePush({
          scope,
          mode,
          local,
          remote: { collections: remoteTree, environments: remoteEnvs },
          base,
          pendingCollectionIds: new Set(readPendingPush(workspace).collections),
        });

        if (prepared.status === 'nothing') {
          gh.report('info', prepared.message);
          reportSyncStatus('info', prepared.message);
          return 'nothing';
        }

        // 3. Conflito no alcance: a revisão, e o envio continua ao aplicá-la.
        if (prepared.status === 'review') {
          // Marcados na Central: o conflito tem aba própria lá, e a revisão é
          // de uma collection (ou do workspace), não de uma seleção.
          if (scope.kind === 'items') {
            const names = prepared.conflicts.map(id => findNodeById(local.collections, id)?.name ?? id);
            fail(
              names.length > 0
                ? `Changed both here and on GitHub: ${names.slice(0, 5).join(', ')}. Nothing was sent — resolve it in the Conflicts tab, or leave it out of the selection.`
                : 'A selected collection was deleted on GitHub. Nothing was sent — receive from GitHub first.'
            );
            return 'failed';
          }
          // O reenvio automático (limite do GitHub) roda com outro workspace
          // aberto, e a revisão de uma collection só existe pro aberto. Enviar o
          // workspace inteiro no lugar mandaria o que ninguém pediu.
          if (!isCurrent && scope.kind !== 'workspace') {
            const id = scope.kind === 'item' ? scope.itemId : scope.kind === 'collection' ? scope.rootId : '';
            const name = findNodeById(local.collections, id)?.name ?? label;
            fail(`"${name}" changed both here and on GitHub. Nothing was sent — open "${workspace}" and push it again to decide.`);
            return 'failed';
          }
          // Os environments não perguntam: o que mudou só lá já entra aqui.
          if (prepared.environments) {
            await applyPushedLocally(workspace, isCurrent, { collections: null, environments: prepared.environments });
            await recordAdoptedBase(workspace, adoptedRemoteEnvBase(prepared.environments, remoteEnvs, base));
          }
          gh.report('info', `${prepared.conflicts.length || 'Some'} item(s) in "${label}" changed both here and on GitHub. Decide them and the push continues.`);
          setDiffConflictsOnly(prepared.conflicts.length > 0);
          if (scope.kind === 'workspace') {
            if (isCurrent) {
              handleCompareRemote(workspace, remote.collections, base, true);
            } else {
              handleWorkspacePushConflict(workspace, local.collections, local.environments, remote.collections, base);
            }
          } else if (scope.kind === 'collection' || scope.kind === 'item') {
            const id = scope.kind === 'item' ? scope.itemId : scope.rootId;
            const node = findNodeById(local.collections, id) ?? findNodeById(remoteTree, id);
            if (node) {
              if (scope.kind === 'item') setPushItemAfterDiff(node);
              else setPushAfterDiff(node);
              await handlePullCollection(node);
            }
          }
          return 'review';
        }

        // 4. O que veio de lá entra aqui — com a base disso, já agora: se o
        // commit falhar, não pode passar por mudança sua.
        const { localNext } = prepared;
        if (localNext.collections || localNext.environments) {
          await applyPushedLocally(workspace, isCurrent, localNext);
          await recordAdoptedBase(workspace, prepared.baseAdopt);
        }
        if (localNext.collections) markers = await adoptArrivingMarkers(workspace, localNext.collections, markers, remote.markers, base);
        const sentLocal = {
          collections: localNext.collections ?? local.collections,
          environments: localNext.environments ?? local.environments,
        };
        throwIfSyncCancelled();

        // 5. A gravação.
        const result = await gh.commitPush({
          workspaceName: workspace,
          scope,
          collections: prepared.send.collections,
          environments: prepared.send.environments,
          markers,
          allLocal: sentLocal,
          force: mode === 'force',
          label,
          message: message ?? (prepared.report.changes.length > 0 ? undefined : pushMessageFor(workspace, scope, label)),
          changes: prepared.report.changes,
          // Só na primeira volta: a de novo é o mesmo envio, já confirmado.
          newTokens: attempt === 0 ? requestsWithNewTokens(prepared.send.collections, remoteTree) : [],
          // A gravação é parte deste push: segue com a trava dele.
          lockToken: lock,
        });

        // 6. Alguém enviou no meio: de novo, mesclando com a versão nova.
        if (result.status === 'conflict') {
          // Logo depois de um envio, a leitura do GitHub ainda pode trazer a
          // versão anterior por alguns segundos: reler na hora daria no mesmo.
          await requestTiming.sleep(1000 * (attempt + 1));
          continue;
        }
        if (result.status !== 'pushed') {
          fail(result.message);
          return 'failed';
        }

        // 7. Registro.
        await finishPush({
          workspace,
          scope,
          label,
          sentLocal,
          sent: { collections: result.collections, environments: prepared.send.environments },
          base,
          removed: result.removed,
          keptStale: result.keptStale,
          report: prepared.report,
        });
        // O GitHub já tem o que veio no pull (e o que subiu agora): voltar ao
        // de antes dele deixaria a base de antes, e o sync seguinte traria
        // tudo de volta como "mudou lá" — o Desfazer não pegaria, e a pessoa
        // acharia que desfez.
        if (pushVoidsUndo(undoRef.current, workspace)) {
          undoRef.current = null;
          undoVoidedByPushRef.current = true;
        }
        return 'pushed';
      }
      fail(`"${label}" kept changing on GitHub while sending. Use "Sync all" to merge and send.`);
      return 'failed';
    } catch (e) {
      if (e instanceof SyncCancelledError) {
        reportSyncStatus('error', SYNC_CANCELLED_MESSAGE);
        return 'failed';
      }
      // Limite da HORA: a espera (minutos) é longa demais pra ficar dentro do
      // envio (githubRequest só espera até MAX_RATE_LIMIT_WAIT_MS). O push
      // fica agendado pra quando o GitHub liberar — de novo do começo, com o
      // merge normal: o que foi revisado antes pode já não ser o GitHub de lá.
      // Só o envio de primeiro nível: um que roda dentro de outra operação
      // (o Aplicar da revisão) volta pra ela.
      if (e instanceof GitHubRateLimitError && e.retryAfterMs && !inherited) {
        const retries = rateLimitRetryRef.current;
        const retryKey = JSON.stringify([request.workspace, request.scope]);
        clearTimeout(retries.get(retryKey));
        const scheduledFor = await currentSyncRemote();
        const { retry, delay, scheduled, notice } = rateLimitRetry({ ...request, message }, { message: e.message, retryAfterMs: e.retryAfterMs }, label);
        retries.set(retryKey, setTimeout(async () => {
          retries.delete(retryKey);
          // Trocou de repositório ou branch, ou o workspace foi renomeado ou
          // excluído nessa espera: iria pro lugar errado.
          const exists = (await listWorkspaces()).some(w => w.path === workspace);
          if (!exists || (await currentSyncRemote()) !== scheduledFor) {
            const dropped = syncDiffStrings(getLanguage()).autoPushDropped(label);
            toast.warning(dropped, { duration: 15000 });
            reportSyncStatus('error', dropped);
            return;
          }
          void runPushRef.current?.(retry);
        }, delay));
        const cancel = () => {
          clearTimeout(retries.get(retryKey));
          retries.delete(retryKey);
          toast.info('Automatic push cancelled.');
        };
        gh?.report('error', notice);
        reportSyncStatus('error', notice, { label: 'Cancel', run: cancel });
        toast.warning('GitHub rate limit reached', {
          description: scheduled,
          duration: 15000,
          action: { label: 'Cancel', onClick: cancel },
        });
        return 'failed';
      }
      fail(`Push failed: ${(e as Error)?.message ?? String(e)}`, e instanceof SyncSetupError);
      return 'failed';
    } finally {
      releaseSyncLock(ownLock);
    }
    // applyPushedLocally / finishPush / pushMessageFor são funções deste
    // componente (abaixo), estáveis pelos refs que usam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importData, handleCompareRemote, handleWorkspacePushConflict, handlePullCollection, stopIfRenamedOnGitHub, adoptArrivingMarkers]);

  useEffect(() => {
    runPushRef.current = runPush;
  }, [runPush]);

  /** Grava aqui o que o push trouxe do GitHub (sem virar pendência). */
  async function applyPushedLocally(
    workspace: string,
    isCurrent: boolean,
    next: { collections: CollectionItem[] | null; environments: Environment[] | null }
  ) {
    if (next.collections) {
      // A memória ANTES do disco: uma edição feita enquanto gravava era trocada
      // pela mescla, calculada antes dela.
      if (isCurrent) {
        suppressPendingMarkRef.current = true;
        // O ref já na hora: o registro do fim do push compara com ele antes
        // do próximo render.
        collectionsRef.current = next.collections;
        setCollections(next.collections);
      }
      await saveWorkspaceCollections(workspace, next.collections);
    }
    if (next.environments) {
      if (isCurrent) {
        suppressEnvPendingMarkRef.current = true;
        environmentsRef.current = next.environments;
        setEnvironments(next.environments);
      } else {
        await saveWorkspaceEnvironments(workspace, next.environments);
      }
    }
  }

  /** Mensagem do commit, pelo alcance (em inglês, como o resto). */
  function pushMessageFor(workspace: string, scope: PushScope, label: string): string | undefined {
    switch (scope.kind) {
      case 'workspace':
      case 'items':
        return undefined; // a do plano (quantas collections/environments, o que saiu)
      case 'collection':
        return `sync(${workspace}): collection "${label}"`;
      case 'item':
        return `sync(${workspace}): "${label}"`;
      case 'environment':
        return `sync(${workspace}): environment "${label}"`;
    }
  }

  /**
   * Depois de um push que deu certo: a base do que subiu, a pendência do que
   * ainda difere, os avisos. Um lugar só, pra todos os alcances.
   */
  async function finishPush(input: {
    workspace: string;
    scope: PushScope;
    label: string;
    sentLocal: { collections: CollectionItem[]; environments: Environment[] };
    sent: { collections: CollectionItem[]; environments: Environment[] };
    base: NodeHashes | null;
    removed: string[];
    keptStale: string[];
    report: PushReport;
  }) {
    const { workspace, scope, sent } = input;
    const isCurrent = workspace === selectedWorkspaceRef.current;
    const keptStale = input.keptStale.length > 0;

    const after = baseAfterPush({ scope, local: input.sentLocal, sent, base: input.base, rebase: input.report.rebase, keptStale });
    await recordSyncBase(workspace, after.hashes, after.replacePrefixes, after.replaceRoots, after.dropKeys);

    // Pendência: só o que ainda difere do que subiu (editado durante o envio,
    // ou — num item — o resto da collection).
    const nowCollections = isCurrent ? collectionsRef.current : input.sentLocal.collections;
    const nowEnvs = isCurrent ? environmentsRef.current : input.sentLocal.environments;
    const differs = (roots: CollectionItem[]) => {
      const still = compareWorkspaces(
        nowCollections.filter(c => roots.some(r => r.id === c.id)),
        roots
      );
      return [...still.modified, ...still.onlyLocal];
    };
    const envDiffers = (env: Environment) => {
      const now = nowEnvs.find(e => e.id === env.id);
      return !!now && (
        now.name !== env.name ||
        JSON.stringify(withoutSessionTokens([now])[0].values) !== JSON.stringify(withoutSessionTokens([env])[0].values)
      );
    };
    const missingFrom = (list: { id: string }[], from: { id: string }[]) => list.filter(x => !from.some(y => y.id === x.id)).map(x => x.id);
    switch (scope.kind) {
      case 'workspace': {
        clearWorkspacePendingPush(workspace);
        const still = compareWorkspaces(nowCollections, sent.collections);
        const stillIds = [...still.modified, ...still.onlyLocal];
        if (stillIds.length > 0) markCollectionsPendingPush(workspace, stillIds);
        // Criados (e, abaixo, apagados) enquanto o envio rodava: esperam o próximo.
        const changedEnvs = [
          ...sent.environments.filter(envDiffers).map(e => e.id),
          ...missingFrom(nowEnvs, input.sentLocal.environments),
        ];
        if (changedEnvs.length > 0) markEnvironmentsPendingPush(workspace, changedEnvs);
        for (const env of sent.environments) if (!changedEnvs.includes(env.id)) markEnvironmentSynced(env.id);
        const deletedMeanwhile =
          missingFrom(input.sentLocal.collections, nowCollections).length + missingFrom(input.sentLocal.environments, nowEnvs).length > 0;
        // Arquivos apagados aqui que a pessoa manteve no GitHub: a exclusão
        // continua esperando um push.
        if (keptStale || deletedMeanwhile) markFullPushRequired(workspace);
        break;
      }
      case 'items': {
        for (const root of sent.collections) {
          if (differs([root]).length > 0) markCollectionsPendingPush(workspace, [root.id]);
          else clearCollectionsPendingPush(workspace, [root.id]);
        }
        for (const env of sent.environments) {
          markEnvironmentSynced(env.id);
          if (!envDiffers(env)) clearEnvironmentsPendingPush(workspace, [env.id]);
        }
        break;
      }
      case 'collection':
      case 'item': {
        // Num item, a collection daqui ainda pode ter outras mudanças suas
        // (o que subiu foi a de lá com só o item trocado): ela continua
        // pendente se não ficou igual ao que subiu.
        if (differs(sent.collections).length > 0) markCollectionsPendingPush(workspace, [scope.rootId]);
        else clearCollectionsPendingPush(workspace, [scope.rootId]);
        break;
      }
      case 'environment': {
        markEnvironmentSynced(scope.envId);
        if (!sent.environments.some(envDiffers)) clearEnvironmentsPendingPush(workspace, [scope.envId]);
        break;
      }
    }
    if (isCurrent) setPendingPush(readPendingPush(workspace));

    // Avisos: o que subiu, o que veio dos outros, o que ficou com a sua
    // versão sem perguntar (vai pro histórico de conflitos).
    const { report } = input;
    let message = input.removed.length > 0
      ? `"${input.label}" pushed to GitHub — ${input.removed.length} file(s) removed there.`
      : `"${input.label}" pushed to GitHub.`;
    if (report.incoming > 0) message += ` ${report.incoming} change(s) made by others on GitHub were merged in automatically.`;
    if (report.keptMine.length > 0) {
      const listed = report.keptMine.slice(0, 5).join(', ') + (report.keptMine.length > 5 ? `, +${report.keptMine.length - 5}` : '');
      message += ` Changed on both sides — your version replaced GitHub's: ${listed}.`;
    }
    if (keptStale) message = `"${input.label}" pushed. ${input.keptStale.length} file(s) you removed here were kept on GitHub.`;
    githubSyncRef.current?.report(keptStale ? 'info' : 'success', message);
    reportSyncStatus(keptStale ? 'info' : 'success', message);

    if (report.keptMine.length > 0) {
      const at = new Date().toISOString();
      void recordConflictDecisions(report.keptMine.map(item => ({ at, workspace, item, choice: 'kept-mine-auto' as const })));
    }
    if (report.incoming > 0 || report.keptMine.length > 0) {
      const sections = mergeReportSections(report.rebase, report.envResult, false);
      toast.success(`"${input.label}" pushed — merged with GitHub`, {
        description: `${report.incoming} change(s) from GitHub came in${report.keptMine.length ? `, ${report.keptMine.length} kept yours` : ''}.`,
        duration: 12000,
        action: {
          label: syncText.reportDetails,
          onClick: () => setSyncList({ title: syncText.reportTitle(workspace), sections }),
        },
      });
    }
  }

  // "Push deste item" (subpasta ou request): sobe SÓ esse item. O arquivo
  // no GitHub continua sendo a collection inteira, então o que vai é a
  // versão que está lá com só este item trocado pelo daqui (já mesclado,
  // lib/sync/subtreePush). As outras mudanças suas na mesma collection ficam
  // aqui, pendentes; o que veio do GitHub entra aqui também.
  const handlePushItem = useCallback(async (item: CollectionItem) => {
    const workspace = selectedWorkspaceRef.current;
    const root = collectionsRef.current.find(c => c.id === item.id || !!findNodeById(c.item ?? [], item.id));
    if (!root) {
      const message = `"${item.name}" no longer exists here — nothing was sent.`;
      toast.error(message);
      reportSyncStatus('error', message);
      return;
    }
    // O push num fluxo só (runPush): a collection de lá com só este item
    // trocado pelo daqui, já mesclado (lib/sync/pushPipeline).
    await runPushRef.current?.({
      workspace,
      scope: root.id === item.id ? { kind: 'collection', rootId: root.id } : { kind: 'item', rootId: root.id, itemId: item.id },
      mode: 'normal',
    });
  }, []);

  useEffect(() => {
    pushItemRef.current = handlePushItem;
  }, [handlePushItem]);

  // handlePushItem cai no push da collection inteira quando ela ainda não
  // existe no GitHub — e o handlePushCollection é declarado logo abaixo.
  const pushCollectionRef = useRef<((item: CollectionItem) => Promise<void>) | null>(null);

  // Enviar UMA collection pela árvore. O erro é engolido de propósito: o
  // painel de sync já mostra o motivo (conflito, falta de passphrase, rede),
  // e deixar a exceção subir daqui derrubaria o clique num menu de contexto.
  const handlePushCollection = useCallback(async (item: CollectionItem) => {
    // Subpasta ou request: o push só desse item. Collection raiz: ela inteira.
    // Os dois pelo mesmo fluxo (runPush).
    await handlePushItem(item);
  }, [handlePushItem]);

  useEffect(() => {
    pushCollectionRef.current = handlePushCollection;
  }, [handlePushCollection]);

  // ── Servidor MCP (Claude Code → DevFlow) ────────────────────────────────
  // Grava um script na request. Só mexe no estado local (a persistência e a
  // marcação de "pendente de push" acontecem no efeito que salva
  // collections); nunca envia pro GitHub — um agente iterando sobre um
  // script não pode virar uma enxurrada de commits.
  const handleMcpSetRequestScript = useCallback(
    async (requestId: string, phase: 'preRequest' | 'postResponse', code: string) => {
      const applyToTree = (list: CollectionItem[]): CollectionItem[] =>
        list.map(item => {
          if (item.id === requestId) {
            return {
              ...item,
              request: {
                ...(item.request ?? {} as any),
                scripts: { ...(item.request?.scripts ?? {}), [phase]: code },
              },
            };
          }
          if (item.item) return { ...item, item: applyToTree(item.item) };
          return item;
        });

      // Aba com edição não salva: a versão de antes vira a base e o Save junta a edição
      // do usuário com o script do agente (como no update_request).
      rememberMergeBase(syncedUnderTabRef.current, tabsRef.current, requestId, collectionsRef.current);
      setCollections(prev => applyToTree(prev));

      // Aba aberta SEM edição: passa a mostrar o script novo. Com edição, fica como
      // está — antes o script do agente substituía o que o usuário tinha digitado.
      setTabs(prev => tabsAfterScriptWrite(prev, requestId, phase, code));
    },
    []
  );

  // Pastas e requests criadas pelo agente (create_folder / create_request).
  // Mesma regra do script: só estado local, o push continua manual.
  const handleMcpAddCollectionItem = useCallback(
    async (parentId: string | null, node: CollectionItem) => {
      setCollections(prev => (parentId ? addNode(prev, parentId, node) : [...prev, node]));
    },
    []
  );

  // rename_item do MCP: renomeia na árvore e na aba aberta do item (sem
  // marcar a aba como alterada — o nome já está salvo na árvore; deixar a
  // aba com o nome antigo faria o próximo Save desfazer o rename).
  const handleMcpRenameCollectionItem = useCallback(
    async (id: string, name: string) => {
      setCollections(prev => renameNode(prev, id, name));
      setTabs(prev => prev.map(t => (t.id === id ? { ...t, name } : t)));
      renameInHistory(undoStackRef.current, id, name);
      renameInHistory(redoStackRef.current, id, name);
    },
    []
  );

  // get_oauth2_token do MCP: grava o token na variável do environment. Igual
  // o "Get New Access Token" da aba Authorization: sem marcar o environment
  // pra push (token não deve ir pro GitHub).
  const handleMcpSetEnvironmentVariable = useCallback(
    async (environmentName: string, key: string, value: string) => {
      setEnvironments(prev =>
        prev.map(env => {
          if (env.name !== environmentName) return env;
          const exists = env.values.some(v => v.key === key);
          return {
            ...env,
            values: exists
              ? env.values.map(v => (v.key === key ? { ...v, value, enabled: true } : v))
              : [...env.values, { id: crypto.randomUUID(), key, value, enabled: true, type: 'default' }],
          };
        })
      );
    },
    [setEnvironments]
  );

  // run_request / run_collection do MCP: o que os scripts gravaram vai pro
  // environment, igual o Send (syncEnvToGlobal) e o Collection Runner. Mesma
  // regra de gravação (patchEnvironmentVariables) e o mesmo aviso no Console
  // quando um script apaga ou esvazia uma variável — só que no environment
  // que a ferramenta usou, que pode não ser o selecionado.
  // update_request / move_item / delete_item do MCP. Por updater, nunca pelo
  // snapshot do contexto: duas chamadas seguidas não se atropelam. A pendência
  // de push vem do efeito de collections, como em qualquer edição.
  const handleMcpUpdateCollectionItem = useCallback(async (id: string, item: CollectionItem) => {
    // Aba dessa request com edição não salva: ela continua como está, e a
    // request de ANTES desta mudança vira a base da edição — o Save junta a
    // aba com o que o agente gravou (tabSaveMerge), como depois de um sync.
    // Sem isso o Save gravava a aba inteira por cima e a doc (ou o que mais o
    // agente mudou) sumia sem aviso.
    rememberMergeBase(syncedUnderTabRef.current, tabsRef.current, id, collectionsRef.current);
    // Troca os campos (um campo apagado, como a doc, sai de verdade) e mantém
    // os filhos de agora (ver replaceNodeFields).
    setCollections(prev => replaceNodeFields(prev, id, item));
    // Aba aberta sem edição não salva: passa a mostrar a versão nova (senão o
    // Save seguinte gravaria a antiga por cima). Com edição, fica como está.
    setTabs(prev => prev.map(t => (t.id === id && !t.isDirty ? reloadedTab(t, item, buildTabFromItem) : t)));
    if (tabsRef.current.some(t => t.id === id && !t.isDirty)) forgetTabHistory([id]);
  }, [forgetTabHistory]);
  const handleMcpMoveCollectionItem = useCallback(async (id: string, targetFolderId: string | null, position?: number) => {
    setCollections(prev => moveTreeItem(prev, id, targetFolderId, position).tree);
  }, []);
  const handleMcpRemoveCollectionItem = useCallback(async (id: string) => {
    setCollections(prev => removeNode(prev, id));
  }, []);

  const handleMcpApplyEnvironmentChanges = useCallback(
    async (environmentId: string, before: Record<string, string>, after: Record<string, string>, requestName: string) => {
      patchEnvironmentVariables(environmentId, before, after, loss => {
        const acao = loss.kind === 'removed' ? 'deleted' : loss.kind === 'blanked' ? 'emptied' : 'overwrote';
        pushLog('warn', `Script ${acao} {{${loss.key}}} (run by Claude via MCP)`, {
          requestName,
          source: 'script',
          detail:
            `Value lost: ${lostValueText(loss.key, loss.previous)}\n` +
            (loss.kind === 'removed'
              ? 'The script called pm.environment.unset() — or returned an env map without this key.'
              : loss.kind === 'blanked'
                ? 'The script wrote an empty value over it.'
                : 'The script set this variable while every entry with this key was disabled — the disabled value was replaced for good.'),
        });
      });
    },
    [patchEnvironmentVariables, pushLog]
  );

  // Lido a cada chamada de ferramenta (ver useMcpServer): precisa refletir o
  // estado atual, não o do momento em que o servidor subiu.
  const getMcpContext = useCallback((): McpContext => ({
    workspace: selectedWorkspaceRef.current,
    collections,
    environments,
    activeEnvironmentName: activeEnv?.name,
    // Abas com as respostas já carregadas: é o que permite responder sobre
    // "o body que está na tela" sem reexecutar a request.
    tabs,
    activeTabId,
    consoleLogs: logs,
    setRequestScript: handleMcpSetRequestScript,
    addCollectionItem: handleMcpAddCollectionItem,
    renameCollectionItem: handleMcpRenameCollectionItem,
    setEnvironmentVariable: handleMcpSetEnvironmentVariable,
    applyEnvironmentChanges: handleMcpApplyEnvironmentChanges,
    updateCollectionItem: handleMcpUpdateCollectionItem,
    moveCollectionItem: handleMcpMoveCollectionItem,
    removeCollectionItem: handleMcpRemoveCollectionItem,
  }), [collections, environments, activeEnv?.name, tabs, activeTabId, logs, handleMcpSetRequestScript, handleMcpAddCollectionItem, handleMcpRenameCollectionItem, handleMcpSetEnvironmentVariable, handleMcpApplyEnvironmentChanges, handleMcpUpdateCollectionItem, handleMcpMoveCollectionItem, handleMcpRemoveCollectionItem]);

  // Cada chamada do MCP vai pro Console (origem "MCP"): dá pra ver o que o
  // agente fez ao lado dos logs das requests — e o get_console_logs enxerga.
  const handleMcpCall = useCallback(
    (entry: McpCallEntry) => {
      const failed = entry.outcome !== 'ok';
      const result = failed ? entry.code ?? 'ERROR' : 'ok';
      const took = entry.ms !== undefined ? ` (${entry.ms} ms)` : '';
      pushLog(failed ? 'error' : 'info', `MCP #${entry.callId} · ${entry.client} · ${entry.tool} → ${result}${took}`, {
        source: 'mcp',
        detail: [entry.args && `args: ${entry.args}`, entry.error].filter(Boolean).join('\n') || undefined,
      });
    },
    [pushLog]
  );
  // "Desfazer" das alterações do agente (painel do MCP): volta a árvore inteira.
  const handleMcpReplaceTree = useCallback((tree: CollectionItem[]) => setCollections(tree), []);
  const mcp = useMcpServer(getMcpContext, { onCall: handleMcpCall, onReplaceTree: handleMcpReplaceTree });

  // Extensões: mesmo contexto de execução do MCP — a API que a extensão usa
  // e a que o Claude usa são a mesma, definida uma vez só (ver mcpTools.ts).
  const extensionHost = useExtensionHost(getMcpContext, message => {
    pushLog('info', message, { source: 'system' });
  });

  // Painel do Claude (modo headless). Recebe a ponte do MCP pra já mandar
  // o --mcp-config apontando pro servidor local — assim o Claude enxerga
  // as collections sem o usuário configurar nada por fora.
  const [claudePanelOpen, setClaudePanelOpen] = useState(false);
  const claudeChat = useClaudeChat({
    port: mcp.port,
    token: mcp.token,
    enabled: mcp.enabled,
  });

  // Porta de entrada do atalho "Perguntar pra IA" no Collection Runner:
  // abre o painel já com o texto pronto, sem mandar sozinho (ver
  // ClaudeChatPanel.draftPrompt). `nonce` garante que clicar de novo,
  // mesmo com o mesmo texto, ainda sobrescreve o que o usuário tiver
  // editado no meio tempo.
  const [claudeDraftPrompt, setClaudeDraftPrompt] = useState<{ text: string; nonce: number } | null>(null);
  const handleAskAiAboutScript = useCallback((prompt: string) => {
    setClaudePanelOpen(true);
    setClaudeDraftPrompt({ text: prompt, nonce: Date.now() });
  }, []);

  // "Write with AI" da aba Docs: a pergunta (ver docsPrompt) — nomes dos
  // headers sem valores, body e scripts como estão escritos e a última
  // resposta, sem segredo. A geração em si mora na aba (claude_generate).
  const buildActiveDocsPrompt = useCallback(() => {
    if (!activeTab) return '';
    // gRPC: "método" e "URL" são o serviço/método e o host; o body é a mensagem.
    const grpc = activeTab.protocol === 'grpc' ? activeTab.grpc : undefined;
    if (grpc) {
      return buildDocsPrompt({
        name: activeTab.name,
        method: 'gRPC',
        url: `${grpc.target}/${grpc.method}`,
        headerNames: grpc.metadata.filter(m => m.enabled && m.key.trim()).map(m => m.key),
        body: grpc.message,
        lastResponse: null,
        current: activeTab.description,
        language: getLanguage(),
      });
    }
    return buildDocsPrompt({
      name: activeTab.name,
      method: activeTab.method,
      url: activeTab.urlInput,
      headerNames: activeTab.requestHeadersValue.filter(h => h.enabled !== false && h.key).map(h => h.key),
      body: activeTab.requestBodyValue,
      preRequest: activeTab.scripts?.preRequest,
      postResponse: activeTab.scripts?.postResponse,
      lastResponse: activeTab.response && !isOmittedBody(activeTab.response.parsedBody) ? { status: activeTab.response.status, body: activeTab.response.parsedBody } : null,
      current: activeTab.description,
      language: getLanguage(),
    });
  }, [activeTab]);

  // "Edit docs" do menu da árvore: abre a request na aba Docs — um editor só
  // pra documentação (o menu tinha o próprio, que brigava com a aba aberta).
  const handleOpenRequestDocs = useCallback((item: CollectionItem) => {
    handleRequestSelect(item);
    setTabs(prev => prev.map(t => (t.id === item.id ? { ...t, activeRequestTab: 'docs' } : t)));
  }, [handleRequestSelect]);

  // Texto exatamente como vai pro `value` do Editor de response — memoizado
  // porque também é usado pra saber quando o Monaco terminou de trocar o
  // conteúdo pro da aba nova (ver applySavedResponsePosition).
  // Do texto original quando é JSON (ver lib/responseText): o JSON.parse
  // arredondava id grande e tirava o zero de 99.90.
  const responseBodyText = useMemo(
    () =>
      activeTab?.response ? responseText(activeTab.response) : '',
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTab?.response?.parsedBody, activeTab?.response?.rawBody]
  );
  // HTML, XML e texto não são JSON: como JSON o editor os marcava como erro.
  const responseBodyLanguage = useMemo(
    () => responseLanguage(activeTab?.response?.headers, responseBodyText),
    [activeTab?.response?.headers, responseBodyText]
  );
  const responseBodyTextRef = useRef(responseBodyText);
  responseBodyTextRef.current = responseBodyText;

  // Enquanto a busca está sendo restaurada programaticamente, os eventos de
  // mudança do find widget não devem ser gravados (senão a restauração da
  // aba nova acabaria sobrescrevendo o estado dela mesma no meio do caminho).
  const restoringSearchRef = useRef(false);

  // Reabre (ou fecha) o Ctrl+F do response com o termo que a aba tinha.
  const applySavedResponseSearch = useCallback((tabId: string | null) => {
    const editorInstance = responseEditorInstanceRef.current;
    if (!editorInstance || !tabId) return;

    // `editor.contrib.findController` é API interna do Monaco — daí o
    // acesso todo opcional/try-catch: se mudar de nome numa versão futura a
    // feature simplesmente para de restaurar, sem quebrar o editor.
    try {
      const controller: any = editorInstance.getContribution?.('editor.contrib.findController');
      if (!controller) return;

      const saved = responseSearches.get(tabId);
      const state = controller.getState?.();

      restoringSearchRef.current = true;

      if (saved?.isRevealed && saved.query) {
        controller.start?.({
          forceRevealReplace: false,
          seedSearchStringFromSelection: 'none',
          seedSearchStringFromNonEmptySelection: false,
          seedSearchStringFromGlobalClipboard: false,
          shouldFocus: 0, // NoFocusChange — não rouba o foco ao trocar de aba
          shouldAnimate: false,
          updateSearchScope: false,
          loop: true,
        });
        controller.setSearchString?.(saved.query);
      } else if (state?.isRevealed) {
        // A aba não tinha busca aberta — fecha a que ficou da aba anterior.
        controller.closeFindWidget?.();
      }
    } catch (e) {
      console.log('Não foi possível restaurar a busca do response:', e);
    } finally {
      restoringSearchRef.current = false;
    }
  }, []);

  const applySavedResponsePosition = useCallback((tabId: string | null, expectedText: string) => {
  const editorInstance = responseEditorInstanceRef.current;
  if (!editorInstance || !tabId) return;

  const saved = responsePositions.get(tabId);
  if (!saved) return;

  // A posição foi salva sobre um corpo diferente do que essa aba tem agora
  // (ex: a request foi reenviada e o response mudou) — nesse caso não faz
  // sentido "voltar pra linha 31" de um conteúdo que não existe mais.
  if (saved.contentLength !== expectedText.length) return;

  // Só posiciona depois que o MODEL já contém o conteúdo da aba nova.
  // Bug anterior: a espera era só `getLineCount() >= saved.lineNumber`, o
  // que já era verdade contra o conteúdo AINDA ANTIGO quando se vinha de
  // uma aba com response maior. O cursor era movido no texto velho e, logo
  // depois, o Monaco trocava o texto e resetava tudo pra linha 1 — daí a
  // sensação de que a feature "não funcionava" ao alternar de aba.
  let attempts = 0;
  const tryApply = () => {
    const model = editorInstance.getModel?.();
    if (
      model &&
      model.getValueLength() === expectedText.length &&
      model.getLineCount() >= saved.lineNumber
    ) {
      editorInstance.setPosition({ lineNumber: saved.lineNumber, column: saved.column });
      editorInstance.revealLineInCenter(saved.lineNumber);
      return;
    }
    if (attempts++ < 30) requestAnimationFrame(tryApply);
  };
  tryApply();
}, []);

const handleResponseEditorMount: OnMount = useCallback((editorInstance) => {
  responseEditorInstanceRef.current = editorInstance;
  applySavedResponsePosition(activeTabIdRef.current, responseBodyTextRef.current);
  applySavedResponseSearch(activeTabIdRef.current);

  // Salva a posição continuamente a cada clique/movimento de cursor — não
  // só no cleanup do useEffect abaixo ao trocar de aba. O cleanup sozinho
  // dependia do editor ainda estar montado E de getPosition() ser chamado
  // antes do React descartar a instância; salvando ao vivo isso não depende
  // mais de acertar esse timing.
  const cursorDisposable = editorInstance.onDidChangeCursorPosition((e: any) => {
    // reason 1 = ContentFlush: não foi o usuário que moveu o cursor, foi o
    // Monaco resetando pra linha 1 porque o texto do editor acabou de ser
    // trocado (troca de aba / response novo). Gravar isso apagava a posição
    // salva JUSTAMENTE da aba que estava sendo aberta — o `value` novo
    // chega depois do activeTabId já ter mudado, então o reset era
    // atribuído à aba nova. Essa era a causa principal do bug.
    if (e?.reason === 1) return;

    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const model = editorInstance.getModel?.();
    responsePositions.set(tabId, {
      lineNumber: e.position.lineNumber,
      column: e.position.column,
      contentLength: model ? model.getValueLength() : 0,
    });
  });

  // Guarda o termo/estado do Ctrl+F por aba.
  let findDisposable: any = null;
  try {
    const controller: any = editorInstance.getContribution?.('editor.contrib.findController');
    const state: any = controller?.getState?.();
    findDisposable = state?.onFindReplaceStateChange?.((e: any) => {
      // Só reage a mudanças de termo/abertura. O evento também dispara a
      // cada recontagem de matches — inclusive quando o Monaco recalcula a
      // busca depois de trocar o texto na troca de aba, o que gravaria o
      // termo da aba ANTERIOR na aba nova.
      if (!e?.searchString && !e?.isRevealed) return;
      if (restoringSearchRef.current) return;

      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      responseSearches.set(tabId, {
        query: state.searchString ?? '',
        isRevealed: !!state.isRevealed,
      });
    });
  } catch (e) {
    console.log('Não foi possível observar a busca do response:', e);
  }

  // Se essa instância for descartada (ex: trocou pra uma aba "sem response"
  // e o Editor desmontou), zera a ref pra não deixar código futuro chamando
  // método num editor Monaco já destruído.
  editorInstance.onDidDispose?.(() => {
    findDisposable?.dispose?.();
    cursorDisposable.dispose?.();
    if (responseEditorInstanceRef.current === editorInstance) {
      responseEditorInstanceRef.current = null;
    }
  });
}, [applySavedResponsePosition, applySavedResponseSearch]);

useEffect(() => {
  // Depende de responseBodyText também: o `value` do Monaco só é trocado
  // depois que o activeTabId muda, então reagir apenas à aba tentava
  // posicionar antes do conteúdo certo existir.
  applySavedResponsePosition(activeTabId, responseBodyText);
  applySavedResponseSearch(activeTabId);
}, [activeTabId, responseBodyText, applySavedResponsePosition, applySavedResponseSearch]);

// O ícone do botão de colapsar/expandir volta ao estado "expandido" quando
// troca de aba ou chega uma resposta nova — o Monaco recalcula as regiões
// de fold a partir do texto novo (começa sempre expandido), então o ícone
// precisa acompanhar isso em vez de continuar mostrando "colapsado".
// Trocar Body → Headers → Body também remonta o editor, já expandido.
useEffect(() => {
  setIsResponseBodyCollapsed(false);
}, [activeTabId, activeTab?.response, responseTab]);

const handleToggleResponseBodyCollapse = useCallback(() => {
  const editorInstance = responseEditorInstanceRef.current;
  if (!editorInstance) return;

  if (isResponseBodyCollapsed) {
    editorInstance.getAction('editor.unfoldAll')?.run();
  } else {
    editorInstance.getAction('editor.foldAll')?.run();
  }
  setIsResponseBodyCollapsed(v => !v);
}, [isResponseBodyCollapsed]);

    const isCurrentSessionDirty = useMemo(() => {
  if (!currentSessionId) return false;
  const session = tabSessions.find(s => s.id === currentSessionId);
  if (!session) return false;
  if (session.activeTabId !== activeTabId) return true;

  // A MESMA forma que a gravação usa. Quando as duas discordavam, o arquivo
  // inchava com respostas que a comparação ignorava.
  return !sameSessionTabs(tabs, session.tabs);
  }, [currentSessionId, tabSessions, tabs, activeTabId]);

  const handleTogglePinSession = useCallback((sessionId: string) => {
  setTabSessions(prev => prev.map(s =>
    s.id === sessionId ? { ...s, pinned: !s.pinned } : s
  ));
}, []);

  const handleDuplicateSession = useCallback((sessionId: string) => {
  const source = tabSessions.find(s => s.id === sessionId);
  if (!source) return;

  const copy: TabSession = {
    // Tudo da original (grupos da barra, workspace, bases), menos o "pinned".
    ...source,
    pinned: undefined,
    id: crypto.randomUUID(),
    name: `${source.name} (copy)`,
    savedAt: Date.now(),
  };
  setTabSessions(prev => [...prev, copy]);
  }, [tabSessions]);

  const [isWorkspaceSynced, setIsWorkspaceSynced] = useState(false);

const handleSyncStatusChange = useCallback((synced: boolean) => {
  setIsWorkspaceSynced(synced);
}, []);


// Exclui um workspace LOCAL por completo: apaga os dados salvos (tabs,
// collections, environments) e remove o registro da lista de workspaces.
// Não mexe em nada no GitHub — só o que está salvo no disco do usuário.
//
// Bug corrigido aqui: antes essa função ignorava qual workspace o usuário
// clicou em "Limpar" no dropdown e sempre operava em cima do workspace
// ATIVO (selectedWorkspaceRef.current), então excluir um workspace
// diferente do selecionado não tinha efeito nenhum visível.
const handleDeleteWorkspace = useCallback(async (path: string) => {
  if (!path) return;
  const lock = beginWorkspaceChange();
  if (!lock) return;

  try {
    await Promise.all([
      saveTabs(path, [], {}),
      saveActiveTabId(path, null),
      saveWorkspaceCollections(path, []),
      saveWorkspaceEnvironments(path, []),
    ]);
    // E o estado de sincronização dele (ver forgetWorkspaceSyncState).
    await forgetWorkspaceSyncState(path);

    await deleteWorkspaceStore(path);

    // Se o workspace excluído era o ativo, troca pra outro que ainda exista
    // — ou pro estado vazio, se não sobrou nenhum workspace local.
    if (selectedWorkspaceRef.current === path) {
      const remaining = await listWorkspaces();

      if (remaining.length > 0) {
        // handleSelectWorkspace já trata os próprios erros e não deixa o
        // workspace anterior (que acabamos de excluir) travado na tela.
        await handleSelectWorkspace(remaining[0].path, lock);
        return;
      }

      isSwitchingWorkspaceRef.current = true;
      try {
        selectedWorkspaceRef.current = '';
        setSelectedWorkspace('');
        await persistSelectedWorkspace('');
        suppressPendingMarkRef.current = true;
        suppressEnvPendingMarkRef.current = true;
        setCurrentSessionId(null);
        setTabs([]);
        setActiveTabId(null);
        collectionsRef.current = [];
        environmentsRef.current = [];
        setCollections([]);
        setEnvironments([]);
      } finally {
        isSwitchingWorkspaceRef.current = false;
      }
    }
  } catch (err) {
    console.error(`Erro ao excluir o workspace "${path}":`, err);
    toast.error(syncDiffStrings(getLanguage()).wsDeleteFailed(path));
  } finally {
    releaseSyncLock(lock);
  }
}, [beginWorkspaceChange, handleSelectWorkspace, setEnvironments]);

  // Caminho até a PASTA da aba ativa (Collection › Pasta › ...), mostrado no
  // sub-header ao lado do nome editável — não repete mais em cima da árvore
  // (CollectionTree), já que o nome da request em si já está aqui. Precisa
  // ficar ANTES do "if (!hydrated) return" logo abaixo: hook depois de um
  // return condicional quebra a ordem dos Hooks entre o render de loading e
  // o normal.
  const subHeaderPath = useMemo(() => {
    if (!activeTab?.id) return null;
    const path = findPathToItem(collections, activeTab.id);
    if (!path || path.length === 0) return null;
    return path.map(id => findNodeById(collections, id)).filter((n): n is CollectionItem => !!n);
  }, [collections, activeTab?.id]);

  // Abrindo o app: o carregamento padrão, com o ícone do DevFlow.
  if (!hydrated) {
    return <DevFlowFullScreenLoader label={syncText.loadingApp} detail={syncText.loadingAppSub} />;
  }

  const renderUrlBar = () => (
    <div className="px-3 py-2.5 bg-pm-bg">
      <div className="flex gap-2 h-9">
        <div id="url-bar" className="flex items-center flex-1 bg-pm-bg rounded-lg border border-pm-border focus-within:border-blue-500/50  transition-colors">
          <MethodDropdown
            activeTab={activeTab ?? { method: 'GET' }}
            updateActiveTab={updateActiveTab}
          />
          <div className="w-px h-8 bg-pm-hover mr-2 flex-shrink-0" />
          <UrlInputWithVariables
            // Um por aba: o popover de variável aberto numa aba gravava na outra.
            key={activeTabId ?? ''}
            value={activeTab?.urlInput ?? ''}
            onChange={handleUrlChange}
            onPathParamsChange={handlePathParamsChange}
            params={activeTab?.params}
            // cURL colado na barra: abre numa aba nova, como o Import cURL —
            // a request desta aba (headers, body) fica como estava. Exceção:
            // aba nova ainda vazia, que é preenchida.
            onPasteCurl={parsed => {
              // Aba nova e vazia (a do "+"): o cURL a preenche, em vez de
              // abrir outra e deixar esta vazia aberta.
              if (isBlankRequestTab(activeTab)) {
                updateActiveTab(curlToTabFields(parsed));
              } else {
                handleImportCurl(parsed);
                toast.success('cURL opened in a new tab');
              }
              if (parsed.warnings.length > 0) toast.warning(parsed.warnings.join(' '));
            }}
            trimOnPaste
           // onValidationChange={setUrlHasError}
          />
          {!!activeTab?.urlInput && (
            <button
              type="button"
              onClick={e => handleCopyUrl(e.shiftKey)}
              title={copiedUrl ? 'Copied!' : COPY_URL_TITLE}
              className="mr-2 flex shrink-0 items-center justify-center text-pm-text-muted hover:text-pm-text-secondary transition-colors cursor-pointer"
            >
              {copiedUrl ? <Check size={13} className="text-[#68b684]" /> : <Copy size={13} />}
            </button>
          )}
        </div>
        {activeTab?.kind === 'example' ? (
          <button
            onClick={handleTryExample}
            title="Send this example's request in a new tab — the saved response is not changed (Ctrl+Enter)"
            className="h-9 px-5 rounded-lg font-semibold text-[12px] text-white flex items-center gap-1.5 transition-all duration-150 select-none cursor-pointer bg-pm-accent hover:brightness-110 active:brightness-90 flex-shrink-0"
          >
            <ExternalLink size={12} strokeWidth={2.5} />
            <span>Try</span>
          </button>
        ) : (
        <div ref={sendDropdownRef} className="relative flex flex-shrink-0">
          {/* //aqui */}
          <button
            onClick={() => isRequesting ? handleCancelRequest() : handleSendRequest('send')}
            title={isRequesting ? 'Cancel' : 'Send (Ctrl+Enter)'}
            className={`h-9 px-5 rounded-l-lg font-semibold text-[12px] text-white flex items-center gap-1.5 transition-all duration-150 select-none cursor-pointer
              ${isRequesting ? 'bg-red-500 hover:bg-red-500 active:bg-red-700 rounded-r-lg' : 'bg-pm-accent hover:brightness-110 active:brightness-90'}`}
          >
            {isRequesting ? <><X size={12} strokeWidth={2.5} /><span>Cancel</span></> : <span>Send</span>}
          </button>
          {!isRequesting && (
            <>
              <div className="w-px bg-pm-border self-stretch flex-shrink-0" />
              <button
                onClick={() => setIsSendDropdownOpen(v => !v)}
                className={`h-9 w-7 rounded-r-lg text-white flex items-center justify-center cursor-pointer transition-all duration-150 select-none
                  ${isSendDropdownOpen ? 'bg-pm-accent brightness-90' : 'bg-pm-accent hover:brightness-110 active:brightness-90'}`}
              >
                <ChevronDown size={12} strokeWidth={2.5} className={`transition-transform duration-200 ${isSendDropdownOpen ? 'rotate-180' : ''}`} />
              </button>
            </>
          )}
          {isSendDropdownOpen && (
            <div className="absolute top-[calc(100%+6px)] right-0 z-50 bg-pm-sidebar border border-pm-border rounded-xl overflow-hidden shadow-2xl shadow-black/60 min-w-[210px] ring-1 ring-pm-border/40">
              <button onClick={() => { setIsSendDropdownOpen(false); handleSendRequest('send'); }}
                className="flex items-center gap-3 w-full px-4 py-3 text-[12px] text-pm-text hover:bg-pm-hover/70 transition-colors">
                <div className="w-6 h-6 rounded-md bg-pm-accent/15 flex items-center justify-center flex-shrink-0">
                  <Send size={11} className="text-pm-accent" />
                </div>
                <div className="text-left">
                  <div className="font-medium">Send</div>
                  <div className="text-[10px] text-pm-text-muted">Execute and view response</div>
                </div>
              </button>
              <div className="h-px bg-pm-border mx-3" />
              <button onClick={() => { setIsSendDropdownOpen(false); handleSendRequest('send-and-download'); }}
                className="flex items-center gap-3 w-full px-4 py-3 cursor-pointer text-[12px] text-pm-text hover:bg-pm-hover/70 transition-colors">
                <div className="w-6 h-6 rounded-md bg-[#4ff09d]/10 flex items-center justify-center flex-shrink-0">
                  <Download size={11} className="text-[#4ff09d]" />
                </div>
                <div className="text-left">
                  <div className="font-medium">Send and download</div>
                  <div className="text-[10px] text-pm-text-muted">Save response to file</div>
                </div>
              </button>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );

  const handleRenameTab = (tabId: string, newName: string) => {
    // Renomear agora é só uma edição em memória — precisa de Save pra persistir/sincronizar,
    // igual qualquer outra alteração no request.
    // Pelo updateTabById para ser um passo de undo próprio: sem isso, o
    // Ctrl+Z da edição anterior desfazia o nome junto.
    updateTabById(tabId, { name: newName });
  };
  

  // Request "dona" do example aberto / example de origem da aba de Try —
  // mostrados no sub-header com link pra abrir.
  const exampleParentId = activeTab?.kind === 'example' ? findParentId(collections, activeTab.id) : null;
  const exampleParent = exampleParentId ? findNodeById(collections, exampleParentId) : undefined;
  const tryOriginNode = activeTab?.tryOfExampleId ? findNodeById(collections, activeTab.tryOfExampleId) : undefined;
  const tryOrigin = tryOriginNode?.type === 'example' ? tryOriginNode : undefined;

  const renderSubHeader = () => (
    <div className="h-10 flex items-center justify-between bg-pm-bg px-4 border-b border-pm-border/60 flex-shrink-0">

      <div className="flex items-center gap-2 min-w-0">
        {subHeaderPath && subHeaderPath.length > 0 && (
          <nav
            aria-label="Open item location"
            className="flex shrink items-center gap-0.5 min-w-0 overflow-hidden text-[11px] text-pm-text-muted"
          >
            {subHeaderPath.map((node, i) => (
              <span key={node.id} className="flex items-center gap-0.5 min-w-0 shrink">
                {i > 0 && <ChevronRight size={10} className="shrink-0 opacity-60" />}
                <button
                  type="button"
                  onClick={() => setFocusRequest({ id: node.id, nonce: Date.now() })}
                  title={node.name}
                  className="truncate hover:text-pm-text hover:underline cursor-pointer"
                >
                  {node.name}
                </button>
              </span>
            ))}
            <ChevronRight size={10} className="shrink-0 opacity-60" />
          </nav>
        )}
        {activeTab?.kind === 'example' && (
          <span
            className="shrink-0 rounded bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-violet-300"
            title="Saved example — sending happens in a separate Try tab"
          >
            Example
          </span>
        )}
        <EditableTitle
          key={activeTabId ?? 'none'}
          value={activeTab?.name ?? ''}
          onSave={(newName) => {
            if (activeTab?.id) {
              handleRenameTab(activeTab.id, newName);
            }
          }}
        />
        {exampleParent && (
          <button
            type="button"
            onClick={() => handleRequestSelect(exampleParent)}
            title="Open the request this example belongs to"
            className="min-w-0 truncate text-[11px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
          >
            of <span className="font-semibold">{exampleParent.method}</span> {exampleParent.name}
          </button>
        )}
        {tryOrigin && (
          <button
            type="button"
            onClick={() => handleRequestSelect(tryOrigin)}
            title="Open the example this tab was tried from"
            className="min-w-0 truncate text-[11px] text-violet-300/80 hover:text-violet-300 transition-colors cursor-pointer"
          >
            tried from example “{tryOrigin.name}”
          </button>
        )}

      </div>

      <div className="flex items-center gap-2">
        {/* Botão dividido: o Save continua a um clique, e a seta abre o que
            escreve em várias requests. O que protege do engano é a
            confirmação que lista cada alvo, não o botão estar escondido. */}
        {activeTab?.isDirty && (
          <div id="save-split-button" ref={saveMenuRef} className="relative flex items-center rounded-lg border border-pm-border bg-pm-hover/40">
            <button
              onClick={handleSaveActiveTab}
              title="Save (Ctrl+S)"
              className="flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 text-[11px] font-medium rounded-l-lg border-none bg-transparent text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
            >
              <Save size={13} />
              <span>Save</span>
            </button>

            <span className="w-px self-stretch bg-pm-border" />

            <button
              onClick={() => setSaveMenuOpen(v => !v)}
              title="More save options"
              aria-label="More save options"
              className="flex items-center px-1.5 py-1.5 rounded-r-lg border-none bg-transparent text-pm-text-muted hover:bg-pm-hover hover:text-pm-text transition-colors cursor-pointer"
            >
              <ChevronDown size={12} className={`transition-transform duration-100 ${saveMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {saveMenuOpen && (
              <div className="absolute right-0 top-[calc(100%+4px)] z-[9999] w-[260px] rounded-lg border border-pm-border bg-pm-surface p-1 shadow-2xl">
                <button
                  onClick={() => { setSaveMenuOpen(false); handleSaveToAllWithName() }}
                  className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left hover:bg-pm-hover transition-colors cursor-pointer border-none bg-transparent"
                >
                  <CopyCheck size={13} className="mt-0.5 shrink-0 text-pm-text-muted" />
                  <span className="min-w-0">
                    <span className="block text-[11.5px] font-medium text-pm-text">Save to all with this name</span>
                    <span className="block text-[10.5px] text-pm-text-muted">
                      Overwrites every request named &ldquo;{activeTab.name}&rdquo;
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Enviar e receber environments: pela Central de Sincronização, já filtrada nele. */}
        <EnvironmentSelector key={envVersion} workspace={selectedWorkspace} onOpenSync={handleOpenSyncForEnvironment} />

{/* Menu Dropdown de Ferramentas cURL */}
    <div className="relative" ref={toolsMenuRef}>
      <button
        type="button"
        onClick={() => setIsToolsMenuOpen((prev) => !prev)}
        title="cURL and code tools"
        className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg transition-all duration-150 cursor-pointer ${
          isToolsMenuOpen
            ? 'bg-pm-hover text-pm-text'
            : 'text-pm-text-muted hover:text-pm-text hover:bg-pm-hover/80'
        }`}
      >
        <Code2 size={14} />
        <MoreHorizontal size={13} />
      </button>

      {/* Popover / Menu Flutuante */}
      {isToolsMenuOpen && (
        <div className="absolute right-0 top-full mt-1.5 w-44 z-50 rounded-lg border border-pm-border bg-pm-surface p-1 shadow-xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100">
          {activeTab?.protocol !== 'grpc' && (
          <button
            type="button"
            onClick={() => {
              setIsToolsMenuOpen(false);
              setIsCurlModalOpen(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-pm-text-secondary transition-colors hover:bg-pm-hover hover:text-pm-text cursor-pointer"
          >
            <Globe size={13} className="text-pm-text-muted" />
            <span>Code Snippet</span>
          </button>
          )}

          <button
            type="button"
            onClick={() => {
              setIsToolsMenuOpen(false);
              setImportOpen(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-pm-text-secondary transition-colors hover:bg-pm-hover hover:text-pm-text cursor-pointer"
          >
            <Download size={13} className="text-pm-text-muted" />
            <span>Import cURL</span>
          </button>
        </div>
      )}
    </div>

    {/* Modais mantidos fora da estrutura do menu */}
    <CurlModal
      isOpen={isCurlModalOpen}
      onClose={() => setIsCurlModalOpen(false)}
      request={buildSnippetRequest()}
      requestWithComments={buildSnippetRequest(true) ?? undefined}
      requestName={activeTab?.name}
    />

    <ImportCurlDialog
      open={importOpen}
      onClose={() => setImportOpen(false)}
      onImport={handleImportCurl}
    />
  </div>


    </div>
  );



  // Resposta grande demais para o histórico: no lugar do body há só uma marca,
  // que não pode virar teste, example, cópia nem arquivo.
  const omittedBody = isOmittedBody(activeTab?.response?.parsedBody) ? activeTab.response.parsedBody : null;

  const renderResponseHeader = () => (
    <div className="h-10 flex items-center justify-between px-3 bg-pm-bg relative overflow-hidden flex-shrink-0">
      {isRequesting && (
        <div className="absolute top-0 left-0 w-full h-[2px] overflow-hidden">
          <div className="devflow-loader" />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-0.5 items-center shrink-0">
        {(['body', 'headers', 'tests'] as const).map((tab) => {
          const testsPassed = activeTab?.testResults?.filter(t => t.passed).length ?? 0;
          const testsTotal = activeTab?.testResults?.length ?? 0;
          return (
            <button
              key={tab}
              onClick={() => setResponseTab(tab)}
              data-panel-tab
              aria-pressed={responseTab === tab}
              className={`flex items-center gap-1.5 shrink-0 whitespace-nowrap text-[11px] font-medium px-2.5 h-7 rounded-md cursor-pointer transition-colors duration-150 capitalize
                ${responseTab === tab
                  ? 'bg-pm-hover text-pm-text'
                  : 'text-pm-text-muted hover:text-pm-text hover:bg-pm-hover/40'}`}
            >
              {tab === 'tests' ? 'Tests' : tab}
              {tab === 'tests' && testsTotal > 0 && (
                <span className={`shrink-0 min-w-[19px] text-center px-1 h-[15px] leading-[15px] rounded-full text-[10px] font-bold tabular-nums normal-case
                  ${testsPassed === testsTotal
                    ? 'bg-[#4ff09d]/15 text-[#4ff09d]'
                    : 'bg-[#ff7b7b]/15 text-[#ff7b7b]'}`}>
                  {testsPassed}/{testsTotal}
                </span>
              )}
            </button>
          );
        })}

        {responseTab === 'body' && activeTab?.response && !omittedBody && !isRequesting && (
          <>
            <div className="w-px h-4 bg-pm-hover mx-1" />

            <button
              onClick={handleToggleResponseBodyCollapse}
              title={isResponseBodyCollapsed ? 'Expand all' : 'Collapse all'}
              className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
            >
              {isResponseBodyCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
            </button>
          </>
        )}

        {responseHistory.length > 0 && !isRequesting && (
          <>
            {/* Só desenha o separador aqui se o botão de colapsar não já
                tiver desenhado um — evita dois traços colados quando os
                dois estão visíveis ao mesmo tempo. */}
            {!(responseTab === 'body' && activeTab?.response) && (
              <div className="w-px h-4 bg-pm-hover mx-1" />
            )}

            <DropdownMenu onOpenChange={(open) => open && refreshResponseHistory()}>
              <DropdownMenuTrigger asChild>
                <button
                  title="Response history"
                  className="h-6 flex items-center gap-1 px-1.5 rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
                >
                  <History size={13} />
                </button>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="start" className="w-80 bg-pm-surface border border-pm-border rounded-lg p-1">
                <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-pm-text-muted">
                  Last {responseHistory.length} responses
                </div>
                {responseHistory.map((entry, index) => {
                  const ok = entry.status >= 200 && entry.status < 300;
                  return (
                    <DropdownMenuItem
                      key={entry.savedAt}
                      onClick={() => handleLoadResponseFromHistory(entry)}
                      className="flex flex-col items-stretch gap-1 rounded-lg text-xs cursor-pointer py-2 px-2.5 outline-none focus:bg-pm-hover"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            ok ? 'bg-[#4ff09d]/15 text-[#4ff09d]' : 'bg-[#ff7b7b]/15 text-[#ff7b7b]'
                          }`}>
                            {entry.status}
                          </span>
                          <span className="text-[11px] text-pm-text-muted truncate">
                            {new Date(entry.savedAt).toLocaleTimeString()}
                          </span>
                          {index === 0 && (
                            <span className="shrink-0 rounded-full bg-pm-hover px-1.5 py-0.5 text-[9px] font-semibold text-pm-text-muted">
                              latest
                            </span>
                          )}
                        </div>
                        {typeof entry.responseTime === 'number' && (
                          <span className="shrink-0 text-[10px] text-pm-text-muted tabular-nums">
                            {entry.responseTime}ms
                          </span>
                        )}
                      </div>
                      {entry.request && (
                        <div className="flex items-center gap-1.5 min-w-0 pl-0.5">
                          <span className="shrink-0 text-[10px] font-bold text-pm-accent">
                            {entry.request.method}
                          </span>
                          <span className="text-[11px] text-pm-text-muted truncate font-mono">
                            {entry.request.urlInput || '(empty URL)'}
                          </span>
                        </div>
                      )}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>

      {/* Info + ações */}
      <div className="flex items-center gap-1.5 shrink-0">
        {(isRequesting || activeTab?.response) && (
          <div className="flex items-center gap-1.5">
            {activeTab?.response && !isRequesting && (
              <span id="response-status-badge" className={`px-2 h-6 flex items-center rounded-md border text-[11px] font-bold tracking-wide
                ${activeTab.response.status >= 200 && activeTab.response.status < 300
                  ? 'bg-[#0f3d2a] border-[#1a5c3d] text-[#4ff09d]'
                  : 'bg-[#3d1a1a] border-[#5c2a2a] text-[#ff7b7b]'}`}>
                {activeTab.response.status} {statusText(activeTab.response.status)}
              </span>
            )}

            <ResponseTimer isRequesting={isRequesting} startTime={startTime} finalTime={activeTab?.responseTime ?? 0} />

            {activeTab?.response && !omittedBody && !isRequesting && (
              <span id="response-size-badge" className="flex items-center gap-1 px-2 h-6 rounded-md bg-pm-hover/50 border border-pm-border text-[11px] font-semibold text-pm-text-secondary tabular-nums">
                <Database size={11} className="text-pm-text-muted" />
                {formatBytes(getResponseSize(activeTab.response))}
              </span>
            )}
          </div>
        )}

        {activeTab?.response && !isRequesting && (
          <>
            <div className="w-px h-4 bg-pm-hover mx-1" />

            <div className="flex items-center gap-0.5">
              {!omittedBody && (<>
              {activeTab.tryOfExampleId ? (
                <button
                  onClick={handleUpdateExampleFromResponse}
                  title="Replace the saved response of the original example with this one"
                  className="h-6 flex items-center gap-1 px-2 mr-1 rounded-md text-[11px] font-medium text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 transition-colors cursor-pointer"
                >
                  <FilePlus2 size={12} />
                  Update example
                </button>
              ) : (
                <button
                  onClick={handleSaveResponseAsExample}
                  title="Save this response as an example of the request"
                  className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
                >
                  <FilePlus2 size={13} />
                </button>
              )}

              {/* Na aba de Try o esperado é o do example: quem atualiza é o
                  "Update example" (resposta E testes). Um segundo bloco aqui
                  contradiria o do example (dois status esperados). */}
              {!activeTab.tryOfExampleId && (
              <button
                onClick={handleAddResponseAsExpected}
                title="Add as expected: writes tests for this status, the response fields and the error code in the Post-response script"
                className="h-6 flex items-center gap-1 px-2 rounded-md text-[11px] font-medium text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
              >
                <ListChecks size={13} />
                Add as expected
              </button>
              )}

              <button
                onClick={handleDownloadResponse}
                title="Save response"
                className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
              >
                <Download size={13} />
              </button>

              <button
                onClick={handleCopyResponse}
                title={copiedResponse ? 'Copied!' : 'Copy response'}
                className={`h-6 w-6 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                  copiedResponse ? 'text-[#4ff09d]' : 'text-pm-text-muted hover:text-pm-text hover:bg-pm-hover'
                }`}
              >
                <span className="relative w-[13px] h-[13px] inline-flex items-center justify-center">
                  <Copy size={13} className={`absolute transition-all duration-200 ${copiedResponse ? 'opacity-0 scale-50 rotate-12' : 'opacity-100 scale-100 rotate-0'}`} />
                  <Check size={13} className={`absolute transition-all duration-200 ${copiedResponse ? 'opacity-100 scale-100 rotate-0' : 'opacity-0 scale-50 -rotate-12'}`} />
                </span>
              </button>

              </>)}

              {confirmClearResponse ? (
                <span className="flex items-center gap-1 text-[10px] text-pm-text-muted">
                  Clear?
                  <button
                    type="button"
                    onClick={handleClearResponseBody}
                    className="rounded bg-rose-500/80 px-1.5 py-0.5 font-semibold text-white hover:bg-rose-500 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearResponse(false)}
                    className="rounded px-1.5 py-0.5 hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => setConfirmClearResponse(true)}
                  title="Clear response"
                  className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
                >
                  <Trash2 size={13} />
                </button>
              )}

              {!omittedBody && (
              <button
                onClick={handleOpenResponseInNewWindow}
                title="Open in new window"
                className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
              >
                <ExternalLink size={13} />
              </button>
              )}
            </div>
          </>
        )}

        <div className="w-px h-4 bg-pm-hover mx-1" />

        <BodyTransparencyButton />

        <div className="flex items-center gap-0.5 bg-pm-bg border border-pm-border rounded-md p-0.5">
          <button
            onClick={() => setResponseLayout('bottom')}
            title="Response embaixo"
            className={`p-1 rounded cursor-pointer transition-colors ${
              responseLayout === 'bottom' ? 'bg-pm-hover text-pm-text' : 'text-pm-text-muted hover:text-pm-text-secondary'
            }`}
          >
            <Rows2 size={12} />
          </button>
          <button
            onClick={() => setResponseLayout('side')}
            title="Response ao lado"
            className={`p-1 rounded cursor-pointer transition-colors ${
              responseLayout === 'side' ? 'bg-pm-hover text-pm-text' : 'text-pm-text-muted hover:text-pm-text-secondary'
            }`}
          >
            <Columns2 size={12} />
          </button>
        </div>
      </div>
    </div>
  );

  const renderResponseBody = () => {
    // Se o último envio desta aba falhou (erro de rede/conexão/URL inválida
    // etc — ver o catch em handleSendRequest), mostra a tela de erro em vez
    // do body — mesmo que ainda exista uma resposta ANTIGA/bem-sucedida
    // guardada em activeTab.response, senão fica parecendo que a request
    // que falhou na verdade funcionou (mostrando dado desatualizado).
    if (requestError && !isRequesting && responseTab === 'body') {
      return (
        <RequestErrorScreen
          errorMessage={requestError}
          onDebugWithAI={handleDebugWithAI}
          isDebugging={isDebugging}
          aiDebugResult={aiDebugResult}
          onViewConsole={() => setConsoleOpen(true)}
          responseHistory={responseHistory}
          onLoadFromHistory={handleLoadResponseFromHistory}
        />
      );
    }

    return (
      <div className="flex-1 bg-pm-bg overflow-hidden p-2">
        {responseTab === 'body' && (
          isRequesting ? (
            <div className="relative h-full overflow-hidden  ">
              <div className="absolute inset-0 opacity-20 pointer-events-none overflow-hidden">
                <Editor height="100%" language={responseBodyLanguage} theme={monacoTheme} beforeMount={handleMonacoBeforeMount}
                  // Sem o "Loading..." padrão do Monaco: o spinner do envio já está na tela.
                  loading={null}
                  value={responseBodyText}
                  options={{ readOnly: true, minimap: { enabled: false }, fontSize: 12, padding: { top: 10 } }} />
              </div>
              <div className="absolute inset-0 bg-pm-bg/60 backdrop-blur-[2px]" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                <DevFlowSpinner size={40} />
                <span className="text-[11px] text-pm-text-muted">{syncText.sendingRequest}</span>
              </div>
            </div>
          ) : omittedBody ? (
            <div className="h-full flex flex-col items-center justify-center gap-1 text-center text-pm-text-muted">
              <p className="text-xs font-medium">{omittedBody.reason}</p>
              <p className="text-[11px]">Only the status and headers were kept. Press Send to get the body again.</p>
            </div>
          ) : activeTab?.response ? (
            <Editor height="100%" language={responseBodyLanguage} theme={monacoTheme} beforeMount={handleMonacoBeforeMount}
              // Sem o "Loading..." padrão do Monaco, que aparecia logo depois
              // do spinner de envio enquanto o editor da resposta montava.
              loading={null}
              value={responseBodyText}
              onMount={handleResponseEditorMount}
              options={{ readOnly: true, minimap: { enabled: false }, fontSize: 12, padding: { top: 10 }, wordWrap: 'on',  scrollbar: {
              vertical: 'auto',
              horizontal: 'auto',
              verticalScrollbarSize: 8,
              horizontalScrollbarSize: 10,
              useShadows: false,
            }, }} />
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-pm-text-muted">
              <div className="w-12 h-12 rounded-2xl bg-pm-hover/50 flex items-center justify-center">
                <Globe size={22} className="opacity-40" />
              </div>
              <div className="text-center">
                <p className="text-xs font-medium text-pm-text-muted">No response yet</p>
                <p className="text-[11px] text-pm-text-muted mt-0.5">Press Send to execute the request</p>
              </div>
            </div>
          )
        )}
        {responseTab === 'headers' && (
          <div className="h-full overflow-y-auto">
            {activeTab?.response?.headers ? (
              <table className="w-full text-[12px] font-mono border-collapse">
                <tbody>
                  {Object.entries(activeTab.response.headers).map(([key, value]) => (
                    <tr key={key} className="border-b border-pm-border/70 hover:bg-pm-hover/30 transition-colors">
                      <td className="py-2 px-4 text-pm-text-muted font-semibold w-2/5 align-top">{key}</td>
                      <td className="py-2 px-4 text-[#4ff09d] break-all">{String(value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-pm-text-muted">
                <p className="text-xs">No headers available</p>
              </div>
            )}
          </div>
        )}
        {responseTab === 'tests' && (
          <div className="h-full overflow-y-auto">
            {activeTab?.testResults && activeTab.testResults.length > 0 ? (
              <div className="flex flex-col gap-1.5 p-1">
                {activeTab.testResults.map((t, i) => (
                  <button
                    type="button"
                    key={`${t.name}-${i}`}
                    onClick={() => handleOpenTestInScript(i)}
                    disabled={activeTab.kind === 'example'}
                    title={activeTab.kind === 'example' ? undefined : 'Go to this test in the script'}
                    className={`group flex w-full items-start gap-2 px-3 py-2 rounded-md border text-left text-[12px] transition-colors cursor-pointer disabled:cursor-default
                      ${t.passed
                        ? 'bg-[#0f3d2a]/30 border-[#1a5c3d]/60 hover:bg-[#0f3d2a]/50 hover:border-[#1a5c3d]'
                        : 'bg-[#3d1a1a]/30 border-[#5c2a2a]/60 hover:bg-[#3d1a1a]/50 hover:border-[#5c2a2a]'}`}
                  >
                    {t.passed ? (
                      <CheckCircle2 size={14} className="text-[#4ff09d] mt-0.5 shrink-0" />
                    ) : (
                      <XCircle size={14} className="text-[#ff7b7b] mt-0.5 shrink-0" />
                    )}
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className={`font-medium ${t.passed ? 'text-pm-text' : 'text-[#ff7b7b]'}`}>
                        {t.name}
                        {t.phase === 'pre-request' && (
                          <span
                            title="This pm.test is in the Pre-request script (it ran before the request was sent)"
                            className="ml-2 rounded bg-pm-hover px-1.5 py-px align-middle text-[9.5px] font-semibold uppercase tracking-wide text-pm-text-muted"
                          >
                            Pre-request
                          </span>
                        )}
                      </span>
                      {!t.passed && t.message && <TestFailureDiff message={t.message} />}
                    </div>
                    {activeTab.kind !== 'example' && (
                      <span className="ml-auto flex shrink-0 items-center gap-1 self-center text-[10.5px] text-pm-text-muted opacity-0 transition-opacity group-hover:opacity-100">
                        <Code2 size={12} />
                        Open in script
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-pm-text-muted">
                <p className="text-xs">
                  {activeTab?.scripts?.postResponse?.trim()
                    ? 'No pm.test(...) was executed in this script.'
                    : 'No tests defined. Use pm.test(name, fn) in the Post-response script.'}
                </p>
              </div>
            )}
          </div>
        )}

      </div>
    );
  }
  
  return (
    <div id="app-root" className="h-screen w-screen flex flex-col bg-pm-bg text-pm-text font-sans overflow-hidden select-none">
      <TitleBar
        leftContent={
          <>
            <WorkspaceSelector
              selectedWorkspace={selectedWorkspace}
              isSynced={isWorkspaceSynced}
              canChangeWorkspace={canChangeWorkspace}
              onSelectWorkspace={handleSelectWorkspace}
              onCreateWorkspace={handleCreateWorkspace}
              onRenameWorkspace={handleRenameWorkspaceLocal}
                onDeleteWorkspace={handleDeleteWorkspace}
                onSyncWorkspace={handleSyncWorkspace}
                onOpenCommitHistory={handleOpenCommitHistory}
            />

            <GitHubSync
              ref={githubSyncRef}
              workspace={selectedWorkspace}
              currentCollections={collections}
              currentEnvironments={environments}
              onImportWorkspace={handleImportWorkspaceFromGitHub}
              onSyncStatusChange={handleSyncStatusChange}
              onPullWorkspaceData={handlePullWorkspaceData}
              // "Não sincronizado" agora cobre dois casos: aba com edição
              // não salva E conteúdo salvo local esperando push — sem o
              // segundo, um Pull sobrescreveria trabalho salvo sem avisar.
              hasUnsyncedChanges={tabs.some(t => t.isDirty) || hasPendingPush}
              hasPendingPush={hasPendingPush}
              pendingPushSummary={pendingPush}
              onPullWithReview={handlePullWorkspaceWithReview}
              onReviewSnapshot={handleReviewSnapshot}
              onConflictPreview={handleConflictPreview}
              onShowConflictHistory={() => void handleShowConflictHistory()}
              onPullMarkers={handlePullMarkers}
              onRemoteWorkspaceDeleted={handleRemoteWorkspaceDeleted}
            />

            <div className="w-[1px] h-3 bg-pm-border ml-2"></div>

            <TabSessionSelector
              sessions={tabSessions}
              workspace={selectedWorkspace}
              onLeaveSession={handleLeaveSession}
              currentSessionId={currentSessionId}
              isCurrentSessionDirty={isCurrentSessionDirty}
              onUpdateCurrentSession={handleUpdateCurrentSession}
              onLoadSession={handleLoadSessionAsk}
              onDeleteSession={handleDeleteSession}
              onRenameSession={handleRenameSession}
              onDuplicateSession={handleDuplicateSession}
              onTogglePinSession={handleTogglePinSession}
              onConvertToFlow={handleConvertSessionToFlow}
              onNewSession={handleNewSession}
              currentTabCount={tabs.length}
              hasUnsavedTabs={tabs.some(t => t.isDirty)}
            />
          </>
        }
        rightContent={
          <>
            <button
              onClick={handleToggleAlwaysOnTop}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                alwaysOnTop ? 'text-amber-400 hover:text-amber-300 bg-amber-400/10 hover:bg-amber-400/15' : 'text-pm-text-muted hover:text-pm-text hover:bg-pm-hover/80'
              }`}
              title={alwaysOnTop ? 'Unpin window (always on top)' : 'Pin window on top of others'}
            >
              {alwaysOnTop ? <Pin size={16} className="fill-amber-400/30" /> : <PinOff size={16} />}
            </button>
            <button
              onClick={() => setSettingsOpen(true)}
              className="p-1.5 rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover/80 transition-colors cursor-pointer"
              title="Settings"
            >
              <Settings size={16} />
            </button>
            <UserBadge/>
          </>
        }
      />

      <div className="flex flex-1 overflow-hidden">
        <ResizablePanelGroup groupRef={sidebarGroupRef} orientation="horizontal" className="flex-1">
          <ResizablePanel id="sidebar-panel" defaultSize={20} minSize={0} className="bg-pm-bg">
            <Sidebar
              collections={collections}
              pendingPushIds={pendingCollectionIds}
              pendingChanges={pendingDetails}
              workspaceKey={selectedWorkspace}
              //update git v2
              setCollections={setCollections}
              activeId={activeTabId || undefined}
              onRequestSelect={handleRequestSelect}
              onOpenRequestDocs={handleOpenRequestDocs}
              onOpenAiPanel={handleAskAiAboutScript}
              onOpenAllRequests={handleOpenAllRequests}
              onRenameItem={handleRenameFromTree}
              onRunCollection={(item) => setRunnerItemId(item.id)}
              onLoadTestItem={setLoadTestItem}
              // Receber/enviar: atalhos pra Central filtrada no item. O "Enviar
              // esta pasta/request…" abre na aba "Para enviar", com o botão de
              // enviar só ele — tudo passa pela Central.
              onOpenSync={(item) => handleOpenSyncFor(item)}
              onPushCollection={handleOpenSyncToSend}
              onAddExampleItem={handleRequestSelect}
              folderPickMode={!!flowPickerSession || !!savePickerTab}
              pickerLabel={
                savePickerTab
                  ? `Select a folder to save "${savePickerTab.name}"`
                  : flowPickerSession
                    ? `Select a folder to create the "${flowPickerSession.name}" flow`
                    : undefined
              }
              onPickFolder={savePickerTab ? handlePickSaveFolder : handlePickFlowFolder}
              onCancelPicker={savePickerTab ? handleCancelSavePicker : handleCancelFlowPicker}
              markers={markers}
              onMarkersChange={handleMarkersChange}
              focusRequest={focusRequest}
              treeRowHeight={skins.find(s => s.id === skinId)?.treeRowHeight}
            />
          </ResizablePanel>
          
          <ResizableHandle className="w-px bg-pm-hover hover:bg-pm-accent/60 transition-colors data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 before:hidden after:w-2" />

          <ResizablePanel id="main-panel" defaultSize={80}>
            <div className="flex flex-col h-full overflow-hidden bg-pm-bg">

          <div id="tab-bar">
            <TabBar
              tabs={tabs}
              activeTabId={activeTabId}
              onTabClick={setActiveTabId}
              onTabClose={handleCloseTab}
              onTabsReorder={setTabs}
              onNewTab={handleNewTab}
              onCloseOthers={handleCloseOthers}
              onCloseToRight={handleCloseToRight}
              onCloseAll={handleCloseAllTabs}
              currentSessionId={currentSessionId}
              onUpdateCurrentSession={handleUpdateCurrentSession}
              groups={liveTabGroups}
              onGroupsChange={setTabGroups}
              onAddAllTabsToFlow={handleAddAllTabsToFlow}
            />
          </div>

              {activeTab ? (
                // data-request-area: onde Ctrl+Enter e Ctrl+Z são da request
                // (ver lib/requestShortcuts).
                <div data-request-area className="flex-1 flex flex-col min-h-0 overflow-hidden">
                  {renderSubHeader()}
                  <ResizablePanelGroup
                    key="active-tab-group"
                    groupRef={requestGroupRef}
                    orientation={responseLayout === 'side' ? 'horizontal' : 'vertical'}
                    onLayoutChanged={handleRequestLayoutChanged}
                    className="flex-1 min-h-0"
                  >
                <ResizablePanel
                  id="request-panel"
                  defaultSize={getRequestPanelSize(activeTabId)}
                  minSize={20}
                  className="flex flex-col min-h-0 overflow-hidden"
                >
                    {activeTab.protocol === 'grpc' ? (
                      <GrpcRequestPanel
                        tabId={activeTab.id}
                        grpc={activeTab.grpc ?? emptyGrpcRequest()}
                        onChange={updateActiveGrpc}
                        docs={{
                          id: activeTab.id,
                          value: activeTab.description ?? '',
                          onChange: description => updateActiveTab({ description }),
                          open: activeTab.activeRequestTab === 'docs',
                          unsaved: !!activeTab.isDirty,
                          onOpenChange: open => updateActiveTab({ activeRequestTab: open ? 'docs' : 'body' }),
                          aiPrompt: buildActiveDocsPrompt,
                          onOpenAiPanel: handleAskAiAboutScript,
                        }}
                        onRun={handleGrpcRun}
                        onSend={handleGrpcSendOnStream}
                        onEndStream={handleGrpcEndStream}
                        onCancel={handleGrpcCancel}
                        isInvoking={isRequesting}
                        stream={activeTab.grpcStream}
                        resolve={resolveWithActiveEnv}
                      />
                    ) : (
                    <>
                    {renderUrlBar()}
                    <div className="flex-1 min-h-0 w-full overflow-hidden flex flex-col">
                      <RequestEditor
                        activeTab={activeTab}
                        updateActiveTab={updateActiveTab}
                        syncActiveTab={syncActiveTab}
                        docsAiPrompt={buildActiveDocsPrompt}
                        onOpenAiPanel={handleAskAiAboutScript}
                        requestBodyValue={activeTab.requestBodyValue}
                        requestHeadersValue={activeTab.requestHeadersValue}
                        updateRequestScript={updateRequestScript}
                        setRequestBodyValue={val => updateActiveTab({ requestBodyValue: val })}
                        setRequestHeadersValue={val => {
                          // Assinatura de updater do React: o valor pode vir
                          // pronto ou como função do valor anterior. O cast
                          // pra `Function` que havia aqui era desnecessário —
                          // o próprio typeof já estreita a união declarada na
                          // prop.
                          const next =
                            typeof val === 'function'
                              ? val(activeTab.requestHeadersValue)
                              : val;
                          updateActiveTab({ requestHeadersValue: next });
                        }}
                        bodyType={activeTab.bodyType}
                        setBodyType={type => updateActiveTab({ bodyType: type })}
                        auth={activeTab.auth}
                        setAuth={updateRequestAuth}
                        preRequestScriptError={activeRequestState.preRequestScriptError}
                        postResponseScriptError={activeRequestState.postResponseScriptError}
                      />
                    </div>
                    </>
                    )}
                  </ResizablePanel>

                  {/* Divisor */}
                <ResizableHandle
                  className="bg-pm-hover hover:bg-pm-accent/60 transition-colors
                    data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full
                    data-[panel-group-direction=horizontal]:w-px data-[panel-group-direction=horizontal]:h-full
                    focus-visible:bg-pm-accent/60 focus-visible:ring-0 focus-visible:ring-offset-0 before:hidden after:w-2 after:h-2"
                />

                  <ResizablePanel
                  id="response-panel"
                  defaultSize={100 - getRequestPanelSize(activeTabId)}
                    //defaultSize={getPanelSizes(activeTabId)[1]}
                    className="flex flex-col min-h-0 overflow-hidden bg-pm-bg"
                  >
                    {activeTab.protocol === 'grpc' ? (
                      <GrpcResponsePanel
                        result={activeTab.grpcResult}
                        stream={activeTab.grpcStream}
                        error={requestError}
                        isInvoking={isRequesting}
                        responseLayout={responseLayout}
                        onLayoutChange={setResponseLayout}
                      />
                    ) : activeTab.kind === 'example' ? (
                      <ExampleResponseEditor
                        tabId={activeTab.id}
                        draft={activeTab.exampleDraft ?? toExampleDraft(findNodeById(collections, activeTab.id)?.example)}
                        onChange={exampleDraft => updateActiveTab({ exampleDraft })}
                        onTry={handleTryExample}
                        responseLayout={responseLayout}
                        onLayoutChange={setResponseLayout}
                      />
                    ) : (
                      <>
                        {renderResponseHeader()}
                        {renderResponseBody()}
                      </>
                    )}
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
                 ) : (
                <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                  {renderSubHeader()}
                  <ResizablePanelGroup key="empty-state-group" orientation={responseLayout === 'side' ? 'horizontal' : 'vertical'} className="flex-1 min-h-0">
                    <ResizablePanel id="empty-request-panel" defaultSize={50} minSize={20} className="flex flex-col min-h-0 overflow-hidden">
                      {renderUrlBar()}
                      <div className="flex-1 flex items-center justify-center text-pm-text-muted min-h-0">
                        <div className="text-center">
                          <div className="w-14 h-14 rounded-2xl bg-pm-hover/40 flex items-center justify-center mx-auto mb-3">
                            <Plus size={20} className="opacity-40" />
                          </div>
                          <p className="text-xs font-medium text-pm-text-muted">Open a request to get started</p>
                          <p className="text-[11px] text-pm-text-muted mt-1">Click + to create a new tab</p>
                        </div>
                      </div>
                    </ResizablePanel>
                    <ResizableHandle className="h-px bg-pm-hover hover:bg-pm-accent/60 transition-colors data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 before:hidden after:w-2 after:h-2" />

                    <ResizablePanel id="empty-response-panel" defaultSize={50} className="flex flex-col min-h-0 overflow-hidden bg-pm-bg">
                      {renderResponseHeader()}
                      {renderResponseBody()}
                    </ResizablePanel>
                  </ResizablePanelGroup>
                </div>
              )}
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>

        {/* Painel do Claude: fica fora do ResizablePanelGroup de propósito
            — largura fixa, pra não competir com os tamanhos salvos dos
            painéis de request/response. */}
        <ClaudeChatPanel
          open={claudePanelOpen}
          onClose={() => setClaudePanelOpen(false)}
          chat={claudeChat}
          mcpEnabled={mcp.enabled}
          draftPrompt={claudeDraftPrompt}
        />
</div>

      <div id="status-bar" className="h-6 flex items-center justify-between px-1 bg-pm-hover/40 text-pm-text-secondary text-[11px] font-medium select-none flex-shrink-0 border-t border-pm-border">
        <div className="flex items-center h-full">
          <button
            onClick={toggleSidebar}
            title={sidebarCollapsed ? 'Mostrar sidebar' : 'Ocultar sidebar'}
            className={`h-full px-2 flex items-center gap-1 cursor-pointer transition-colors ${
              sidebarCollapsed ? 'bg-pm-hover' : 'hover:bg-pm-hover'
            }`}
          >
            <PanelLeft size={13} />
          </button>


          <button
            onClick={() => setClaudePanelOpen(prev => !prev)}
            title="Ask Claude about this workspace"
            className={`h-full px-2 flex items-center gap-1 cursor-pointer transition-colors ${
              claudePanelOpen ? 'bg-pm-row-active' : 'hover:bg-pm-hover'
            }`}
          >
            <Sparkles size={11} />
            <span>Claude</span>
          </button>

          <McpStatusIndicator
            mcp={mcp}
            onOpen={() => {
              setSettingsSection('mcp');
              setSettingsOpen(true);
            }}
          />

          <button
            onClick={() => setConsoleOpen(prev => !prev)}
            title="Open application console"
            className={`h-full px-2 flex items-center gap-1 cursor-pointer transition-colors ${
              consoleOpen ? 'bg-pm-row-active' : 'hover:bg-pm-hover'
            }`}
          >
            <span>Console</span>
            {logs.length > 0 && (
              <span className="text-[9px] bg-pm-row-active px-1 rounded-full font-bold leading-none">
                {logs.length}
              </span>
            )}
          </button>
        </div>

        <GamerRun />

        <div className="flex items-center h-full">
          <button
            onClick={() => { setConsoleFilter('warn'); setConsoleOpen(true); }}
            className="h-full px-2 flex items-center gap-1 cursor-pointer hover:bg-pm-hover transition-colors"
            title="Avisos"
          >
            <AlertTriangle size={12} className={consoleWarningCount > 0 ? 'text-amber-400' : undefined} />
            <span>{consoleWarningCount}</span>
          </button>
          <button
            onClick={() => { setConsoleFilter('error'); setConsoleOpen(true); }}
            className="h-full px-2 flex items-center gap-1 cursor-pointer hover:bg-pm-hover transition-colors"
            title="Erros"
          >
            <XCircle size={12} className={consoleErrorCount > 0 ? 'text-red-400' : undefined} />
            <span>{consoleErrorCount}</span>
          </button>

          <div className="w-px h-3 bg-pm-hover mx-1" />

          <div className="flex items-center h-full gap-0.5">
            <button
              onClick={() => setResponseLayout('bottom')}
              title="Response embaixo"
              className={`h-full px-1.5 flex items-center cursor-pointer transition-colors ${
                responseLayout === 'bottom' ? 'bg-pm-row-active text-pm-text' : 'text-pm-text-muted hover:bg-pm-hover hover:text-pm-text-secondary'
              }`}
            >
              <Rows2 size={12} />
            </button>
            <button
              onClick={() => setResponseLayout('side')}
              title="Response ao lado"
              className={`h-full px-1.5 flex items-center cursor-pointer transition-colors ${
                responseLayout === 'side' ? 'bg-pm-row-active text-pm-text' : 'text-pm-text-muted hover:bg-pm-hover hover:text-pm-text-secondary'
              }`}
            >
              <Columns2 size={12} />
            </button>
          </div>

          {/* Fica sempre visível, inclusive em 100%: agora ele não é só um
              indicador de "está fora do normal", é o caminho pra escolher o
              nível — escondido em 100% não haveria como abrir a lista. */}
          <div className="w-px h-3 bg-pm-hover mx-1" />
          <ZoomControl zoom={zoom} onChange={setZoom} />

          {/* Widgets contribuídos por extensões, cada um num iframe isolado
              (ver ExtensionSlot). O relógio + calculadora de diferença de
              datas que ficava aqui virou uma extensão embutida
              (src/extensions/builtin/dateDiffExtension.ts) — dá pra
              desativar em Settings → Extensions. */}
          <div className="w-px h-3 bg-pm-hover mx-1" />
          <ExtensionSlot host={extensionHost} slot="statusBar" />
        </div>
      </div>

      {consoleOpen && (
        <div
          style={{ height: consoleHeight }}
          className="relative flex flex-col font-mono text-[12px] bg-pm-bg border-t border-pm-border flex-shrink-0"
        >
          <div
            onMouseDown={handleConsoleResizeStart}
            className="absolute top-0 left-0 right-0 h-1 -translate-y-1/2 cursor-row-resize z-10 hover:bg-pm-accent/60 transition-colors"
          />
          <div className="flex items-center gap-2 px-2 py-1.5 bg-pm-bg border-b border-pm-border/60 flex-shrink-0">
            <div className="flex items-center gap-0.5">
              {([
                { key: 'all', label: 'All', count: logs.length },
                { key: 'log', label: 'Log', count: logs.filter(l => l.level === 'log').length },
                { key: 'info', label: 'Info', count: logs.filter(l => l.level === 'info').length },
                { key: 'warn', label: 'Warn', count: consoleWarningCount },
                { key: 'error', label: 'Error', count: consoleErrorCount },
              ] as const).map(f => (
                <button
                  key={f.key}
                  onClick={() => setConsoleFilter(f.key)}
                  className={`text-[10px] font-semibold px-2 py-1 rounded-md cursor-pointer transition-colors ${
                    consoleFilter === f.key
                      ? 'bg-pm-hover text-pm-text'
                      : 'text-pm-text-muted hover:text-pm-text-secondary hover:bg-pm-hover/60'
                  }`}
                >
                  {f.label}{f.count > 0 ? ` (${f.count})` : ''}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 flex-1 min-w-0 max-w-[220px] h-6 px-2 rounded-md bg-pm-hover border border-pm-border">
              <Search size={11} className="text-pm-text-muted shrink-0" />
              <input
                value={consoleSearch}
                onChange={e => setConsoleSearch(e.target.value)}
                placeholder="Filter logs..."
                className="bg-transparent flex-1 min-w-0 text-[11px] text-pm-text-secondary outline-none placeholder:text-pm-text-muted"
              />
            </div>

            <div className="ml-auto flex items-center gap-1">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(filteredLogs.map(l => l.message).join('\n'));
                  } catch (e) { console.log('Copy logs error:', e); }
                }}
                disabled={filteredLogs.length === 0}
                className="text-[10px] text-pm-text-muted hover:text-pm-text-secondary transition-colors px-2 py-0.5 rounded hover:bg-pm-hover cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Copy all
              </button>
              <button
                onClick={() => setLogs([])}
                className="text-[10px] text-pm-text-muted hover:text-pm-text-secondary transition-colors px-2 py-0.5 rounded hover:bg-pm-hover cursor-pointer"
              >
                Clear
              </button>
              <button
                onClick={() => setConsoleOpen(false)}
                title="Close console"
                className="p-0.5 rounded text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div ref={consoleLogListRef} className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {filteredLogs.length === 0
              ? (
                <div className="text-pm-text-muted italic p-6 text-center text-[11px]">
                  {logs.length === 0 ? 'No logs captured' : 'No logs match this filter'}
                </div>
              )
              : filteredLogs.map(log => {
                  const meta: Record<ConsoleLogLevel, { icon: React.ReactNode; border: string; text: string }> = {
                    log:   { icon: <Terminal size={11} className="text-pm-text-muted" />,     border: 'border-pm-border',  text: 'text-pm-text-secondary' },
                    info:  { icon: <Info size={11} className="text-pm-accent" />,         border: 'border-pm-accent', text: 'text-pm-text-secondary' },
                    warn:  { icon: <AlertTriangle size={11} className="text-amber-400" />, border: 'border-amber-500', text: 'text-amber-200' },
                    error: { icon: <XCircle size={11} className="text-red-400" />,        border: 'border-red-500',   text: 'text-red-300' },
                  };
                  const sourceLabel: Record<ConsoleLogSource, string> = {
                    response: 'Response',
                    script: 'Script',
                    system: 'System',
                    mcp: 'MCP',
                  };
                  const m = meta[log.level];
                  const time = new Date(log.timestamp).toLocaleTimeString('en-US', { hour12: false }) +
                    '.' + String(log.timestamp % 1000).padStart(3, '0');
                  const isExpanded = expandedLogIds.has(log.id);
                  const copyText = log.detail ? `${log.message}\n\n${log.detail}` : log.message;
                  return (
                    <div
                      key={log.id}
                      className={`group flex flex-col gap-1 border-l-2 ${m.border} pl-2.5 pr-1.5 py-1 hover:bg-pm-hover/40 transition-colors rounded-r`}
                    >
                      <div className="flex items-start gap-2">
                        <span className="shrink-0 mt-[1px]">{m.icon}</span>
                        <span className="shrink-0 text-[10px] text-pm-text-muted tabular-nums mt-[1px]">{time}</span>
                        {log.requestName && (
                          <span className="shrink-0 text-[10px] font-semibold text-pm-text-muted bg-pm-hover/70 rounded px-1.5 py-[1px] mt-[0.5px] max-w-[140px] truncate" title={log.requestName}>
                            {log.requestName}
                          </span>
                        )}
                        {log.status !== undefined && (
                          <span className={`shrink-0 text-[10px] font-bold tabular-nums rounded px-1.5 py-[1px] mt-[0.5px] ${
                            log.status >= 500 ? 'bg-[#3d1a1a] text-[#ff7b7b]' : 'bg-[#3d2a1a] text-[#e5c07b]'
                          }`}>
                            {log.status}
                          </span>
                        )}
                        {log.source && (
                          <span className="shrink-0 text-[9px] uppercase tracking-wide text-pm-text-muted mt-[2px]">
                            {sourceLabel[log.source]}
                          </span>
                        )}
                        <pre className={`flex-1 min-w-0 whitespace-pre-wrap break-words text-[11px] font-mono ${m.text}`}>
                          {log.message}
                        </pre>
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(copyText);
                              setCopiedLogId(log.id);
                              setTimeout(() => setCopiedLogId(prev => (prev === log.id ? null : prev)), 1200);
                            } catch (e) { console.log('Copy log error:', e); }
                          }}
                          className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded text-pm-text-muted hover:text-pm-text hover:bg-pm-hover cursor-pointer"
                          title="Copy"
                        >
                          {copiedLogId === log.id ? <Check size={11} className="text-[#4ff09d]" /> : <Copy size={11} />}
                        </button>
                      </div>
                      {log.detail && (
                        <div className="pl-5">
                          <button
                            onClick={() => toggleLogExpanded(log.id)}
                            className="flex items-center gap-1 text-[10px] text-pm-text-muted hover:text-pm-text-secondary transition-colors cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                            {isExpanded ? 'Hide details' : 'Show details'}
                          </button>
                          {isExpanded && (
                            <pre className="mt-1 whitespace-pre-wrap break-words text-[10px] font-mono text-pm-text-muted bg-pm-hover border border-pm-border rounded p-2 max-h-64 overflow-y-auto">
                              {log.detail}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
            }
          </div>
        </div>
      )}

<SettingsModal
  isOpen={settingsOpen}
  requestedSection={settingsSection}
  onClose={() => {
    setSettingsOpen(false);
    setSettingsSection(undefined);
  }}
  mcp={mcp}
  extensionHost={extensionHost}
  collections={collections}
  onApplySecrets={handleApplySecrets}
  onJumpToItem={handleJumpToItem}
  environmentVariables={activeEnv ? activeEnv.values : null}
  onReplaceAllFromGitHub={() => githubSyncRef.current?.replaceAllFromGitHub() ?? Promise.resolve()}
/>

{/* Confirmação do "Save to all". Lista ONDE cada cópia está: duas requests
    com o mesmo nome podem ser o mesmo passo duplicado — ou coisas
    diferentes que por acaso se chamam igual, e aí sobrescrever é perda. */}
{saveAllTargets && activeTab && (() => {
  const activeTabInTree = !!findNodeById(collections, activeTab.id);
  return (
  <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/60 backdrop-blur-sm">
    <ModalCard className="w-[460px] max-h-[70vh] flex flex-col" onClose={() => setSaveAllTargets(null)} closeLabel="Cancel">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-pm-border">
        <CopyCheck size={15} className="text-amber-400" />
        <span className="text-[13px] font-semibold text-pm-text">
          {activeTabInTree
            ? `Save to ${saveAllTargets.length + 1} requests?`
            : `Overwrite ${saveAllTargets.length} request${saveAllTargets.length === 1 ? '' : 's'}?`}
        </span>
      </div>

      <div className="px-4 py-3 flex flex-col gap-2 overflow-y-auto">
        <p className="text-[12px] text-pm-text-muted leading-relaxed">
          {activeTabInTree
            ? 'The current tab will be saved, and the same content will overwrite every other request named'
            : "The current tab isn't in a collection and stays unsaved. Its content will overwrite every request named"}{' '}
          <span className="font-mono text-pm-text">{activeTab.name}</span>.
          There is no undo.
        </p>
        <div className="flex flex-col gap-1">
          {saveAllTargets.map(target => (
            <div key={target.id} className="text-[11px] font-mono text-pm-text-secondary truncate">
              {target.path.join(' / ') || '(root)'}
            </div>
          ))}
        </div>
      </div>

      <div className="flex gap-2 px-4 py-3 border-t border-pm-border bg-pm-hover/20">
        <button
          onClick={() => setSaveAllTargets(null)}
          className="flex-1 h-[32px] rounded-md text-xs font-semibold border border-pm-border bg-pm-hover text-pm-text hover:bg-pm-row-active transition-colors cursor-pointer"
        >
          Cancel
        </button>
        <button
          onClick={confirmSaveToAllWithName}
          className="flex-1 h-[32px] rounded-md text-xs font-semibold border-none bg-[#f26b3a] text-white hover:bg-[#f26b3a]/90 transition-colors cursor-pointer"
        >
          Overwrite {saveAllTargets.length}
        </button>
      </div>
    </ModalCard>
  </div>
  );
})()}

<SyncListDialog
  open={!!syncList}
  title={syncList?.title ?? ''}
  subtitle={syncList?.subtitle}
  sections={syncList?.sections ?? []}
  onClose={() => setSyncList(null)}
  actions={
    syncList?.pushNow ? (
      <button
        onClick={() => {
          setSyncList(null);
          void runPushRef.current?.({ workspace: selectedWorkspaceRef.current, scope: { kind: 'workspace' }, mode: 'normal' });
        }}
        className="h-7 px-3 rounded-md text-xs font-semibold text-white bg-[#f26b3a] hover:bg-[#f26b3a]/90 transition-colors cursor-pointer"
      >
        {syncText.pushNow}
      </button>
    ) : undefined
  }
/>

{/* Abrindo outro workspace (quando demora): o carregamento padrão, por
    cima do app — o que estava na tela é do workspace anterior. */}
{switchingWorkspace && (
  <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-pm-bg/80 backdrop-blur-[2px] animate-in fade-in duration-150">
    <DevFlowLoader
      label={syncText.switchingWorkspace(switchingWorkspace.split(/[\\/]/).pop() || switchingWorkspace)}
      detail={syncText.switchingWorkspaceSub}
      size={64}
    />
  </div>
)}

{/* Agente pedindo pra enviar a um endereço novo ou rodar um script dele. */}
<McpApprovalDialog />

{/* Print e gravação de tela: atalhos configuráveis em Settings → Shortcuts
    (padrão F9 / Shift+F9). */}
{scrimMode === 'photo' && (
  <ScreenshotScrim
    onClose={() => setScrimMode('none')}
    onError={message => pushLog('error', `Print scrim: ${message}`, { source: 'system' })}
  />
)}
{scrimMode === 'video' && (
  <ScreenRecorder
    recovered={recoveredVideo}
    onClose={() => { setScrimMode('none'); setRecoveredVideo(null); }}
    onError={message => pushLog('error', `Gravação de tela: ${message}`, { source: 'system' })}
  />
)}

{/* Central de Sincronização: abre pelo indicador da barra (store
    lib/sync/syncCenterStore). */}
<SyncCenter
  workspace={selectedWorkspace}
  loadOverview={handleSyncOverview}
  discard={handleSyncDiscard}
  discardAll={handleSyncDiscardAll}
  openItem={handleSyncOpenItem}
  lastChangeOf={handleSyncCenterLastChange}
  runAction={runSyncAction}
  cancelAction={handleSyncCancel}
  openSettings={() => githubSyncRef.current?.openSettings()}
/>

<SyncDiffDialog
  open={diffOpen}
  workspace={pushWorkspaceAfterDiff ?? selectedWorkspace}
  nodes={diffNodes}
  pendingCollectionIds={reviewPendingIds}
  base={diffSnapshotLabel ? null : diffBase}
  collectionNames={diffNames}
  markerCatalog={markers}
  mode={diffPushPending ? 'push' : 'pull'}
  restoreCommit={diffSnapshotLabel ?? undefined}
  initialConflictsOnly={diffConflictsOnly}
  extraConflictIds={diffTarget === 'environments' ? diffEnvKeepMine ?? undefined : undefined}
  baseVersionOf={diffTarget === 'collections' && !diffSnapshotLabel ? handleSyncedVersion : undefined}
  whoChangedItem={diffTarget === 'collections' && !diffSnapshotLabel ? handleWhoChangedItem : undefined}
  onShowHistory={() => void handleShowConflictHistory()}
  lastChangeOf={diffSnapshotLabel ? undefined : handleLastRemoteChange}
  onClose={() => {
    // Fechar sem aplicar desiste também do envio que esperava a mescla.
    // Sem isto, o alvo ficaria guardado e uma comparação futura, de outra
    // collection, dispararia um push que ninguém pediu. Vale pros QUATRO
    // tipos de envio pendente — antes só o de uma collection era limpo, e
    // um "Pull" revisado depois de um push cancelado reenviava o workspace.
    // Hoje é um pendente só (reviewPush).
    setReviewPush(null)
    setDiffLocalOverride(null)
    setPendingEnvReview(null)
    setDiffReviewScope(null)
    setDiffSnapshotLabel(null)
    setDiffConflictsOnly(false)
    setDiffEnvKeepMine(null)
    setDiffOpen(false)
    commitMessageRef.current = null
    // Revisão aberta pela Central e fechada sem aplicar: volta pra Central,
    // com o que já tinha sido dito antes dela (o receber que parou no conflito).
    const resume = takeResumeAfterReview()
    if (resume) {
      openSyncCenter({
        tab: resume.tab,
        filter: resume.filter,
        ...(resume.messages.length > 0
          ? { result: { result: resume.messages.some(m => m.type === 'error') ? 'failed' : 'done', messages: resume.messages } }
          : {}),
      })
    }
  }}
  onApply={handleApplyDiffAndReturn}
/>

<CollectionRunnerPanel
  item={runnerItem}
  open={!!runnerItem}
  onClose={() => setRunnerItemId(null)}
  onUpdateRequestScript={(requestId, phase, value) => {
    // Mesmo caminho de uma edição de fora (MCP): a aba aberta dessa request,
    // sem edição, passa a mostrar o script novo; com edição, o Save junta
    // as duas. Antes só a árvore mudava, e o Save seguinte da aba gravava o
    // script antigo por cima (ex. o "Add as expected" do Runner sumia).
    const current = findNodeById(collectionsRef.current, requestId);
    const next = current ? findNodeById(setRequestScript([current], requestId, phase, value), requestId) : null;
    if (next) void handleMcpUpdateCollectionItem(requestId, next);
    else setCollections(prev => setRequestScript(prev, requestId, phase, value));
  }}
  onUpdateRequestUrl={(requestId, url) => {
    // Igual aos scripts acima: a aba aberta dessa request também recebe a URL
    // nova (sem edição, recarrega; com edição, o Save junta) — antes o Save
    // dela gravava a URL antiga por cima da troca feita no Runner.
    const current = findNodeById(collectionsRef.current, requestId);
    const next = current ? findNodeById(setRequestUrl([current], requestId, url), requestId) : null;
    if (next) void handleMcpUpdateCollectionItem(requestId, next);
    else setCollections(prev => setRequestUrl(prev, requestId, url));
  }}
  onOpenTextInNewWindow={handleOpenTextInNewWindow}
  onAskAiAboutScript={handleAskAiAboutScript}
/>
<LoadTestPanel item={loadTestItem} open={!!loadTestItem} onClose={() => setLoadTestItem(null)} />
{quickSwitcherOpen && (
  <QuickSwitcher
    items={collections}
    onClose={() => setQuickSwitcherOpen(false)}
    onSelect={item => handleJumpToItem(item.id)}
  />
)}

      {pendingClose && (
        <div
          className="fixed inset-0 z-[10001] flex items-start justify-center pt-[18vh] pointer-events-none"
        >
          <ModalCard onClose={handlePendingCloseCancel} closeLabel="Cancel" className="pointer-events-auto w-[400px] bg-pm-sidebar shadow-[0_16px_48px_-8px_rgba(0,0,0,0.6)] animate-in fade-in slide-in-from-top-2 duration-150">
            <div className="flex items-start gap-3 px-4 pt-4 pb-3">
              <span className="w-8 h-8 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center flex-shrink-0">
                <AlertTriangle size={15} />
              </span>
              <div className="flex flex-col gap-0.5 min-w-0 pt-0.5">
                <span className="text-[13.5px] font-semibold text-pm-text">
                  Unsaved changes
                </span>
                <span className="text-[11.5px] text-pm-text-muted leading-relaxed">
                  {pendingClose.dirtyTabs.length === 1
                    ? `Do you want to save the changes you made to "${pendingClose.dirtyTabs[0].name}"?`
                    : `Do you want to save the changes made to ${pendingClose.dirtyTabs.length} tabs?`}
                </span>

                {/* O que exatamente vai ser gravado. Sem isto o aviso pede uma
                    decisão sobre algo que não mostra, e o caminho seguro vira
                    sempre "Save" — inclusive quando a alteração foi sem
                    querer. */}
                {pendingClose.dirtyTabs.length === 1 && (() => {
                  const labels = pendingChanges.get(pendingClose.dirtyTabs[0].id) ?? [];
                  if (labels.length === 0) return null;
                  return (
                    <span className="mt-1 text-[11.5px] text-pm-text-secondary">
                      Changed: <span className="text-pm-text">{describeChanges(labels)}</span>
                    </span>
                  );
                })()}
              </div>
            </div>

            {pendingClose.dirtyTabs.length > 1 && (
              <div className="mx-4 mb-1 max-h-[130px] overflow-y-auto rounded-lg border border-pm-border bg-pm-hover">
                {/* Clicar leva à aba, SEM fechar o aviso: o fundo dele é
                    pointer-events-none, então o app atrás continua vivo e dá
                    para conferir uma aba, depois outra, e só então decidir.
                    Fechar o aviso aqui obrigaria a refazer o fechamento de
                    todas elas. */}
                {pendingClose.dirtyTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTabId(t.id)}
                    title={`Go to "${t.name}" to review the changes`}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-[11.5px] text-left border-b border-pm-border/60 last:border-b-0 cursor-pointer transition-colors ${
                      activeTabId === t.id
                        ? 'bg-pm-row-active text-pm-text'
                        : 'bg-transparent text-pm-text-secondary hover:bg-pm-surface hover:text-pm-text'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4ff09d] flex-shrink-0" />
                    <span className="truncate">{t.name}</span>
                    {(pendingChanges.get(t.id)?.length ?? 0) > 0 && (
                      <span className="ml-auto shrink-0 text-[10.5px] text-pm-text-muted">
                        {describeChanges(pendingChanges.get(t.id)!, 2)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            <p className="px-4 pb-4 pt-1 text-[11px] text-pm-text-muted">
              Your changes will be lost if you don&apos;t save them.
            </p>

            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-pm-border/80 bg-pm-hover/50">
              <button
                className="h-[30px] px-3 rounded-md text-[11.5px] font-medium cursor-pointer border-none bg-transparent text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors"
                onClick={handlePendingCloseCancel}
              >
                Cancel
              </button>
              <button
                className="h-[30px] px-3 rounded-md text-[11.5px] font-medium cursor-pointer border border-pm-border bg-pm-hover/80 text-pm-text hover:bg-pm-hover hover:text-pm-text transition-colors"
                onClick={handlePendingCloseDiscard}
              >
                Don&apos;t Save
              </button>
              <button
                className="h-[30px] px-3.5 rounded-md text-[11.5px] font-semibold cursor-pointer border-none bg-pm-accent text-white hover:brightness-110 transition-colors"
                onClick={handlePendingCloseSaveAndClose}
              >
                Save
              </button>
            </div>
          </ModalCard>
        </div>
      )}

      <CyberpunkHud onOpenRequest={handleOpenFromNetlog} />
      <ImageBackdrop />
      <GamerFight />
    </div>
  );
}

