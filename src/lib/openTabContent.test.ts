import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Tab } from '@/app/types/Tab';
import { editedSince, sessionBases, sessionTabsOnTree } from './openTabContent';

const item = (url: string, over: Partial<CollectionItem> = {}) =>
  ({ id: 'r', name: 'R', type: 'request', method: 'GET', request: { url, headers: [] }, ...over }) as unknown as CollectionItem;
const build = (i: CollectionItem) => ({ id: i.id, name: i.name, urlInput: i.request?.url, isDirty: false }) as Tab;
const apply = (i: CollectionItem, t: Tab) =>
  ({ ...i, name: t.name, request: { ...i.request, url: t.urlInput } }) as unknown as CollectionItem;
const tab = (urlInput: string, over: Partial<Tab> = {}) => ({ id: 'r', name: 'R', urlInput, isDirty: false, ...over }) as Tab;
const open = (t: Tab, tree: CollectionItem[], bases?: Record<string, CollectionItem>) =>
  sessionTabsOnTree([t], bases, [{ id: 'c', name: 'C', type: 'folder', item: tree } as CollectionItem], apply, build);

describe('abrir uma sessão salva', () => {
  it('aba sem edição mostra a request de agora, no mesmo grupo', () => {
    const { tabs } = open(tab('velha', { groupId: 'g' }), [item('nova')]);
    expect(tabs[0]).toMatchObject({ urlInput: 'nova', groupId: 'g', isDirty: false });
  });
  it('sem diferença, a aba é a mesma (a sessão não aparece como alterada)', () => {
    const t = tab('igual');
    expect(open(t, [item('igual')]).tabs[0]).toBe(t);
  });
  it('aba com edição fica, e a base volta se a request mudou', () => {
    const t = tab('minha', { isDirty: true });
    const base = item('velha');
    const changed = open(t, [item('nova')], { r: base });
    expect(changed.tabs[0]).toBe(t);
    expect(changed.bases.get('r')).toBe(base);
    expect(open(t, [item('velha', { item: [item('example')] })], { r: base }).bases.size).toBe(0);
  });
  it('request que não existe mais: a aba fica como foi salva', () => {
    const t = tab('velha');
    expect(open(t, []).tabs[0]).toBe(t);
  });
});

describe('sessionBases', () => {
  it('só as abas editadas, com a base conhecida na frente da árvore', () => {
    const tree = [item('agora', { item: [item('filho', { id: 'x' })] })];
    expect(sessionBases([tab('a')], new Map(), tree)).toEqual({});
    const dirty = [tab('a', { isDirty: true })];
    expect(sessionBases(dirty, new Map(), tree).r).toEqual(item('agora'));
    expect(sessionBases(dirty, new Map([['r', item('antes')]]), tree).r.request?.url).toBe('antes');
  });
});

describe('editedSince', () => {
  it('digitar conta; resposta, sub-aba, grupo e cópia igual não', () => {
    const saved = tab('a', { params: [] });
    expect(editedSince(saved, { ...saved, urlInput: 'b' })).toBe(true);
    expect(editedSince(saved, { ...saved, params: [], response: {} as never, activeRequestTab: 'body', groupId: 'g', isDirty: true })).toBe(false);
  });
});
