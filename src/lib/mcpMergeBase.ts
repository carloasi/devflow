import type { CollectionItem } from '@/app/types/CollectionItem';
import { findNodeById } from '@/components/collection-tree/utils/tree.utils';

/**
 * Antes de uma ferramenta do MCP gravar o item `id`: se a aba dele tem edição
 * não salva, guarda a versão de AGORA (a de antes da mudança) como a base da
 * edição — o Save junta a aba com o que o agente gravou (tabSaveMerge), como
 * depois de um sync, em vez de gravar a aba inteira por cima.
 *
 * Já tendo base (um sync ou outra mudança antes), fica a mais antiga: é dela
 * que a aba é cópia.
 */
export function rememberMergeBase(
  bases: Map<string, CollectionItem>,
  tabs: readonly { id: string; isDirty?: boolean }[],
  id: string,
  tree: CollectionItem[]
): void {
  if (bases.has(id) || !tabs.some(t => t.id === id && t.isDirty)) return;
  const before = findNodeById(tree, id);
  if (before) bases.set(id, before);
}

/**
 * O script que o agente gravou (set_request_script) nas abas abertas: a aba SEM
 * edição passa a mostrá-lo; a aba COM edição não salva fica como está — o Save
 * junta as duas coisas (rememberMergeBase + tabSaveMerge), como no update_request.
 * Antes o script do agente substituía o da aba mesmo com edição, e o que o
 * usuário tinha digitado sumia sem aviso.
 */
export function tabsAfterScriptWrite<T extends { id: string; isDirty?: boolean; scripts?: { preRequest: string; postResponse: string } }>(
  tabs: T[],
  id: string,
  phase: 'preRequest' | 'postResponse',
  code: string
): T[] {
  return tabs.map(t =>
    t.id === id && !t.isDirty
      ? {
          ...t,
          scripts: {
            preRequest: phase === 'preRequest' ? code : (t.scripts?.preRequest ?? ''),
            postResponse: phase === 'postResponse' ? code : (t.scripts?.postResponse ?? ''),
          },
        }
      : t
  );
}
