import type { Tab } from '@/app/types/Tab';
import { visibleTabs, type TabGroup } from './tabGroups';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { findNodeById } from '@/components/collection-tree/utils/tree.utils';

// ─────────────────────────────────────────────────────────────────────────
// Decisões de fechar e trocar de aba, fora do AppLayout para ter teste.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Depois de "Save and close": o que fecha e o que fica.
 *
 * O save pode recusar uma aba (request que não existe mais neste workspace,
 * conflito com o que chegou num sync, Try cujo example sumiu). Fechar essa
 * aba junto apagava a edição — logo depois de a pessoa escolher salvar. Ela
 * fica aberta, ao lado do aviso que explica o porquê.
 */
export function splitCloseAfterSave(
  tabIds: string[],
  unsavedIds: ReadonlySet<string>
): { close: string[]; keep: string[] } {
  const close: string[] = [];
  const keep: string[] = [];
  for (const id of tabIds) (unsavedIds.has(id) ? keep : close).push(id);
  return { close, keep };
}

/**
 * Ctrl+Tab / Ctrl+Shift+Tab: a próxima aba na direção `delta`, entre as que
 * a barra MOSTRA. Contando as de um grupo recolhido, a aba ativa virava uma
 * que não aparece em lugar nenhum.
 */
export function cycleTabId(
  tabs: Tab[],
  groups: TabGroup[],
  activeId: string | null,
  delta: 1 | -1
): string | null {
  const shown = visibleTabs(tabs, groups);
  if (shown.length === 0) return null;
  const current = shown.findIndex(t => t.id === activeId);
  if (current === -1) {
    // A ativa está escondida (ou não há): parte da posição dela na lista
    // inteira, para seguir na direção certa a partir de onde ela está.
    const fullIdx = tabs.findIndex(t => t.id === activeId);
    if (fullIdx === -1) return shown[0].id;
    const after = shown.find(t => tabs.indexOf(t) > fullIdx);
    const before = [...shown].reverse().find(t => tabs.indexOf(t) < fullIdx);
    return delta === 1 ? (after ?? shown[0]).id : (before ?? shown[shown.length - 1]).id;
  }
  return shown[(current + delta + shown.length) % shown.length].id;
}

/**
 * Aba que fica ativa quando a ativa fecha: a vizinha da esquerda, depois a
 * da direita, entre as visíveis. Só se nenhuma restante aparece na barra
 * (todas num grupo recolhido) cai na vizinha da lista inteira.
 */
export function neighborAfterClose(
  tabs: Tab[],
  groups: TabGroup[],
  closingId: string
): string | null {
  const idx = tabs.findIndex(t => t.id === closingId);
  const rest = tabs.filter(t => t.id !== closingId);
  if (rest.length === 0) return null;
  if (idx === -1) return rest[0].id;
  const shown = new Set(visibleTabs(rest, groups).map(t => t.id));
  for (let i = idx - 1; i >= 0; i--) if (shown.has(tabs[i].id)) return tabs[i].id;
  for (let i = idx + 1; i < tabs.length; i++) if (shown.has(tabs[i].id)) return tabs[i].id;
  return rest[Math.max(0, idx - 1)].id;
}

/**
 * Ao ativar uma aba por fora da barra (clique na árvore, "Open all"): abre o
 * grupo recolhido em que ela está, como o Chrome. Sem isto a aba ficava
 * ativa sem aparecer na barra. Nada a mudar: devolve o mesmo array.
 */
export function expandGroupOfTab(tabs: Tab[], groups: TabGroup[], tabId: string): TabGroup[] {
  const groupId = tabs.find(t => t.id === tabId)?.groupId;
  if (!groupId) return groups;
  const group = groups.find(g => g.id === groupId);
  if (!group?.collapsed) return groups;
  return groups.map(g => (g.id === groupId ? { ...g, collapsed: false } : g));
}

/**
 * Abas criadas pelo "+" que ainda não foram gravadas em pasta nenhuma. Não
 * são órfãs (request apagada, outro workspace): nunca estiveram na árvore, e
 * salvar é escolher uma pasta para elas.
 */
export function splitNeverSaved(
  tabs: Tab[],
  tree: CollectionItem[]
): { neverSaved: Tab[]; rest: Tab[] } {
  const neverSaved: Tab[] = [];
  const rest: Tab[] = [];
  for (const t of tabs) (t.isNew && !findNodeById(tree, t.id) ? neverSaved : rest).push(t);
  return { neverSaved, rest };
}

/** Um example não é uma request solta: não tem como ir sozinho para uma pasta. */
export function canPlaceInFolder(tab: Tab): boolean {
  return tab.kind !== 'example';
}

/**
 * Id da request criada ao salvar uma aba solta numa pasta. A do "+" mantém o
 * da aba. A órfã ganha um novo: a request apagada pode voltar (Undo, sync) e
 * ficariam dois itens com o mesmo id.
 */
export function placedRequestId(tab: Tab, newId: string): string {
  return tab.isNew ? tab.id : newId;
}

/** A aba solta depois de gravada numa pasta: passa a ser aquela request. */
export function tabAfterPlacing(tab: Tab, item: CollectionItem): Tab {
  return {
    ...tab,
    id: item.id,
    name: item.name,
    isNew: undefined,
    tryOfExampleId: undefined,
    isDirty: false,
  };
}
