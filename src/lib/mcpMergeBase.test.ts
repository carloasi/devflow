import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { rememberMergeBase, tabsAfterScriptWrite } from './mcpMergeBase';
import { mergeTabSave } from './sync/tabSaveMerge';
import { replaceNodeFields } from '@/mcp/treeEdit';

const req = (o: { body?: string; description?: string } = {}): CollectionItem =>
  ({
    id: 'r', name: 'Order', type: 'request', method: 'POST',
    ...(o.description ? { description: o.description } : {}),
    request: { url: '/x', urlexport: { host: [], path: [], raw: '/x' }, headers: [], body: o.body ?? 'b0' },
  }) as CollectionItem;

describe('agente (MCP) muda uma request cuja aba tem edição não salva', () => {
  it('a versão de antes vira a base, e o Save junta a sua edição com a doc do agente', () => {
    const bases = new Map<string, CollectionItem>();
    let tree: CollectionItem[] = [req()];
    rememberMergeBase(bases, [{ id: 'r', isDirty: true }], 'r', tree);
    tree = replaceNodeFields(tree, 'r', req({ description: 'Doc do agente' }));

    const base = bases.get('r')!;
    const mine = req({ body: 'meu body' }); // a aba: editou o body, sem doc
    const merged = mergeTabSave({ base, mineBase: base, mine, theirs: tree[0] });
    expect(merged.ok).toBe(true);
    expect(merged.ok && merged.item.description).toBe('Doc do agente');
    expect(merged.ok && merged.item.request!.body).toBe('meu body');
  });

  it('aba sem edição (ela recarrega) ou já com base: não guarda nada novo', () => {
    const bases = new Map<string, CollectionItem>();
    rememberMergeBase(bases, [{ id: 'r', isDirty: false }], 'r', [req()]);
    expect(bases.size).toBe(0);
    const older = req({ body: 'antes do sync' });
    bases.set('r', older);
    rememberMergeBase(bases, [{ id: 'r', isDirty: true }], 'r', [req({ body: 'depois' })]);
    expect(bases.get('r')).toBe(older);
  });
});

describe('set_request_script do agente numa request aberta', () => {
  type T = { id: string; isDirty?: boolean; scripts?: { preRequest: string; postResponse: string } };
  const tab = (isDirty: boolean): T => ({ id: 'r', isDirty, scripts: { preRequest: 'pre do usuário', postResponse: 'post digitado e não salvo' } });

  it('aba com edição não salva fica como está (antes: o script do agente apagava o que o usuário digitou)', () => {
    const [after] = tabsAfterScriptWrite([tab(true)], 'r', 'postResponse', 'código do agente');
    expect(after.scripts!.postResponse).toBe('post digitado e não salvo');
  });

  it('aba sem edição passa a mostrar o script novo; as outras abas não mudam', () => {
    const other: T = { id: 'x', scripts: { preRequest: 'a', postResponse: 'b' } };
    const [after, untouched] = tabsAfterScriptWrite([tab(false), other], 'r', 'postResponse', 'código do agente');
    expect(after.scripts).toEqual({ preRequest: 'pre do usuário', postResponse: 'código do agente' });
    expect(untouched).toBe(other);
  });

  it('com a base guardada, o Save junta: a edição do usuário fica e o script do agente também', () => {
    const bases = new Map<string, CollectionItem>();
    const withScripts = (pre: string, post: string, body = 'b0') =>
      ({ ...req({ body }), request: { ...req({ body }).request!, scripts: { preRequest: pre, postResponse: post } } }) as CollectionItem;
    let tree: CollectionItem[] = [withScripts('', '')];
    rememberMergeBase(bases, [{ id: 'r', isDirty: true }], 'r', tree);
    tree = [withScripts('', 'código do agente')];
    // O usuário mudou o body na aba (sem salvar); o agente gravou o post-response.
    const base = bases.get('r')!;
    const merged = mergeTabSave({ base, mineBase: base, mine: withScripts('', '', 'body do usuário'), theirs: tree[0] });
    expect(merged.ok).toBe(true);
    expect(merged.ok && merged.item.request!.body).toBe('body do usuário');
    expect(merged.ok && merged.item.request!.scripts!.postResponse).toBe('código do agente');
  });
});
