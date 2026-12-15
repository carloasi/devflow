// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TabMergeNotice } from './TabMergeNotice';
import { syncDiffStrings } from '@/lib/i18n/syncDiffStrings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('aviso de aba com edição não salva que mudou no merge', () => {
  it('diz o quê, por quê e o que vem depois; os botões mantêm ou recarregam', () => {
    const t = syncDiffStrings('pt-BR');
    const onKeep = vi.fn();
    const onReload = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(React.createElement(TabMergeNotice, { text: t.tabsDirty(1, 'Reaccommodation Report'), onKeep, onReload })));
    const text = container.textContent ?? '';
    expect(text).toContain('Chegou uma versão nova de “Reaccommodation Report”');
    expect(text).toContain('a aba continua mostrando a sua versão');
    expect(text).toContain('o app pergunta qual fica');
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label)!;
    act(() => button('Manter minhas edições').click());
    expect(onKeep).toHaveBeenCalled();
    act(() => button('Descartar e usar a nova').click());
    expect(onReload).toHaveBeenCalled();
    expect(t.tabsDirty(3, 'x').title).toBe('Chegaram versões novas de 3 abas abertas');
  });
});
