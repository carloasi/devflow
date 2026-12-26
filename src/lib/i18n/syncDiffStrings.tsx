import type { ReactNode } from 'react'
import type { StatusKey } from '@/lib/diffOrigin'
import { useLanguage, type Language } from './language'

// Textos da tela de revisão do GitHub (SyncDiffDialog + EntryDiffTable).
// Primeira tela com idioma: o formato serve de modelo pras próximas — um
// objeto por idioma com as MESMAS chaves (o tipo de `en` obriga o `pt-BR` a
// ter todas), funções onde entra número ou nome.

const strong = (text: string) => <strong className="font-semibold">{text}</strong>

const en = {
  // Escolha por item
  mine: 'Mine',
  github: 'GitHub',
  merge: 'Merge',
  mineTitle: 'Keep your version here',
  githubTitle: "Take GitHub's version",
  mergeTitle: 'Combine field by field — opens the fields on the right',

  // Campo a campo
  none: 'none',
  empty: '(empty)',
  edited: 'edited',
  fieldChangedHere: 'changed here',
  fieldChangedGithub: 'changed on GitHub',
  fieldChangedBoth: 'changed on both sides',
  viewDiff: 'Diff',
  viewSideBySide: 'Side by side',
  lastSync: 'Last sync',
  whatYouChanged: 'What you changed',
  whatGithubChanged: 'What changed on GitHub',
  noChangeHere: 'You did not change this field.',
  noChangeGithub: 'GitHub did not change this field.',
  notInLastSync: 'This item did not exist at the last sync.',
  loadingLastSync: 'Loading the last synced version…',
  collapsedLines: (n: number) => `${n} unchanged line(s)`,

  // Relatório do merge, prévia do push, desfazer, histórico, quem mudou
  changeLabels: {
    new: 'new', deleted: 'deleted', changed: 'changed', moved: 'moved to another folder', reordered: 'reordered',
  } as Record<'new' | 'deleted' | 'changed' | 'moved' | 'reordered', string>,
  reportTitle: (ws: string) => `What the merge brought into "${ws}"`,
  reportFromGithub: 'From GitHub',
  reportKeptMine: 'Changed on both sides — your version stayed',
  reportYours: 'Yours, waiting to be pushed',
  reportDetails: 'Details',
  previewTitle: (ws: string) => `Push preview — "${ws}"`,
  previewSubtitle: 'Nothing is sent until you click Push now. What changed on GitHub is merged in first.',
  previewYours: 'Your changes — go to GitHub',
  previewIncoming: 'From GitHub — merged in before pushing',
  previewConflicts: 'Need your decision — the review opens',
  previewKeptMine: "Changed on both sides — yours replaces GitHub's",
  previewNothing: 'Nothing here.',
  pushNow: 'Push now',
  undo: 'Undo',
  undoDone: 'Back to how it was before the pull.',
  undoExpired: 'Too late to undo — it only lasts 10 minutes.',
  undoAfterPush: 'The pull can no longer be undone — something was pushed to GitHub after it.',
  tabsReloaded: (n: number, name: string) =>
    n === 1 ? `"${name}" was open and got the merged version` : `${n} open tabs got the merged version`,
  // Aviso de aba com edição não salva cujo item mudou no pull/merge.
  tabsDirty: (n: number, name: string) => ({
    title: n === 1 ? `A new version of “${name}” came in` : `New versions of ${n} open tabs came in`,
    why:
      n === 1
        ? 'It came from GitHub in the last sync, but this tab has unsaved edits of yours. So you don’t lose them, the tab keeps showing your version.'
        : 'They came from GitHub in the last sync, but these tabs have unsaved edits of yours. So you don’t lose them, they keep showing your version.',
    next: 'When you save, your edits are joined with the new version. If you both changed the same part, the app asks which one stays.',
    keep: 'Keep my edits',
    reload: n === 1 ? 'Discard and load the new one' : 'Discard and load the new ones',
    close: 'Close (keeps your edits)',
  }),
  undoLosesEdits: 'You edited things after that. Undoing goes back to how it was before and discards those edits too.',
  undoAnyway: 'Undo anyway',
  historyButton: 'History',
  historyTitle: 'Conflict decisions',
  historySubtitle: 'What was chosen in each conflict, on this computer — latest first.',
  historyEmpty: 'No conflict decided yet.',
  choiceLabels: {
    mine: 'kept yours', github: "took GitHub's", merged: 'merged field by field', 'kept-mine-auto': 'kept yours automatically (push)',
  } as Record<'mine' | 'github' | 'merged' | 'kept-mine-auto', string>,
  whoChanged: 'Who changed this item on GitHub?',
  whoChangedLoading: 'Looking through the file history…',
  whoChangedBy: (author: string, ago: string) => `Last changed by ${author} · ${ago}`,
  whoCreatedBy: (author: string, ago: string) => `Created by ${author} · ${ago}`,
  whoDeletedBy: (author: string, ago: string) => `Deleted by ${author} · ${ago}`,
  whoChangedFields: (fields: string) => `Fields: ${fields}`,
  whoChangedNotFound: (n: number) => `No change to this item in the last ${n} commit(s) of its file.`,
  showSensitive: 'Show sensitive values',
  hideSensitive: 'Hide sensitive values',
  show: 'Show',
  hide: 'Hide',
  useMine: 'Use mine',
  useGithub: 'Use GitHub',
  keepBoth: 'Keep both',
  yourVersion: 'Your version',
  result: 'Result — what gets saved',
  invalidJson: (error: string) => `Invalid JSON: ${error}`,
  orderNote:
    "The order of items can't be edited here. Choosing GitHub for this item uses GitHub's order; Mine keeps yours.",
  notEditable: "This one can't be edited here — accept it or leave it as is.",
  pickOnlyNote: 'Pick one of the two sides above.',

  // Cabeçalho e aviso do push
  titlePush: 'Before you push: review changes on GitHub',
  titlePull: 'Review changes from GitHub',
  titleRestore: (sha: string) => `Restore from commit ${sha}`,
  dragTitle: 'Drag to move — double-click to recenter',
  resizeTitle: 'Drag to resize — double-click to restore the size',
  close: 'Close',
  pushBanner: (): ReactNode => (
    <>
      GitHub has changes you don&apos;t have yet, so your push is on hold. Items set to {strong('GitHub')} take
      GitHub&apos;s version, items set to {strong('Mine')} keep yours. The result is pushed as soon as you confirm.
    </>
  ),
  allMatch: 'Everything here matches GitHub.',

  // Barra de contagem e atalhos
  fromGithub: 'from GitHub',
  fromGithubTitle: 'Changed only on GitHub — accepting loses nothing of yours',
  yours: 'yours',
  yoursTitle: 'Changed only here and not pushed yet. Set to Mine, they stay as they are and go out with your next push.',
  needDecision: 'need your decision',
  needDecisionTitle: 'Changed on both sides — pick which version to keep',
  hiddenByFilter: (n: number) => `${n} hidden by the filter`,
  safeDefaults: 'Safe defaults',
  safeDefaultsTitle: 'GitHub where only GitHub changed; Mine everywhere else — nothing of yours is lost',
  allGithub: 'All GitHub',
  allGithubTitle: "Take GitHub's version of everything shown",
  allMine: 'All mine',
  allMineTitle: 'Keep your version of everything shown',
  autoMerge: 'Auto merge',
  autoMergeTitle:
    'Resolve everything shown that can be resolved safely: GitHub where only GitHub changed, Mine where only you did, and items changed on both sides combined field by field (the body line by line). Only real conflicts are left for you. Nothing is sent until you confirm.',
  autoMerging: 'Merging…',
  autoMergeSummary: (s: { github: number; mine: number; merged: number; combined: number }) =>
    `Auto merge: ${s.github} from GitHub, ${s.mine} yours, ${s.merged} combined${s.combined ? ` (${s.combined} line by line)` : ''}.`,
  autoMergeConflictsLeft: (n: number) => `${n} real conflict(s) still need your decision.`,
  autoMergeNoConflicts: 'No conflict left — review and confirm.',
  autoMergeSkipped: (n: number) => `${n} item(s) you merged by hand were left as they are.`,
  autoMergeFailed: 'Could not load the last synced version — items changed in the same field stay as conflicts.',
  showConflicts: 'Show conflicts',
  dismiss: 'Dismiss',
  autoTag: 'auto',
  autoTagTitle: 'Resolved by Auto merge',
  conflictFields: (fields: string) => `Real conflict in: ${fields}`,
  conflictWholeItem: 'Real conflict: deleted on one side and changed on the other.',
  restField: 'other settings',
  autoCombinedNote: 'Both changes were combined here — check the result below.',
  conflictFieldNote: 'Changed on both sides in the same place — this one needs your decision.',
  resultMine: 'your version',
  resultGithub: 'GitHub version',
  resultEdited: 'edited',
  resultReadOnly: 'This item also differs in something without its own box here (order or other settings), so it cannot be edited while set to Mine. Choose Merge or GitHub to edit.',

  // Editor de merge de três painéis (layout do merge do Visual Studio)
  mvIncomingSub: 'incoming',
  mvCurrentSub: 'current · local',
  mvResult: 'Result',
  mvResultSub: 'what gets saved',
  mvConflicts: (n: number) => (n === 1 ? '1 conflict' : `${n} conflicts`),
  mvNoConflicts: 'no conflicts',
  mvAutoJoined: (n: number) => `${n} change(s) combined on their own`,
  mvPrev: 'Previous conflict',
  mvNext: 'Next conflict',
  mvAcceptGithub: 'Accept GitHub',
  mvAcceptMine: 'Accept mine',
  mvAcceptBoth: 'Accept both',
  mvAcceptTitle: 'Applies to the conflicts only — what combined on its own stays as it is',
  mvInclude: 'Include this change in the result',
  mvUnresolved: 'Unresolved conflict — tick one side above',
  mvTwoWay: 'No last synced version to compare with: every difference needs your decision.',
  mvEditResult: 'Edit result',
  mvEditResultTitle: 'Type the result by hand — to add something or untangle a complex merge (or double-click the result)',
  mvManualNotePreview:
    'Edited by hand — kept for this item: when you Resolve, the merge review starts with this text in the field (you can still change it there). Undecided conflicts stay marked between <<<<<<< and >>>>>>> until you remove the markers.',
  mvBackToBoxes: 'Back to the checkboxes',
  mvManualNote: 'Edited by hand — the checkboxes no longer apply. Undecided conflicts are marked between <<<<<<< and >>>>>>>: keep the right text and delete the markers.',
  mvShowLines: (n: number) => `Show ${n} unchanged line(s)`,
  mvResolveFirst: (n: number) => `Resolve ${n} conflict(s) in the merge first`,
  decideFirst: (n: number) => (n === 1 ? 'Decide 1 conflict first' : `Decide ${n} conflicts first`),
  decideFirstTitle: 'Show the conflicts that still need a choice: Mine, GitHub or Merge',

  // Aviso "alguém mudou no GitHub"
  rcTitle: 'Changes on GitHub',
  rcConflictTitle: 'Conflict ahead on GitHub',
  rcChangedFile: (name: string) => `changed ${name}`,
  rcRemovedFile: (name: string) => `removed ${name}`,
  rcOtherFiles: (n: number) => `+${n} more file(s)`,
  rcItemsTitle: (n: number) => (n === 1 ? '1 item changed' : `${n} items changed`),
  rcMoreItems: (n: number) => `+${n} more — see them all in the review`,
  rcConflictNote: (n: number) =>
    `${n} item(s) were also changed here in the same place — Pull brings the rest in and opens only these.`,
  rcMergesAlone: 'No conflict with your unpushed changes — Pull merges everything automatically.',
  rcFromCommitTitle: (n: number) => (n === 1 ? '1 item changed in the last commit' : `${n} items changed in the last commit`),
  rcAlreadyHere: 'You already have these changes here — nothing to pull for them.',
  rcEnvironments: 'Environment variables',
  rcHere: 'Here',
  // Central de Sincronização
  scTitle: 'Sync',
  scReceive: 'Receive',
  scSend: 'Send',
  scConflict: 'Conflict',
  scTabIncoming: 'Incoming',
  scTabOutgoing: 'To send',
  scTabConflicts: 'Conflicts',
  scIncomingHint: 'Changed on GitHub only — comes in on its own.',
  scOutgoingHint: 'Changed here only — goes up with your next send.',
  scConflictsHint: 'Changed here and on GitHub — needs your decision.',
  scEmptyIncoming: 'Nothing new on GitHub.',
  scEmptyOutgoing: 'Nothing waiting to be sent.',
  scEmptyConflicts: 'No conflicts.',
  scLoading: 'Checking GitHub…',
  loadingApp: 'Loading DevFlow…',
  loadingAppSub: 'Opening your workspace, tabs and environments.',
  switchingWorkspace: (name: string) => `Opening the workspace "${name}"…`,
  switchingWorkspaceSub: 'Saving the open tabs and loading the collections and environments.',
  sendingRequest: 'Sending request…',
  scCancelling: 'Cancelling…',
  scCancelTitle: 'Stops at the next safe point — whatever already finished stays, and nothing is left half-applied',
  scLoadCancelled: 'Reading GitHub was cancelled.',
  scTryAgain: 'Try again',
  scCancelledResult: 'Cancelled — what had not been applied yet was left as it was.',
  scLoadingSub: 'Reading and decrypting the workspace files — you can keep working in the app meanwhile.',
  scRefreshing: 'Updating from GitHub…',
  mvColumnsResize: 'Drag to resize the columns — double-click to split them evenly',
  scItemsResize: 'Drag to resize the list — double-click to restore',
  scReadFailed: 'Could not read GitHub. Try again.',
  scWrongPassphrase:
    'The sync passphrase does not open the files on GitHub. The team may have changed it: enter the current one in the GitHub Sync settings.',
  scNotShownHere: (what: string) => `Also in this tab: ${what}.`,
  scOpenSettings: 'Open settings',
  scPick: 'Select',
  scPickItem: (name: string) => `Select "${name}" to send`,
  scPickImplied: 'Goes along with the selected folder or collection.',
  scPickDeleted: 'A deleted item goes with its folder, its collection or the whole workspace.',
  scPickEnv: 'The whole environment is sent, not one variable.',
  scPickEnvDeleted: 'A deleted environment is removed from GitHub when the whole workspace is sent.',
  scSendPicked: (n: number) => `Send ${n} selected`,
  scClearPicks: 'Clear selection',
  scCommitMessage: 'Commit message',
  scCommitMessageHint: 'Left empty, the commit gets the message shown here. It is not encrypted on GitHub.',
  scNotConfigured: 'GitHub Sync is not set up yet: enter the token and the repository in its settings.',
  scTokenInvalid: 'Your GitHub token is invalid or has expired. Update it in GitHub Sync settings to keep syncing.',
  wsLoadLastFailed: 'Could not load the last open workspace. Pick another one in the workspace menu.',
  wsOpenFailed: (name: string) => `Could not open the workspace "${name}". Its data may be corrupted.`,
  wsCreateFailed: (name: string) => `Could not create the workspace "${name}".`,
  wsDeleteFailed: (name: string) => `Could not completely delete the workspace "${name}".`,
  wsOpened: (name: string) => `Workspace "${name}" is open.`,
  wsImported: (name: string) => `Workspace "${name}" imported from GitHub, with its data.`,
  wsImportEmpty: (name: string, reason: string) =>
    `Workspace "${name}" was created here, but its data was not downloaded: ${reason} To try again, open Sync and choose "Receive only".`,
  wsRenameDataFailed: 'Workspace renamed, but some of its saved data could not be moved to the new name.',
  wsRenamedThere: (from: string, to: string) =>
    `"${from}" was renamed to "${to}" on GitHub. Nothing was sent or received: rename it here too, then sync again.`,
  wsRenamedThereTaken: (from: string, to: string) =>
    `"${from}" was renamed to "${to}" on GitHub, and you already have a workspace called "${to}" here. Nothing was sent or received: use "${to}", or rename "${from}" here to keep it as a separate workspace.`,
  wsRenameHere: (to: string) => `Rename to "${to}"`,
  wsRenamedHere: (to: string) => `Workspace renamed to "${to}", as on GitHub. Sync again to continue.`,
  autoPushDropped: (label: string) =>
    `The automatic push of "${label}" was cancelled: the repository, the branch or the workspace changed. Push it again to send.`,
  wsRenameRemoteFailed: 'Workspace renamed here, but its folder on GitHub could not be renamed.',
  wsRenameRemoteBusy: 'Another sync was running.',
  wsRenameRemoteNext:
    'The next push sends the workspace under the new name. The old folder stays on GitHub, and "Download all and replace" (Settings, Advanced) can bring it back here: delete it from the workspace list in the GitHub Sync settings.',
  scRefresh: 'Refresh',
  scNoWorkspace: 'Open a workspace with GitHub sync set up to see what to sync.',
  scKeptMine: 'changed on both sides — yours is kept',
  scFilteredBy: (label: string) => `Only "${label}"`,
  scShowAll: 'Show all',
  scLastChange: (author: string, when: string) => `last change by ${author}${when ? ` · ${when}` : ''}`,
  // Faixa da visão lado a lado: pra onde a mudança vai, e de quem é.
  scDirIncoming: (change: string): string =>
    change === 'new'
      ? 'You will RECEIVE this new item from GitHub'
      : change === 'deleted'
        ? 'It was deleted on GitHub — receiving REMOVES it here'
        : 'You will RECEIVE this change from GitHub — the GitHub side replaces yours',
  scDirOutgoing: (change: string): string =>
    change === 'new'
      ? 'You will SEND this new item to GitHub'
      : change === 'deleted'
        ? 'You deleted it here — sending REMOVES it from GitHub'
        : 'You will SEND this change to GitHub — your side replaces GitHub’s',
  scDirConflict: 'Changed here AND on GitHub — you decide what stays',
  scDirBy: (author: string, when: string) => `Changed by ${author}${when ? ` · ${when}` : ''} on GitHub`,
  scDirByYou: (name: string) => `Changed by you${name ? ` (${name})` : ''} on this computer — not sent yet`,
  scDirByUnknown: 'Author on GitHub not available',
  scDirReceiveBtn: 'Receive this item',
  scDirSendBtn: 'Send this item',
  scDirResolveBtn: 'Resolve this item',
  scReceiveThis: 'Receive only this',
  scReceiveThisTitle: 'Bring only this item from GitHub — the rest stays as it is',
  scResolveThis: 'Resolve',
  scResolveThisTitle: 'Open the review of only this item to decide what stays',
  scReceiveOnly: 'Receive only',
  scSendOnly: 'Send only',
  scSyncAll: 'Sync all',
  scResolve: 'Resolve conflicts',
  scRunning: 'Syncing…',
  scSyncAllHint: 'Sync all receives, merges and sends — it only stops at a real conflict.',
  scResolveHint: 'Opens the review with only the conflicts: pick Mine, GitHub or Merge for each.',
  scWholeWorkspace: 'The buttons act on the whole workspace.',
  scSendOnlyScoped: (label: string) => `Send only "${label}"`,
  scScopedHint: 'Send acts only on this item; Receive and Sync all act on the whole workspace.',
  scMarkers: 'Markers',
  scBehindOnly: (n: number) =>
    `${n} file(s) changed on GitHub but already match what you have here — Receive marks them as read.`,
  scResultDismiss: 'Dismiss',
  scResultMore: (n: number) => `+${n} more`,
  scAllSynced: 'Everything is in sync with GitHub',
  scContent: 'Content',
  scInsideRequests: (n: number) => `Requests inside (${n})`,
  scShowFullRequest: 'Show the full request (with the payload)',
  scHideFullRequest: 'Hide the full request',
  scOpenInTab: 'Open',
  scDiscard: 'Discard',
  scDiscardAll: 'Discard all',
  scDiscardCancel: 'Cancel',
  scRemoveHere: 'Delete here',
  scDeleteDialogTitle: (label: string) => `Delete "${label}" from this computer?`,
  scDiscardDialogTitle: (label: string) => `Discard your changes to "${label}"?`,
  scDiscardAllDialogTitle: (label: string, createdHere: boolean) =>
    createdHere ? `Delete the collection "${label}" from this computer?` : `Discard every change to "${label}"?`,
  scDiscardEnvDialogTitle: (label: string) => `Discard the change to "${label}"?`,
  scDeleteNotJustCommit:
    'This does not just leave it out of the push (the commit): the item is deleted from your collection on this computer. It is not on GitHub, so there is no other copy — only "Undo", right after.',
  scDiscardNotJustCommit:
    'This does not just leave it out of the push (the commit): the item itself changes on this computer, and your changes to it are lost. "Undo" is available right after.',
  scSendWithoutHint: 'To push without it, use "Push" only on the items you want to send.',
  scDiscardTitle: 'Make it like the GitHub version — nothing is sent',
  scUndo: 'Undo',
  scUndoTitle: 'Undo this change here: the item goes back to the GitHub version (a deleted item comes back) — nothing is sent',
  // `inside`: quantas requests há dentro da pasta (na versão que será
  // apagada, restaurada ou trocada). Cada caso diz o que de fato acontece —
  // pasta nova é APAGADA com tudo dentro, não "volta".
  scDiscardConfirm: (change: string, label: string, folder: boolean, inside = 0) =>
    (change === 'new'
      ? folder
        ? `"${label}" was created here and is not on GitHub — it will be deleted here${inside ? `, with the ${inside} request(s) inside it` : ''}.`
        : `"${label}" was created here and is not on GitHub — it will be deleted here.`
      : change === 'deleted'
        ? folder
          ? `"${label}" comes back from GitHub${inside ? `, with the ${inside} request(s) it has there` : ''}.`
          : `"${label}" comes back, with the GitHub content.`
        : change === 'moved' || change === 'reordered'
          ? `"${label}" goes back to where it is on GitHub, with the GitHub content${folder ? ' (and what it has inside there)' : ''}.`
          : folder
            ? `Your changes inside "${label}" will be lost — the folder goes back to the GitHub version.`
            : `Your changes to "${label}" will be lost — it goes back to the GitHub version.`) +
    ' Nothing is sent.',
  scDiscardAllConfirm: (label: string, createdHere = false, inside = 0) =>
    createdHere
      ? `"${label}" was created here and is not on GitHub — the whole collection will be deleted here${inside ? `, with the ${inside} request(s) inside it` : ''}. Nothing is sent.`
      : `All your unsent changes in "${label}" will be lost — the collection goes back to the GitHub version. Nothing is sent.`,
  scDiscardNeedsParent: (label: string, parent: string) =>
    `"${label}" was inside "${parent}", which was also deleted here — the folder comes back with only this item.`,
  scDiscardEnvConfirm: (label: string) => `"${label}" goes back to the GitHub value. Nothing is sent.`,
  scDiscarded: (label: string) => `"${label}" now matches GitHub. Nothing was sent.`,
  scDiscardNothing: (label: string) => `"${label}" already matches GitHub — nothing to discard.`,
  scDiscardStale: 'Refresh Sync and try again.',
  scDiscardEverythingHint: 'Discard every unsent change: the whole workspace becomes like GitHub — nothing is sent',
  scDiscardEverythingTitle: (workspace: string) => `Discard everything not sent in "${workspace}"?`,
  scDiscardEverythingWarning:
    'The whole workspace on this computer becomes like GitHub, and your unsent changes are lost. "Undo" is available right after.',
  scDiscardEverythingConfirm: (n: { created: number; changed: number; conflicts: number; envs: number; markers: number; incoming: number }) =>
    [
      n.created && `${n.created} item(s) created here will be deleted (they are not on GitHub).`,
      n.changed && `${n.changed} changed, moved or deleted item(s) go back to the GitHub version.`,
      n.conflicts && `${n.conflicts} conflict(s) take the GitHub version.`,
      n.envs && `${n.envs} environment change(s) go back to GitHub; environments and variables created here are deleted.`,
      n.markers && `${n.markers} marker change(s) go back to GitHub.`,
      n.incoming && `${n.incoming} change(s) waiting to be received come in too.`,
      'Nothing is sent.',
    ].filter(Boolean).join(' '),
  scDiscardedEverything: 'Everything was discarded: the workspace now matches GitHub. Nothing was sent.',
  scDiscardEverythingEmpty: 'This workspace has no collections on GitHub yet. Discarding would delete everything, so nothing was changed.',
  scMovedFromTo: (from: string, to: string) => `Moved: ${from} → ${to}`,
  scBadgeHint: (change: string, tab: string): string => {
    if (change === 'conflict' || tab === 'conflicts') return 'Changed here and on GitHub — needs your decision.'
    const out = tab === 'outgoing'
    const hints: Record<string, [string, string]> = {
      new: ['Created here — not on GitHub yet.', 'Created on GitHub — comes in here.'],
      changed: ['Changed here since the last sync.', 'Changed on GitHub since the last sync.'],
      deleted: ['Deleted here — it will be deleted on GitHub when you send.', 'Deleted on GitHub — it will be deleted here.'],
      moved: ['Moved here — it will move on GitHub when you send.', 'Moved on GitHub — it will move here.'],
      reordered: ['Reordered here.', 'Reordered on GitHub.'],
    }
    return (hints[change] ?? ['', ''])[out ? 0 : 1]
  },
  scCountNew: (n: number) => `${n} new`,
  scCountChanged: (n: number) => `${n} changed`,
  scCountDeleted: (n: number) => `${n} deleted`,
  scCountMoved: (n: number) => `${n} moved`,
  scCountConflicts: (n: number) => `${n} conflict(s)`,
  scCountEnv: (n: number) => `${n} environment variable(s)`,
  scCountMarkers: (n: number) => `${n} marker(s)`,
  scIndicatorSynced: 'In sync with GitHub — click to open Sync',
  scSyncedItem: (label: string) => `"${label}" is in sync with GitHub`,
  scCheckedAt: (time: string) => `Checked at ${time}`,
  scSessionTokensNote: (n: number) =>
    `${n} session token(s) stay on this machine only — they are never sent to GitHub.`,
  scSentSummary: (items: number, envs: number) =>
    `Sent to GitHub: ${[items ? `${items} collection item(s)` : '', envs ? `${envs} environment variable(s)` : ''].filter(Boolean).join(' and ')}.`,
  scSentItem: (label: string) => `"${label}" sent to GitHub.`,
  scOpen: 'Open Sync',
  scOpenItem: 'Sync…',
  scOpenItemTitle: 'Open Sync showing only this collection',
  scSendOnlyFolder: 'Send this folder…',
  scSendOnlyRequest: 'Send this request…',
  scSendThis: 'Send',
  scSendThisTitle: 'Send only this item',
  scViewInSync: 'View in Sync',
  scEnvOpenTitle: 'Open Sync showing only this environment',
  scWorkspaceSyncTitle: 'Open Sync for this workspace',
  // Configurações → Avançado
  scDangerTitle: 'Danger zone',
  scReplaceAllTitle: 'Download all and replace',
  scReplaceAllBody:
    'Downloads every workspace in the repository and REPLACES the local copies — no review, no merge. Workspaces with unsent changes are skipped. Use Sync for the normal flow.',
  scReplaceAllButton: 'Download all and replace…',
  scReplaceAllConfirm: 'Replace all local workspaces with GitHub? This cannot be undone.',
  scReplaceAllConfirmButton: 'Replace all',
  scCancel: 'Cancel',
  scAdvanced: 'Advanced',
  scReplaceAllUnavailable: 'Set up GitHub sync first.',
  scIndicatorTitle: (incoming: number | null, outgoing: number, conflicts: number | null) =>
    [
      incoming === null ? null : `${incoming} file(s) to receive`,
      `${outgoing} to send`,
      conflicts === null ? null : `${conflicts} conflict(s)`,
    ].filter(Boolean).join(' · ') + ' — open Sync',
  rcPreview: 'Preview',
  rcHide: 'Hide',
  rcNoPreview: 'Open the review to see what changed in this file.',
  rcPull: 'Review and pull',
  rcResolve: 'Resolve now',
  rcLater: 'Later',
  rcViewDiff: 'View diff',
  rcViewDiffTitle: 'Open the differences side by side (Visual Studio style)',
  mdTitle: 'Differences',
  mdSimulation: 'Simulation — tick the boxes to see the outcome. Nothing is applied from here.',
  mdNoFields: 'Nothing to compare line by line: the item was created, deleted or moved.',
  mdEnvNote: 'Environment variables are listed by name only — their values are often tokens.',
  mdItems: (n: number) => (n === 1 ? '1 item' : `${n} items`),
  scBackToList: 'Back to the list',
  scOpenInWindow: 'Open in a separate window',
  scDiffViewTitle: 'Show the differences side by side, here in this window',
  rcBadge: { new: 'new', deleted: 'deleted', changed: 'changed', moved: 'moved', reordered: 'reordered', conflict: 'conflict' } as Record<
    'new' | 'deleted' | 'changed' | 'moved' | 'reordered' | 'conflict',
    string
  >,
  authMaskedResult: 'Sensitive values hidden. Click Show to see and edit the result.',
  escapeArmed: 'Press Esc again to close and discard your choices and merges.',
  maximize: 'Maximize',
  restore: 'Restore size',
  splitterTitle: 'Drag (or use the arrow keys) to resize the item list and the merge panel — double-click to reset',

  // Filtro
  filterPlaceholder: 'Filter by name or folder',
  anyChange: 'Any change',
  changedOption: 'Changed',
  onlyOnGithubOption: 'Only on GitHub',
  onlyHereOption: 'Only here',
  conflicts: 'Conflicts',
  conflictsTitle: 'Show only what changed on both sides',
  clear: 'Clear',
  nothingMatches: 'Nothing matches this filter.',

  // Lista
  rootPendingTitle: 'You have local changes here that were never pushed',
  yoursTag: 'yours',
  yoursTagLabel: 'Your unpushed change — choosing GitHub undoes it',
  conflictLabel: 'Changed on both sides — choosing GitHub discards your version',

  // Detalhe
  pickItem: 'Pick an item to see what changed.',
  checkingWho: 'Checking who changed it on GitHub…',
  lastCommitTitle: (message: string, date: string) => `Last commit to this collection on GitHub: "${message}" — ${date}`,
  lastChangedBy: 'Collection last changed on GitHub by',
  pendingFallbackDetail:
    "You have changes in this collection that were never pushed. Choosing GitHub replaces your copy with GitHub's, and there is no undo.",
  nowGithub: '(Now: GitHub.)',
  nowMerged: '(Now: Merge.)',
  nowMine: '(Now: Mine.)',
  nowUndecided: '(Not decided yet: choose a side.)',

  // Rodapé
  footerSummary: (fromGithub: number, mine: number) => `${fromGithub} from GitHub · ${mine} mine`,
  discardLocal: (n: number) => ` · ${n} discard local work`,
  cancelPush: 'Cancel push',
  cancelPushTitle: 'Close without pushing anything',
  workspaceChangeSyncRunning: 'A sync is running. Change workspaces when it finishes.',
  workspaceChangeReviewOpen: 'Apply or close the open review before changing workspaces.',
  applyWaitSync: 'Nothing was applied. The review stays open — apply it again when the sync finishes.',
  fixJsonFirst: (n: number) => `Fix ${n} invalid JSON value(s) first`,
  pushMineTitle: "Push your version as is. GitHub's changes listed here are replaced by yours.",
  mergePushTitle: (n: number) =>
    `Take GitHub's version of the ${n} item(s) set to GitHub, keep yours for the rest, then push the result`,
  keepAsIsTitle: 'Accept nothing from GitHub and keep everything here as is',
  pushMine: 'Push mine (overwrite GitHub)',
  mergePush: (n: number) => `Merge & push (${n})`,
  keepAsIs: 'Keep as is',
  apply: (n: number) => `Apply ${n}`,

  // Tempo relativo
  justNow: 'just now',
  minAgo: (n: number) => `${n} min ago`,
  hoursAgo: (n: number) => `${n} h ago`,
  daysAgo: (n: number) => `${n} day${n === 1 ? '' : 's'} ago`,

  // Headers e variáveis (EntryDiffTable)
  entriesChanged: (changed: number, total: number) =>
    `${changed} of ${total} ${total === 1 ? 'entry' : 'entries'} changed`,
  showValue: 'Show value',
  hideValue: 'Hide value',
  disabledSide: 'Disabled on this side',
  off: 'off',
  here: 'Here',
  notHere: 'Not here',
  goneOnGithub: 'Gone on GitHub',
  fixJsonToChoose: 'Fix the JSON below to choose per entry',
  keepSide: (side: string) => `Keep the ${side} version`,

  // Quem mexeu em cada item (lib/diffOrigin)
  status: {
    onlyOnGithub: { label: 'Only on GitHub', detail: 'This exists only on GitHub — accepting adds it here.' },
    onlyHere: { label: 'Only here', detail: 'This exists only here — accepting removes it.' },
    changed: { label: 'Changed', detail: "Accepting replaces your version with GitHub's." },
    newOnGithub: { label: 'New on GitHub', detail: 'Someone added this on GitHub — accepting adds it here.' },
    deletedHereChangedOnGithub: {
      label: 'Deleted here, changed on GitHub',
      detail:
        'You deleted this, and someone changed it on GitHub. Choose GitHub to bring back their version, or Mine to keep it deleted.',
    },
    deletedHere: {
      label: 'Deleted here',
      detail: "You deleted this and haven't pushed yet. Mine keeps it deleted; GitHub brings it back.",
    },
    newHere: {
      label: 'New here',
      detail:
        "You created this and haven't pushed it yet. Mine keeps it — it goes out with your next push. GitHub deletes your copy.",
    },
    changedHereDeletedOnGithub: {
      label: 'Changed here, deleted on GitHub',
      detail: 'Someone deleted this on GitHub after you changed it here. GitHub deletes your copy; Mine keeps it.',
    },
    deletedOnGithub: { label: 'Deleted on GitHub', detail: 'Someone deleted this on GitHub — accepting deletes it here too.' },
    changedBoth: {
      label: 'Changed on both sides',
      detail:
        'You and someone on GitHub both changed this. GitHub takes their version, Mine keeps yours, Merge lets you combine them field by field below.',
    },
    changedHere: {
      label: 'Changed here',
      detail: 'Only you changed this. Mine keeps your version; GitHub reverts it to theirs.',
    },
    changedOnGithub: { label: 'Changed on GitHub', detail: 'Only GitHub changed this — accepting is safe.' },
  } satisfies Record<StatusKey, { label: string; detail: string }>,
}

