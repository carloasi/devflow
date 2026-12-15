import { describe, expect, it } from 'vitest';
import type { Tab } from '@/app/types/Tab';
import { extractSnapshot, forgetHistory, stepHistory, type TabSnapshot } from './tabUndo';
import { changesBody } from './tabHistoryKeys';

const tab = (patch: Partial<Tab> = {}): Tab => ({
  id: 't', name: 'R', method: 'GET', urlInput: 'http://a', params: [], queryParams: [], requestHeadersValue: [],
  requestBodyValue: 'meu body', bodyType: 'raw', auth: { type: 'none' }, scripts: { preRequest: '', postResponse: '' },
  response: null, responseTime: 0, ...patch,
});

describe('undo das abas', () => {
  it('abrir uma resposta do histórico: o undo devolve o body, e o redo o refaz', () => {
    const before = tab();
    const update = { urlInput: 'http://antiga', requestBodyValue: 'body antigo' };
    expect(changesBody(update)).toBe(true);
    const undo = new Map<string, TabSnapshot[]>([['t', [extractSnapshot(before, changesBody(update))]]]);
    const redo = new Map<string, TabSnapshot[]>();

    const loaded = { ...before, ...update };
    const undone = { ...loaded, ...stepHistory(undo, redo, loaded) };
    expect(undone).toMatchObject({ urlInput: 'http://a', requestBodyValue: 'meu body' });
    expect({ ...undone, ...stepHistory(redo, undo, undone) }).toMatchObject(update);
  });

  it('edição comum não leva o body: ele tem o undo do próprio editor', () => {
    expect(changesBody({ requestBodyValue: 'x' })).toBe(false);
    expect(changesBody({ urlInput: 'x' })).toBe(false);
    expect(extractSnapshot(tab())).not.toHaveProperty('requestBodyValue');
    const undo = new Map([['t', [extractSnapshot(tab())]]]);
    const redo = new Map<string, TabSnapshot[]>();
    expect(stepHistory(undo, redo, tab({ requestBodyValue: 'novo' }))).not.toHaveProperty('requestBodyValue');
    expect(redo.get('t')![0]).not.toHaveProperty('requestBodyValue');
    expect(stepHistory(undo, redo, tab())).toBeNull();
  });

  it('aba recarregada pelo sync: não há mais passo que traga a versão antiga', () => {
    const undo = new Map([['t', [extractSnapshot(tab())]], ['outra', [extractSnapshot(tab())]]]);
    const redo = new Map([['t', [extractSnapshot(tab())]]]);
    forgetHistory([undo, redo], ['t']);
    expect([...undo.keys()]).toEqual(['outra']);
    expect(redo.size).toBe(0);
  });
});
