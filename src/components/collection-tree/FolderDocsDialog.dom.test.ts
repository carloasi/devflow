// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/dynamic', () => ({
  default: () => (props: { value: string; onChange: (v: string) => void }) =>
    React.createElement('textarea', { 'data-testid': 'md-editor', value: props.value, onChange: (e: any) => props.onChange(e.target.value) }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { FolderDocsDialog } from './FolderDocsDialog';
import type { CollectionItem } from '@/app/types/CollectionItem';

const folder = {
  id: 'f', name: 'Flow 05 - Cenário 04', type: 'folder', description: '',
  item: [
    { id: 'a', name: '01 - Token v1', type: 'request', method: 'POST', description: '## Gera o token\nusa MSAL', request: { url: '{{u}}/token' } },
    { id: 'b', name: '02 - Order', type: 'request', method: 'POST', request: { url: '{{u}}/order' } },
  ],
} as unknown as CollectionItem;

let container: HTMLDivElement;
let root: Root;
const onSave = vi.fn();
const onOpenRequestDocs = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  onSave.mockClear();
  onOpenRequestDocs.mockClear();
  onClose.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(FolderDocsDialog, { folder, onSave, onOpenRequestDocs, onClose })));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;

describe('Docs da pasta', () => {
  it('lista os passos com a primeira frase da documentação de cada um', () => {
    const text = document.body.textContent ?? '';
    expect(text).toContain('Steps · 2');
    expect(text).toContain('usa MSAL'); // a frase de texto, não o título "Gera o token"
    expect(text).toContain('no docs yet');
  });

  it('editar e Save grava na pasta; Save desligado sem mudança', () => {
    expect(button('Save').disabled).toBe(true);
    act(() => button('Document this flow…').click());
    const editor = document.querySelector<HTMLTextAreaElement>('[data-testid="md-editor"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(editor, 'Objetivo do flow');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => button('Save').click());
    expect(onSave).toHaveBeenCalledWith('f', 'Objetivo do flow');
  });

  it('Ctrl+S no diálogo salva a doc da pasta — e não chega no Ctrl+S do app (que salvaria a aba ativa)', () => {
    const appSave = vi.fn();
    const onWindowKey = (e: KeyboardEvent) => { if (e.ctrlKey && e.key === 's') appSave(); };
    window.addEventListener('keydown', onWindowKey);
    try {
      act(() => button('Document this flow…').click());
      const editor = document.querySelector<HTMLTextAreaElement>('[data-testid="md-editor"]')!;
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        setter.call(editor, 'Objetivo');
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(document.body.textContent).toContain('Ctrl+S saves the folder docs');
      act(() => {
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      });
      expect(onSave).toHaveBeenCalledWith('f', 'Objetivo');
      expect(appSave).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKey);
    }
  });

  const typeDraft = (text: string) => {
    act(() => button('Document this flow…').click());
    const editor = document.querySelector<HTMLTextAreaElement>('[data-testid="md-editor"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(editor, text);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const esc = () => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

  it('sair com alteração pede confirmação; "Keep editing" mantém o texto, "Discard" fecha', () => {
    typeDraft('Objetivo');
    act(() => button('Cancel').click());
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Discard the changes to these docs?');
    act(() => button('Keep editing').click());
    expect(document.body.textContent).not.toContain('Discard the changes');
    act(() => button('Cancel').click());
    act(() => button('Discard').click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('sem alteração, Cancel fecha direto', () => {
    act(() => button('Cancel').click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Esc com o editor do diálogo aberto fecha só o editor; uma aba Docs em edição FORA do diálogo não trava o Esc', () => {
    // Editor de Docs de uma request, aberto atrás do diálogo:
    const behind = document.createElement('div');
    behind.setAttribute('data-docs-editing', '');
    document.body.appendChild(behind);
    try {
      esc();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      behind.remove();
    }
  });

  it('Esc com o editor DO diálogo aberto fecha só o editor; com alteração, o próximo Esc pede confirmação', () => {
    typeDraft('Objetivo');
    act(() => {
      document.querySelector('[data-testid="md-editor"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-testid="md-editor"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    esc();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Discard the changes to these docs?');
    esc();
    expect(document.body.textContent).not.toContain('Discard the changes');
  });

  it('"Open in the Claude panel" fecha o diálogo (modal) antes de abrir o painel', async () => {
    const onOpenAiPanel = vi.fn();
    act(() => root.render(React.createElement(FolderDocsDialog, { folder, onSave, onOpenRequestDocs, onOpenAiPanel, onClose })));
    const { invoke } = await import('@tauri-apps/api/core');
    (invoke as any).mockImplementation(async (cmd: string) => {
      if (cmd === 'claude_generate') throw 'Could not start the claude CLI: program not found';
    });
    await act(async () => button('Write with AI').click());
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    act(() => button('Open in the Claude panel').click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenAiPanel).toHaveBeenCalledWith(expect.stringContaining('Flow 05'));
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onOpenAiPanel.mock.invocationCallOrder[0]);
  });

  const rerenderWith = (description: string) =>
    act(() => root.render(React.createElement(FolderDocsDialog, { folder: { ...folder, description } as CollectionItem, onSave, onOpenRequestDocs, onClose })));

  it('doc mudou fora do diálogo SEM edição sua: passa a mostrar a nova', () => {
    rerenderWith('Doc do colega');
    expect(document.body.textContent).toContain('Doc do colega');
    expect(document.body.textContent).not.toContain('changed outside this dialog');
    expect(button('Save').disabled).toBe(true);
  });

  it('doc mudou fora COM edição sua: avisa, Save desligado até escolher; "Keep mine" grava a sua', () => {
    typeDraft('Minha doc');
    rerenderWith('Doc do colega');
    expect(document.body.textContent).toContain('changed outside this dialog');
    expect(button('Save').disabled).toBe(true);
    act(() => button('Keep mine').click());
    expect(button('Save').disabled).toBe(false);
    act(() => button('Save').click());
    expect(onSave).toHaveBeenCalledWith('f', 'Minha doc');
  });

  it('"Load the new version" troca o rascunho pela doc nova', () => {
    typeDraft('Minha doc');
    rerenderWith('Doc do colega');
    act(() => button('Load the new version').click());
    expect(document.body.textContent).not.toContain('changed outside this dialog');
    expect(button('Save').disabled).toBe(true);
  });

  it('passo gRPC aparece como gRPC (não "GET") e vai pra IA com host e serviço/método', async () => {
    const withGrpc = {
      ...folder,
      item: [{ id: 'g', name: '03 - GetFlight', type: 'request', protocol: 'grpc', grpc: { target: 'flights:50051', method: 'air.Flights/Get', message: '{}', metadata: [] } }],
    } as unknown as CollectionItem;
    const { invoke } = await import('@tauri-apps/api/core');
    let prompt = '';
    (invoke as any).mockImplementation(async (cmd: string, args: any) => {
      if (cmd === 'claude_generate') { prompt = args.prompt; return '## Doc'; }
    });
    act(() => root.render(React.createElement(FolderDocsDialog, { folder: withGrpc, onSave, onOpenRequestDocs, onClose })));
    const row = [...document.querySelectorAll('li')].find(li => li.textContent?.includes('03 - GetFlight'))!;
    expect(row.textContent).toContain('gRPC');
    expect(row.textContent).not.toContain('GET');
    await act(async () => button('Write with AI').click());
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(prompt).toContain('1. gRPC 03 - GetFlight — flights:50051/air.Flights/Get');
  });

  it('"Docs" de um passo abre a aba Docs da request', () => {
    const docsButtons = [...document.querySelectorAll('button')].filter(b => b.textContent?.trim() === 'Docs');
    act(() => docsButtons[1].click());
    expect(onOpenRequestDocs).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
    expect(onClose).toHaveBeenCalled();
  });
});
