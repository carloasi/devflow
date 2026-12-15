import { describe, it, expect } from 'vitest';
import {
  canPlaceInFolder,
  cycleTabId,
  expandGroupOfTab,
  neighborAfterClose,
  placedRequestId,
  splitCloseAfterSave,
  splitNeverSaved,
  tabAfterPlacing,
} from './tabClose';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { TabGroup } from './tabGroups';
import type { Tab } from '@/app/types/Tab';

const tab = (id: string, groupId?: string): Tab => ({ id, name: id, groupId } as Tab);
const collapsed: TabGroup[] = [{ id: 'g', name: 'g', color: 0, collapsed: true }];
const open: TabGroup[] = [{ id: 'g', name: 'g', color: 0 }];
// a | [g: b c] (recolhido) | d
const tabs = [tab('a'), tab('b', 'g'), tab('c', 'g'), tab('d')];

describe('splitCloseAfterSave', () => {
  it('a aba que o save recusou fica aberta', () => {
    expect(splitCloseAfterSave(['a', 'b', 'c'], new Set(['b']))).toEqual({ close: ['a', 'c'], keep: ['b'] });
  });
  it('sem recusa fecha tudo', () => {
    expect(splitCloseAfterSave(['a', 'b'], new Set())).toEqual({ close: ['a', 'b'], keep: [] });
  });
});

describe('cycleTabId', () => {
  it('pula as abas de um grupo recolhido', () => {
    expect(cycleTabId(tabs, collapsed, 'a', 1)).toBe('d');
    expect(cycleTabId(tabs, collapsed, 'd', -1)).toBe('a');
    expect(cycleTabId(tabs, collapsed, 'd', 1)).toBe('a');
  });
  it('com o grupo aberto passa por todas', () => {
    expect(cycleTabId(tabs, open, 'a', 1)).toBe('b');
    expect(cycleTabId(tabs, open, 'a', -1)).toBe('d');
  });
  it('ativa escondida: segue a direção a partir de onde ela está', () => {
    expect(cycleTabId(tabs, collapsed, 'b', 1)).toBe('d');
    expect(cycleTabId(tabs, collapsed, 'c', -1)).toBe('a');
  });
  it('sem ativa começa na primeira visível; sem visíveis, null', () => {
    expect(cycleTabId(tabs, collapsed, null, 1)).toBe('a');
    expect(cycleTabId([tab('b', 'g')], collapsed, 'b', 1)).toBeNull();
  });
});

describe('neighborAfterClose', () => {
  it('não ativa uma aba de grupo recolhido', () => {
    // Fechar d: a vizinha da lista seria c, escondida.
    expect(neighborAfterClose(tabs, collapsed, 'd')).toBe('a');
    // Fechar a: sem visível à esquerda, vai para a direita.
    expect(neighborAfterClose(tabs, collapsed, 'a')).toBe('d');
  });
  it('com o grupo aberto, a vizinha da esquerda como antes', () => {
    expect(neighborAfterClose(tabs, open, 'd')).toBe('c');
    expect(neighborAfterClose(tabs, open, 'a')).toBe('b');
  });
  it('só restam abas escondidas: cai na vizinha da lista', () => {
    expect(neighborAfterClose([tab('a'), tab('b', 'g'), tab('c', 'g')], collapsed, 'a')).toBe('b');
  });
  it('última aba: null', () => {
    expect(neighborAfterClose([tab('a')], open, 'a')).toBeNull();
  });
});

describe('expandGroupOfTab', () => {
  it('abre o grupo recolhido da aba que vai ficar ativa', () => {
    const next = expandGroupOfTab(tabs, collapsed, 'b');
    expect(next[0].collapsed).toBe(false);
  });
  it('aba solta ou grupo já aberto: devolve o mesmo array', () => {
    expect(expandGroupOfTab(tabs, collapsed, 'a')).toBe(collapsed);
    expect(expandGroupOfTab(tabs, open, 'b')).toBe(open);
    expect(expandGroupOfTab(tabs, collapsed, 'nope')).toBe(collapsed);
  });
});

describe('splitNeverSaved', () => {
  const tree = [{ id: 'saved', name: 'saved', type: 'request' } as CollectionItem];
  it('aba do "+" que não está na árvore é "nunca salva", não órfã', () => {
    const fresh = { ...tab('new'), isNew: true } as Tab;
    const gone = tab('gone');
    const r = splitNeverSaved([fresh, gone, tab('saved')], tree);
    expect(r.neverSaved.map(t => t.id)).toEqual(['new']);
    expect(r.rest.map(t => t.id)).toEqual(['gone', 'saved']);
  });
  it('aba do "+" que já foi salva segue o caminho normal', () => {
    const r = splitNeverSaved([{ ...tab('saved'), isNew: true } as Tab], tree);
    expect(r.neverSaved).toEqual([]);
  });
});

describe('tabAfterPlacing', () => {
  const item = { id: 'novo', name: 'R', type: 'request' } as CollectionItem;
  it('a aba vira a request gravada, salva e sem as marcas de aba solta', () => {
    const t = { ...tab('velho', 'g'), isNew: true, isDirty: true, tryOfExampleId: 'ex' } as Tab;
    expect(tabAfterPlacing(t, item)).toMatchObject({ id: 'novo', name: 'R', groupId: 'g', isDirty: false });
    expect(tabAfterPlacing(t, item).isNew).toBeUndefined();
    expect(tabAfterPlacing(t, item).tryOfExampleId).toBeUndefined();
  });
});

describe('placedRequestId', () => {
  it('a aba do "+" mantém o id', () => {
    expect(placedRequestId({ ...tab('a'), isNew: true } as Tab, 'novo')).toBe('a');
  });
  it('a órfã ganha id novo: o Undo da exclusão pode trazer o antigo de volta', () => {
    expect(placedRequestId(tab('a'), 'novo')).toBe('novo');
  });
});

describe('canPlaceInFolder', () => {
  it('request sim; example não (não é uma request solta)', () => {
    expect(canPlaceInFolder(tab('a'))).toBe(true);
    expect(canPlaceInFolder({ ...tab('a'), kind: 'example' } as Tab)).toBe(false);
  });
});