export type SyncDiffStrings = typeof en

const ptBR: SyncDiffStrings = {
  mine: 'Minha',
  github: 'GitHub',
  merge: 'Mesclar',
  mineTitle: 'Manter a sua versão',
  githubTitle: 'Usar a versão do GitHub',
  mergeTitle: 'Combinar campo a campo — abre os campos à direita',

  none: 'nenhum',
  empty: '(vazio)',
  edited: 'editado',
  fieldChangedHere: 'alterado aqui',
  fieldChangedGithub: 'alterado no GitHub',
  fieldChangedBoth: 'alterado dos dois lados',
  viewDiff: 'Diff',
  viewSideBySide: 'Lado a lado',
  lastSync: 'Última sincronização',
  whatYouChanged: 'O que você mudou',
  whatGithubChanged: 'O que mudou no GitHub',
  noChangeHere: 'Você não mudou este campo.',
  noChangeGithub: 'O GitHub não mudou este campo.',
  notInLastSync: 'Este item não existia na última sincronização.',
  loadingLastSync: 'Carregando a versão da última sincronização…',
  collapsedLines: (n: number) => `${n} linha(s) sem mudança`,

  changeLabels: {
    new: 'novo', deleted: 'apagado', changed: 'alterado', moved: 'movido de pasta', reordered: 'reordenado',
  },
  reportTitle: (ws: string) => `O que o merge trouxe para "${ws}"`,
  reportFromGithub: 'Do GitHub',
  reportKeptMine: 'Mudou dos dois lados — ficou a sua versão',
  reportYours: 'Seus, esperando o push',
  reportDetails: 'Detalhes',
  previewTitle: (ws: string) => `Prévia do push — "${ws}"`,
  previewSubtitle: 'Nada é enviado até você clicar em Enviar agora. O que mudou no GitHub entra antes.',
  previewYours: 'Suas mudanças — vão para o GitHub',
  previewIncoming: 'Do GitHub — entram antes do envio',
  previewConflicts: 'Precisam da sua decisão — a revisão abre',
  previewKeptMine: 'Mudou dos dois lados — a sua substitui a do GitHub',
  previewNothing: 'Nada aqui.',
  pushNow: 'Enviar agora',
  undo: 'Desfazer',
  undoDone: 'Voltou ao estado de antes do pull.',
  undoExpired: 'Não dá mais para desfazer — vale por 10 minutos.',
  undoAfterPush: 'Não dá mais para desfazer o pull — algo foi enviado ao GitHub depois dele.',
  tabsReloaded: (n: number, name: string) =>
    n === 1 ? `"${name}" estava aberta e foi atualizada com a versão do merge` : `${n} abas abertas foram atualizadas com a versão do merge`,
  tabsDirty: (n: number, name: string) => ({
    title: n === 1 ? `Chegou uma versão nova de “${name}”` : `Chegaram versões novas de ${n} abas abertas`,
    why:
      n === 1
        ? 'Ela veio do GitHub na última sincronização, mas esta aba tem edições suas que ainda não foram salvas. Para você não perdê-las, a aba continua mostrando a sua versão.'
        : 'Elas vieram do GitHub na última sincronização, mas essas abas têm edições suas que ainda não foram salvas. Para você não perdê-las, elas continuam mostrando a sua versão.',
    next: 'Ao salvar, suas edições são juntadas à versão nova. Se vocês mexeram na mesma parte, o app pergunta qual fica.',
    keep: 'Manter minhas edições',
    reload: n === 1 ? 'Descartar e usar a nova' : 'Descartar e usar as novas',
    close: 'Fechar (mantém suas edições)',
  }),
  undoLosesEdits: 'Você editou coisas depois disso. Desfazer volta ao estado de antes e descarta essas edições também.',
  undoAnyway: 'Desfazer mesmo assim',
  historyButton: 'Histórico',
  historyTitle: 'Decisões de conflito',
  historySubtitle: 'O que foi escolhido em cada conflito, neste computador — mais recentes primeiro.',
  historyEmpty: 'Nenhum conflito decidido ainda.',
  choiceLabels: {
    mine: 'ficou a sua', github: 'ficou a do GitHub', merged: 'mesclado campo a campo', 'kept-mine-auto': 'ficou a sua automaticamente (push)',
  },
  whoChanged: 'Quem mudou este item no GitHub?',
  whoChangedLoading: 'Procurando no histórico do arquivo…',
  whoChangedBy: (author: string, ago: string) => `Alterado por último por ${author} · ${ago}`,
  whoCreatedBy: (author: string, ago: string) => `Criado por ${author} · ${ago}`,
  whoDeletedBy: (author: string, ago: string) => `Apagado por ${author} · ${ago}`,
  whoChangedFields: (fields: string) => `Campos: ${fields}`,
  whoChangedNotFound: (n: number) => `Nenhuma mudança neste item nos últimos ${n} commit(s) do arquivo.`,
  showSensitive: 'Mostrar valores sensíveis',
  hideSensitive: 'Ocultar valores sensíveis',
  show: 'Mostrar',
  hide: 'Ocultar',
  useMine: 'Usar a minha',
  useGithub: 'Usar a do GitHub',
  keepBoth: 'Manter as duas',
  yourVersion: 'Sua versão',
  result: 'Resultado — o que será salvo',
  invalidJson: (error: string) => `JSON inválido: ${error}`,
  orderNote:
    'A ordem dos itens não pode ser editada aqui. Escolher GitHub neste item usa a ordem do GitHub; Minha mantém a sua.',
  notEditable: 'Este não pode ser editado aqui — aceite ou deixe como está.',
  pickOnlyNote: 'Escolha um dos dois lados acima.',

  titlePush: 'Antes do push: revise as mudanças no GitHub',
  titlePull: 'Revisar mudanças do GitHub',
  titleRestore: (sha: string) => `Restaurar do commit ${sha}`,
  dragTitle: 'Arraste para mover — clique duas vezes para centralizar',
  resizeTitle: 'Arraste para redimensionar — clique duas vezes para voltar ao tamanho padrão',
  close: 'Fechar',
  pushBanner: (): ReactNode => (
    <>
      O GitHub tem mudanças que você ainda não tem, então o seu push está em espera. Itens em {strong('GitHub')} recebem
      a versão do GitHub; itens em {strong('Minha')} mantêm a sua. O resultado é enviado assim que você confirmar.
    </>
  ),
  allMatch: 'Tudo aqui está igual ao GitHub.',

  fromGithub: 'do GitHub',
  fromGithubTitle: 'Mudou só no GitHub — aceitar não perde nada seu',
  yours: 'seus',
  yoursTitle: 'Mudou só aqui e ainda não foi enviado. Em Minha, fica como está e vai no seu próximo push.',
  needDecision: 'precisam da sua decisão',
  needDecisionTitle: 'Mudou dos dois lados — escolha qual versão manter',
  hiddenByFilter: (n: number) => `${n} ocultos pelo filtro`,
  safeDefaults: 'Padrão seguro',
  safeDefaultsTitle: 'GitHub onde só o GitHub mudou; Minha no resto — nada seu se perde',
  allGithub: 'Tudo do GitHub',
  allGithubTitle: 'Usar a versão do GitHub em tudo que está na lista',
  allMine: 'Tudo meu',
  allMineTitle: 'Manter a sua versão em tudo que está na lista',
  autoMerge: 'Auto merge',
  autoMergeTitle:
    'Resolve sozinho tudo o que está na lista e dá pra resolver sem risco: GitHub onde só o GitHub mudou, Minha onde só você mudou, e itens alterados dos dois lados combinados campo a campo (o body linha a linha). Só os conflitos reais ficam pra você. Nada é enviado antes da sua confirmação.',
  autoMerging: 'Mesclando…',
  autoMergeSummary: (s: { github: number; mine: number; merged: number; combined: number }) =>
    `Auto merge: ${s.github} do GitHub, ${s.mine} seus, ${s.merged} combinados${s.combined ? ` (${s.combined} linha a linha)` : ''}.`,
  autoMergeConflictsLeft: (n: number) => `${n} conflito(s) real(is) ainda pede(m) a sua decisão.`,
  autoMergeNoConflicts: 'Nenhum conflito sobrou — revise e confirme.',
  autoMergeSkipped: (n: number) => `${n} item(ns) que você mesclou à mão ficaram como estavam.`,
  autoMergeFailed: 'Não deu pra carregar a versão da última sincronização — itens alterados no mesmo campo continuam como conflito.',
  showConflicts: 'Ver conflitos',
  dismiss: 'Fechar',
  autoTag: 'auto',
  autoTagTitle: 'Resolvido pelo Auto merge',
  conflictFields: (fields: string) => `Conflito real em: ${fields}`,
  conflictWholeItem: 'Conflito real: apagado de um lado e alterado do outro.',
  restField: 'outras configurações',
  autoCombinedNote: 'As duas mudanças foram juntadas aqui — confira o resultado abaixo.',
  conflictFieldNote: 'Mudou dos dois lados no mesmo trecho — este precisa da sua decisão.',
  resultMine: 'sua versão',
  resultGithub: 'versão do GitHub',
  resultEdited: 'editado',
  resultReadOnly: 'Este item também difere em algo sem caixa própria aqui (ordem ou outras configurações), então não dá pra editar com ele em Minha. Escolha Merge ou GitHub para editar.',

  mvIncomingSub: 'incoming',
  mvCurrentSub: 'current · local',
  mvResult: 'Resultado',
  mvResultSub: 'o que vai ser salvo',
  mvConflicts: (n: number) => (n === 1 ? '1 conflito' : `${n} conflitos`),
  mvNoConflicts: 'sem conflitos',
  mvAutoJoined: (n: number) => `${n} trecho(s) juntado(s) sozinho(s)`,
  mvPrev: 'Conflito anterior',
  mvNext: 'Próximo conflito',
  mvAcceptGithub: 'Aceitar GitHub',
  mvAcceptMine: 'Aceitar minha',
  mvAcceptBoth: 'Aceitar ambos',
  mvAcceptTitle: 'Vale só para os conflitos — o que juntou sozinho continua como está',
  mvInclude: 'Incluir este trecho no resultado',
  mvUnresolved: 'Conflito sem decisão — marque um dos lados acima',
  mvTwoWay: 'Sem a versão da última sincronização pra comparar: toda diferença precisa da sua decisão.',
  mvEditResult: 'Editar resultado',
  mvEditResultTitle: 'Digitar o resultado à mão — pra acrescentar algo ou desatar um merge complexo (ou dê duplo clique no resultado)',
  mvManualNotePreview:
    'Editado à mão — fica guardado neste item: ao Resolver, a revisão do merge já abre com este texto no campo (dá pra ajustar lá). Conflitos sem decisão ficam marcados entre <<<<<<< e >>>>>>> até você apagar as marcas.',
  mvBackToBoxes: 'Voltar às caixinhas',
  mvManualNote: 'Editado à mão — as caixinhas deixaram de valer. Conflitos sem decisão ficam marcados entre <<<<<<< e >>>>>>>: deixe o texto certo e apague as marcas.',
  mvShowLines: (n: number) => `Mostrar ${n} linha(s) sem mudança`,
  mvResolveFirst: (n: number) => `Resolva antes ${n} conflito(s) no merge`,
  decideFirst: (n: number) => (n === 1 ? 'Decida antes 1 conflito' : `Decida antes ${n} conflitos`),
  decideFirstTitle: 'Mostrar os conflitos que ainda esperam uma escolha: Minha, GitHub ou Merge',

  rcTitle: 'Mudanças no GitHub',
  rcConflictTitle: 'Conflito à vista no GitHub',
  rcChangedFile: (name: string) => `alterou ${name}`,
  rcRemovedFile: (name: string) => `removeu ${name}`,
  rcOtherFiles: (n: number) => `+${n} arquivo(s)`,
  rcItemsTitle: (n: number) => (n === 1 ? '1 item alterado' : `${n} itens alterados`),
  rcMoreItems: (n: number) => `+${n} — veja todos na revisão`,
  rcConflictNote: (n: number) =>
    `${n} item(ns) também mudaram aqui no mesmo ponto — o Pull traz o resto e abre só esses.`,
  rcMergesAlone: 'Sem conflito com o que você ainda não enviou — o Pull junta tudo sozinho.',
  rcFromCommitTitle: (n: number) => (n === 1 ? '1 item alterado no último commit' : `${n} itens alterados no último commit`),
  rcAlreadyHere: 'Você já tem essas mudanças aqui — não há nada delas para puxar.',
  rcEnvironments: 'Variáveis de environment',
  rcHere: 'Aqui',
  scTitle: 'Sincronização',
  scReceive: 'Receber',
  scSend: 'Enviar',
  scConflict: 'Conflito',
  scTabIncoming: 'Recebidos',
  scTabOutgoing: 'Para enviar',
  scTabConflicts: 'Conflitos',
  scIncomingHint: 'Mudou só no GitHub — entra sozinho.',
  scOutgoingHint: 'Mudou só aqui — sobe no próximo envio.',
  scConflictsHint: 'Mudou aqui e no GitHub — precisa da sua decisão.',
  scEmptyIncoming: 'Nada novo no GitHub.',
  scEmptyOutgoing: 'Nada esperando para enviar.',
  scEmptyConflicts: 'Nenhum conflito.',
  scLoading: 'Verificando o GitHub…',
  loadingApp: 'Carregando o DevFlow…',
  loadingAppSub: 'Abrindo o workspace, as abas e os environments.',
  switchingWorkspace: (name: string) => `Abrindo o workspace "${name}"…`,
  switchingWorkspaceSub: 'Salvando as abas abertas e carregando as collections e os environments.',
  sendingRequest: 'Enviando a request…',
  scCancelling: 'Cancelando…',
  scCancelTitle: 'Para no próximo ponto seguro — o que já terminou fica, e nada fica aplicado pela metade',
  scLoadCancelled: 'A leitura do GitHub foi cancelada.',
  scTryAgain: 'Tentar de novo',
  scCancelledResult: 'Cancelado — o que ainda não tinha sido aplicado ficou como estava.',
  scLoadingSub: 'Lendo e descriptografando os arquivos do workspace — dá para continuar usando o app enquanto isso.',
  scRefreshing: 'Atualizando a partir do GitHub…',
  mvColumnsResize: 'Arraste para mudar a largura das colunas — clique duas vezes para dividir ao meio',
  scItemsResize: 'Arraste para mudar a largura da lista — clique duas vezes para voltar ao padrão',
  scReadFailed: 'Não foi possível ler o GitHub. Tente de novo.',
  scWrongPassphrase:
    'A senha de sincronização não abre os arquivos do GitHub. O time pode tê-la trocado: digite a atual nas configurações do GitHub Sync.',
  scNotShownHere: (what: string) => `Também nesta aba: ${what}.`,
  scOpenSettings: 'Abrir configurações',
  scPick: 'Selecionar',
  scPickItem: (name: string) => `Selecionar "${name}" para enviar`,
  scPickImplied: 'Vai junto com a pasta ou a collection selecionada.',
  scPickDeleted: 'Um item apagado vai com a pasta dele, com a collection ou com o workspace inteiro.',
  scPickEnv: 'O environment vai inteiro, e não uma variável só.',
  scPickEnvDeleted: 'Um environment apagado sai do GitHub quando o workspace inteiro é enviado.',
  scSendPicked: (n: number) => `Enviar ${n} selecionado(s)`,
  scClearPicks: 'Limpar seleção',
  scCommitMessage: 'Mensagem do commit',
  scCommitMessageHint: 'Vazio, o commit leva a mensagem mostrada aqui. Ela não é criptografada no GitHub.',
  scNotConfigured: 'O GitHub Sync ainda não foi configurado: informe o token e o repositório nas configurações dele.',
  scTokenInvalid: 'O token do GitHub é inválido ou venceu. Atualize-o nas configurações do GitHub Sync para continuar sincronizando.',
  wsLoadLastFailed: 'Não foi possível carregar o último workspace aberto. Escolha outro no menu de workspaces.',
  wsOpenFailed: (name: string) => `Não foi possível abrir o workspace "${name}". Os dados dele podem estar corrompidos.`,
  wsCreateFailed: (name: string) => `Não foi possível criar o workspace "${name}".`,
  wsDeleteFailed: (name: string) => `Não foi possível excluir o workspace "${name}" por completo.`,
  wsOpened: (name: string) => `O workspace "${name}" está aberto.`,
  wsImported: (name: string) => `Workspace "${name}" importado do GitHub, com os dados.`,
  wsImportEmpty: (name: string, reason: string) =>
    `O workspace "${name}" foi criado aqui, mas os dados não foram baixados: ${reason} Para tentar de novo, abra a Sincronização e escolha "Só receber".`,
  wsRenameDataFailed: 'Workspace renomeado, mas parte dos dados salvos não pôde ser levada para o nome novo.',
  wsRenamedThere: (from: string, to: string) =>
    `"${from}" foi renomeado para "${to}" no GitHub. Nada foi enviado nem recebido: renomeie aqui também e sincronize de novo.`,
  wsRenamedThereTaken: (from: string, to: string) =>
    `"${from}" foi renomeado para "${to}" no GitHub, e você já tem um workspace "${to}" aqui. Nada foi enviado nem recebido: use o "${to}", ou renomeie o "${from}" aqui para mantê-lo separado.`,
  wsRenameHere: (to: string) => `Renomear para "${to}"`,
  wsRenamedHere: (to: string) => `Workspace renomeado para "${to}", como no GitHub. Sincronize de novo para continuar.`,
  autoPushDropped: (label: string) =>
    `O envio automático de "${label}" foi cancelado: o repositório, a branch ou o workspace mudou. Envie de novo.`,
  wsRenameRemoteFailed: 'Workspace renomeado aqui, mas a pasta no GitHub não pôde ser renomeada.',
  wsRenameRemoteBusy: 'Outra sincronização estava rodando.',
  wsRenameRemoteNext:
    'O próximo envio leva o workspace com o nome novo. A pasta antiga continua no GitHub, e "Baixar tudo e substituir" (Configurações, Avançado) pode trazê-la de volta: apague-a na lista de workspaces das configurações do GitHub Sync.',
  scRefresh: 'Atualizar',
  scNoWorkspace: 'Abra um workspace com a sincronização do GitHub configurada para ver o que sincronizar.',
  scKeptMine: 'mudou dos dois lados — fica a sua',
  scFilteredBy: (label: string) => `Só "${label}"`,
  scShowAll: 'Mostrar tudo',
  scLastChange: (author: string, when: string) => `última mudança de ${author}${when ? ` · ${when}` : ''}`,
  scDirIncoming: (change: string) =>
    change === 'new'
      ? 'Você vai RECEBER este item novo do GitHub'
      : change === 'deleted'
        ? 'Foi apagado no GitHub — receber APAGA daqui'
        : 'Você vai RECEBER esta mudança do GitHub — o lado do GitHub substitui o seu',
  scDirOutgoing: (change: string) =>
    change === 'new'
      ? 'Você vai ENVIAR este item novo para o GitHub'
      : change === 'deleted'
        ? 'Você apagou aqui — enviar APAGA do GitHub'
        : 'Você vai ENVIAR esta mudança para o GitHub — o seu lado substitui o do GitHub',
  scDirConflict: 'Mudou aqui E no GitHub — você decide o que fica',
  scDirBy: (author: string, when: string) => `Alterado por ${author}${when ? ` · ${when}` : ''} no GitHub`,
  scDirByYou: (name: string) => `Alterado por você${name ? ` (${name})` : ''} neste computador — ainda não enviado`,
  scDirByUnknown: 'Autor no GitHub indisponível',
  scDirReceiveBtn: 'Receber este item',
  scDirSendBtn: 'Enviar este item',
  scDirResolveBtn: 'Resolver este item',
  scReceiveThis: 'Receber só este',
  scReceiveThisTitle: 'Traz só este item do GitHub — o resto fica como está',
  scResolveThis: 'Resolver',
  scResolveThisTitle: 'Abre a revisão só deste item pra decidir o que fica',
  scReceiveOnly: 'Só receber',
  scSendOnly: 'Só enviar',
  scSyncAll: 'Sincronizar tudo',
  scResolve: 'Resolver conflitos',
  scRunning: 'Sincronizando…',
  scSyncAllHint: 'Sincronizar tudo recebe, mescla e envia — só para em conflito de verdade.',
  scResolveHint: 'Abre a revisão só com os conflitos: escolha Minha, GitHub ou Merge em cada um.',
  scWholeWorkspace: 'Os botões valem para o workspace inteiro.',
  scSendOnlyScoped: (label: string) => `Enviar só "${label}"`,
  scScopedHint: 'Enviar vale só para este item; Receber e Sincronizar tudo valem para o workspace inteiro.',
  scMarkers: 'Marcadores',
  scBehindOnly: (n: number) =>
    `${n} arquivo(s) mudaram no GitHub, mas já estão iguais aos daqui — Receber os marca como lidos.`,
  scResultDismiss: 'Fechar',
  scResultMore: (n: number) => `+${n} mais`,
  scAllSynced: 'Tudo sincronizado com o GitHub',
  scContent: 'Conteúdo',
  scInsideRequests: (n: number) => `Requests dentro (${n})`,
  scShowFullRequest: 'Ver a request completa (com o payload)',
  scHideFullRequest: 'Esconder a request completa',
  scOpenInTab: 'Abrir',
  scDiscard: 'Descartar',
  scDiscardAll: 'Descartar tudo',
  scDiscardCancel: 'Cancelar',
  scRemoveHere: 'Apagar daqui',
  scDeleteDialogTitle: (label: string) => `Apagar "${label}" deste computador?`,
  scDiscardDialogTitle: (label: string) => `Descartar suas mudanças em "${label}"?`,
  scDiscardAllDialogTitle: (label: string, createdHere: boolean) =>
    createdHere ? `Apagar a collection "${label}" deste computador?` : `Descartar todas as mudanças de "${label}"?`,
  scDiscardEnvDialogTitle: (label: string) => `Descartar a mudança em "${label}"?`,
  scDeleteNotJustCommit:
    'Isto não tira o item só do envio (do commit): ele é apagado da sua collection neste computador. Ele não existe no GitHub, então não há outra cópia — só o "Desfazer", logo em seguida.',
  scDiscardNotJustCommit:
    'Isto não tira o item só do envio (do commit): o próprio item muda neste computador, e as suas mudanças nele são perdidas. O "Desfazer" fica disponível logo em seguida.',
  scSendWithoutHint: 'Para enviar sem ele, use o "Enviar" só nos itens que quiser mandar.',
  scDiscardTitle: 'Volta à versão do GitHub — nada é enviado',
  scUndo: 'Desfazer',
  scUndoTitle: 'Desfaz esta mudança aqui: o item volta à versão do GitHub (um item apagado volta pra collection) — nada é enviado',
  scDiscardConfirm: (change: string, label: string, folder: boolean, inside = 0) =>
    (change === 'new'
      ? folder
        ? `"${label}" foi criada aqui e não existe no GitHub — será apagada daqui${inside ? `, com as ${inside} request(s) que tem dentro` : ''}.`
        : `"${label}" foi criado aqui e não existe no GitHub — será apagado daqui.`
      : change === 'deleted'
        ? folder
          ? `"${label}" volta do GitHub${inside ? `, com as ${inside} request(s) que tem lá` : ''}.`
          : `"${label}" volta, com o conteúdo do GitHub.`
        : change === 'moved' || change === 'reordered'
          ? `"${label}" volta para onde está no GitHub, com o conteúdo de lá${folder ? ' (e o que tem dentro lá)' : ''}.`
          : folder
            ? `Suas mudanças dentro de "${label}" serão perdidas — a pasta volta à versão do GitHub.`
            : `Suas mudanças em "${label}" serão perdidas — ele volta à versão do GitHub.`) +
    ' Nada é enviado.',
  scDiscardAllConfirm: (label: string, createdHere = false, inside = 0) =>
    createdHere
      ? `"${label}" foi criada aqui e não existe no GitHub — a collection inteira será apagada daqui${inside ? `, com as ${inside} request(s) que tem dentro` : ''}. Nada é enviado.`
      : `Todas as mudanças não enviadas de "${label}" serão perdidas — a collection volta à versão do GitHub. Nada é enviado.`,
  scDiscardNeedsParent: (label: string, parent: string) =>
    `"${label}" estava dentro de "${parent}", que também foi apagada aqui — a pasta volta só com este item.`,
  scDiscardEnvConfirm: (label: string) => `"${label}" volta ao valor do GitHub. Nada é enviado.`,
  scDiscarded: (label: string) => `"${label}" voltou à versão do GitHub. Nada foi enviado.`,
  scDiscardNothing: (label: string) => `"${label}" já está igual ao GitHub — nada a descartar.`,
  scDiscardStale: 'Atualize a Sincronização e tente de novo.',
  scDiscardEverythingHint: 'Descarta tudo o que não foi enviado: o workspace inteiro fica igual ao GitHub — nada é enviado',
  scDiscardEverythingTitle: (workspace: string) => `Descartar tudo o que não foi enviado em "${workspace}"?`,
  scDiscardEverythingWarning:
    'O workspace inteiro neste computador fica igual ao GitHub, e as suas mudanças não enviadas são perdidas. O "Desfazer" fica disponível logo em seguida.',
  scDiscardEverythingConfirm: (n: { created: number; changed: number; conflicts: number; envs: number; markers: number; incoming: number }) =>
    [
      n.created && `${n.created} item(ns) criado(s) aqui será(ão) apagado(s) (não existem no GitHub).`,
      n.changed && `${n.changed} item(ns) alterado(s), movido(s) ou apagado(s) volta(m) à versão do GitHub.`,
      n.conflicts && `${n.conflicts} conflito(s) fica(m) com a versão do GitHub.`,
      n.envs && `${n.envs} mudança(s) de environment volta(m) ao GitHub; environments e variáveis criados aqui são apagados.`,
      n.markers && `${n.markers} mudança(s) de marcador volta(m) ao GitHub.`,
      n.incoming && `${n.incoming} mudança(s) a receber entra(m) junto.`,
      'Nada é enviado.',
    ].filter(Boolean).join(' '),
  scDiscardedEverything: 'Tudo foi descartado: o workspace está igual ao GitHub. Nada foi enviado.',
  scDiscardEverythingEmpty: 'Este workspace ainda não tem collections no GitHub. Descartar apagaria tudo, então nada foi mudado.',
  scMovedFromTo: (from: string, to: string) => `Movido: ${from} → ${to}`,
  scBadgeHint: (change: string, tab: string): string => {
    if (change === 'conflict' || tab === 'conflicts') return 'Mudou aqui e no GitHub — precisa da sua decisão.'
    const out = tab === 'outgoing'
    const hints: Record<string, [string, string]> = {
      new: ['Criado aqui — ainda não existe no GitHub.', 'Criado no GitHub — vai entrar aqui.'],
      changed: ['Alterado aqui desde a última sincronização.', 'Alterado no GitHub desde a última sincronização.'],
      deleted: ['Apagado aqui — será apagado no GitHub ao enviar.', 'Apagado no GitHub — será apagado aqui.'],
      moved: ['Movido aqui — vai mudar de lugar no GitHub ao enviar.', 'Movido no GitHub — vai mudar de lugar aqui.'],
      reordered: ['Reordenado aqui.', 'Reordenado no GitHub.'],
    }
    return (hints[change] ?? ['', ''])[out ? 0 : 1]
  },
  scCountNew: (n: number) => `${n} nova(s)`,
  scCountChanged: (n: number) => `${n} alterada(s)`,
  scCountDeleted: (n: number) => `${n} apagada(s)`,
  scCountMoved: (n: number) => `${n} movida(s)`,
  scCountConflicts: (n: number) => `${n} conflito(s)`,
  scCountEnv: (n: number) => `${n} variável(is) de environment`,
  scCountMarkers: (n: number) => `${n} marcador(es)`,
  scIndicatorSynced: 'Sincronizado com o GitHub — clique para abrir a Sincronização',
  scSyncedItem: (label: string) => `"${label}" está sincronizado com o GitHub`,
  scCheckedAt: (time: string) => `Verificado às ${time}`,
  scSessionTokensNote: (n: number) =>
    `${n} token(s) de sessão ficam só nesta máquina — nunca sobem para o GitHub.`,
  scSentSummary: (items: number, envs: number) =>
    `Enviado ao GitHub: ${[items ? `${items} item(ns) de collection` : '', envs ? `${envs} variável(is) de environment` : ''].filter(Boolean).join(' e ')}.`,
  scSentItem: (label: string) => `"${label}" enviado ao GitHub.`,
  scOpen: 'Abrir Sincronização',
  scOpenItem: 'Sincronização…',
  scOpenItemTitle: 'Abrir a Sincronização só com esta collection',
  scSendOnlyFolder: 'Enviar esta pasta…',
  scSendOnlyRequest: 'Enviar esta request…',
  scSendThis: 'Enviar',
  scSendThisTitle: 'Enviar só este item',
  scViewInSync: 'Ver na Sincronização',
  scEnvOpenTitle: 'Abrir a Sincronização só com este environment',
  scWorkspaceSyncTitle: 'Abrir a Sincronização deste workspace',
  scDangerTitle: 'Zona de perigo',
  scReplaceAllTitle: 'Baixar tudo e substituir',
  scReplaceAllBody:
    'Baixa todos os workspaces do repositório e SUBSTITUI as cópias daqui — sem revisão, sem mescla. Workspaces com alteração não enviada são pulados. Para o dia a dia, use a Sincronização.',
  scReplaceAllButton: 'Baixar tudo e substituir…',
  scReplaceAllConfirm: 'Substituir todos os workspaces daqui pelos do GitHub? Não dá para desfazer.',
  scReplaceAllConfirmButton: 'Substituir tudo',
  scCancel: 'Cancelar',
  scAdvanced: 'Avançado',
  scReplaceAllUnavailable: 'Configure a sincronização do GitHub antes.',
  scIndicatorTitle: (incoming: number | null, outgoing: number, conflicts: number | null) =>
    [
      incoming === null ? null : `${incoming} arquivo(s) para receber`,
      `${outgoing} para enviar`,
      conflicts === null ? null : `${conflicts} conflito(s)`,
    ].filter(Boolean).join(' · ') + ' — abrir Sincronização',
  rcPreview: 'Prévia',
  rcHide: 'Ocultar',
  rcNoPreview: 'Abra a revisão para ver o que mudou neste arquivo.',
  rcPull: 'Revisar e puxar',
  rcResolve: 'Resolver agora',
  rcLater: 'Depois',
  rcViewDiff: 'Ver diferença',
  rcViewDiffTitle: 'Abrir as diferenças lado a lado (formato do Visual Studio)',
  mdTitle: 'Diferenças',
  mdSimulation: 'Simulação — marque as caixinhas para ver o resultado. Nada é aplicado daqui.',
  mdNoFields: 'Nada para comparar linha a linha: o item foi criado, apagado ou movido.',
  mdEnvNote: 'Variáveis de environment aparecem só pelo nome — o valor costuma ser token.',
  mdItems: (n: number) => (n === 1 ? '1 item' : `${n} itens`),
  scBackToList: 'Voltar à lista',
  scOpenInWindow: 'Abrir em outra janela',
  scDiffViewTitle: 'Ver as diferenças lado a lado, aqui nesta janela',
  rcBadge: { new: 'novo', deleted: 'apagado', changed: 'alterado', moved: 'movido', reordered: 'reordenado', conflict: 'conflito' },
  authMaskedResult: 'Valores sensíveis ocultos. Clique em Mostrar para ver e editar o resultado.',
  escapeArmed: 'Aperte Esc de novo para fechar e descartar suas escolhas e merges.',
  maximize: 'Maximizar',
  restore: 'Restaurar tamanho',
  splitterTitle: 'Arraste (ou use as setas) para mudar a largura da lista de itens e do painel de merge — clique duas vezes para voltar ao padrão',

  filterPlaceholder: 'Filtrar por nome ou pasta',
  anyChange: 'Qualquer mudança',
  changedOption: 'Alterado',
  onlyOnGithubOption: 'Só no GitHub',
  onlyHereOption: 'Só aqui',
  conflicts: 'Conflitos',
  conflictsTitle: 'Mostrar só o que mudou dos dois lados',
  clear: 'Limpar',
  nothingMatches: 'Nada corresponde a este filtro.',

  rootPendingTitle: 'Você tem mudanças locais aqui que nunca foram enviadas',
  yoursTag: 'seu',
  yoursTagLabel: 'Mudança sua ainda não enviada — escolher GitHub a desfaz',
  conflictLabel: 'Mudou dos dois lados — escolher GitHub descarta a sua versão',

  pickItem: 'Escolha um item para ver o que mudou.',
  checkingWho: 'Verificando quem alterou no GitHub…',
  lastCommitTitle: (message: string, date: string) => `Último commit desta collection no GitHub: "${message}" — ${date}`,
  lastChangedBy: 'Collection alterada por último no GitHub por',
  pendingFallbackDetail:
    'Você tem mudanças nesta collection que nunca foram enviadas. Escolher GitHub substitui a sua cópia pela do GitHub, e não dá para desfazer.',
  nowGithub: '(Agora: GitHub.)',
  nowMerged: '(Agora: Merge.)',
  nowMine: '(Agora: Minha.)',
  nowUndecided: '(Ainda sem decisão: escolha um lado.)',

  footerSummary: (fromGithub: number, mine: number) => `${fromGithub} do GitHub · ${mine} minhas`,
  discardLocal: (n: number) => ` · ${n} descartam trabalho local`,
  cancelPush: 'Cancelar push',
  cancelPushTitle: 'Fechar sem enviar nada',
  workspaceChangeSyncRunning: 'Um sync está rodando. Mude de workspace quando ele terminar.',
  workspaceChangeReviewOpen: 'Aplique ou feche a revisão aberta antes de mudar de workspace.',
  applyWaitSync: 'Nada foi aplicado. A revisão continua aberta — aplique de novo quando o sync terminar.',
  fixJsonFirst: (n: number) => `Corrija antes ${n} valor(es) JSON inválido(s)`,
  pushMineTitle: 'Enviar a sua versão como está. As mudanças do GitHub listadas aqui são substituídas pelas suas.',
  mergePushTitle: (n: number) =>
    `Usar a versão do GitHub nos ${n} item(ns) em GitHub, manter a sua no resto e enviar o resultado`,
  keepAsIsTitle: 'Não aceitar nada do GitHub e manter tudo aqui como está',
  pushMine: 'Enviar a minha (sobrescrever o GitHub)',
  mergePush: (n: number) => `Mesclar e enviar (${n})`,
  keepAsIs: 'Manter como está',
  apply: (n: number) => `Aplicar ${n}`,

  justNow: 'agora mesmo',
  minAgo: (n: number) => `há ${n} min`,
  hoursAgo: (n: number) => `há ${n} h`,
  daysAgo: (n: number) => `há ${n} dia${n === 1 ? '' : 's'}`,

  entriesChanged: (changed: number, total: number) =>
    `${changed} de ${total} ${total === 1 ? 'entrada alterada' : 'entradas alteradas'}`,
  showValue: 'Mostrar valor',
  hideValue: 'Ocultar valor',
  disabledSide: 'Desativado deste lado',
  off: 'desl.',
  here: 'Aqui',
  notHere: 'Não existe aqui',
  goneOnGithub: 'Removido no GitHub',
  fixJsonToChoose: 'Corrija o JSON abaixo para escolher por entrada',
  keepSide: (side: string) => `Manter a versão de ${side}`,

  status: {
    onlyOnGithub: { label: 'Só no GitHub', detail: 'Isto existe só no GitHub — aceitar adiciona aqui.' },
    onlyHere: { label: 'Só aqui', detail: 'Isto existe só aqui — aceitar remove.' },
    changed: { label: 'Alterado', detail: 'Aceitar substitui a sua versão pela do GitHub.' },
    newOnGithub: { label: 'Novo no GitHub', detail: 'Alguém adicionou isto no GitHub — aceitar adiciona aqui.' },
    deletedHereChangedOnGithub: {
      label: 'Apagado aqui, alterado no GitHub',
      detail:
        'Você apagou isto, e alguém alterou no GitHub. Escolha GitHub para trazer de volta a versão de lá, ou Minha para manter apagado.',
    },
    deletedHere: {
      label: 'Apagado aqui',
      detail: 'Você apagou isto e ainda não enviou. Minha mantém apagado; GitHub traz de volta.',
    },
    newHere: {
      label: 'Novo aqui',
      detail: 'Você criou isto e ainda não enviou. Minha mantém — vai no seu próximo push. GitHub apaga a sua cópia.',
    },
    changedHereDeletedOnGithub: {
      label: 'Alterado aqui, apagado no GitHub',
      detail: 'Alguém apagou isto no GitHub depois que você alterou aqui. GitHub apaga a sua cópia; Minha mantém.',
    },
    deletedOnGithub: { label: 'Apagado no GitHub', detail: 'Alguém apagou isto no GitHub — aceitar apaga aqui também.' },
    changedBoth: {
      label: 'Alterado dos dois lados',
      detail:
        'Você e alguém no GitHub alteraram isto. GitHub usa a versão de lá, Minha mantém a sua, Mesclar deixa combinar campo a campo abaixo.',
    },
    changedHere: {
      label: 'Alterado aqui',
      detail: 'Só você alterou isto. Minha mantém a sua versão; GitHub volta para a de lá.',
    },
    changedOnGithub: { label: 'Alterado no GitHub', detail: 'Só o GitHub alterou isto — aceitar é seguro.' },
  },
}

const STRINGS: Record<Language, SyncDiffStrings> = { en, 'pt-BR': ptBR }

export function syncDiffStrings(language: Language): SyncDiffStrings {
  return STRINGS[language] ?? en
}

export function useSyncDiffStrings(): SyncDiffStrings {
  return syncDiffStrings(useLanguage())
}
