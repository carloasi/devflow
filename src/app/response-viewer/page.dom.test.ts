// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const params = vi.hoisted(() => new URLSearchParams('key=response-viewer:1'));
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
// Editor usa `value`; DiffEditor usa `original`/`modified` — o mesmo mock
// cobre os dois (dynamic() é chamado uma vez pra cada, mas aqui devolve
// sempre o mesmo componente).
vi.mock('next/dynamic', () => ({
  default: () => (props: { value?: string; original?: string; modified?: string }) =>
    createElement('pre', null, props.value ?? `${props.original}\n---\n${props.modified}`),
}));
vi.mock('@/lib/monacoLoader', () => ({}));
vi.mock('@/components/TitleBar', () => ({
  TitleBar: ({ leftContent, rightContent }: { leftContent?: unknown; rightContent?: unknown }) =>
    createElement('div', null, leftContent as any, rightContent as any),
}));
vi.mock('@/lib/useAppZoom', () => ({ useAppZoom() {} }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
import ResponseViewerPage from './page';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Em desenvolvimento o StrictMode roda o efeito duas vezes: a primeira apagava
// o conteúdo e a segunda deixava a janela vazia.
it('mostra o conteúdo também no StrictMode, e depois apaga do storage', async () => {
  localStorage.setItem('response-viewer:1', '{"ok":1}');
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(StrictMode, null, createElement(ResponseViewerPage))));
  expect(host.querySelector('pre')?.textContent).toBe('{"ok":1}');
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(localStorage.getItem('response-viewer:1')).toBeNull();
  await act(async () => root.unmount());
});

// O original chegava cru (ex. o botão "raw" do Collection Runner) e só o
// colado era reindentado — o diff acusava o documento inteiro como diferente
// só pela formatação, mesmo com o mesmo conteúdo.
it('Compare reindenta os dois lados, não só o colado', async () => {
  localStorage.setItem('response-viewer:2', '{"ok":1,"n":2}');
  params.set('key', 'response-viewer:2');
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(ResponseViewerPage)));

  const byText = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;

  await act(async () => byText('Compare').click());
  const textarea = host.querySelector('textarea')!;
  const nativeValueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    nativeValueSetter.call(textarea, '{ "ok": 1, "n": 2 }');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // O botão "Compare" de dentro do painel (aplica), não o da barra (abre) —
  // os dois têm o mesmo texto enquanto o painel está aberto.
  await act(async () => host.querySelector<HTMLButtonElement>('.fixed button.bg-pm-accent')!.click());

  const [original, modified] = host.querySelector('pre')!.textContent!.split('\n---\n');
  expect(original).toBe(modified);

  // Fechar a comparação devolve o texto ORIGINAL, cru — reindentar pro diff
  // não pode ter sobrescrito o conteúdo de verdade da janela (Copy, o
  // contador de linhas/bytes e o editor normal dependem dele).
  await act(async () => byText('Close comparison').click());
  expect(host.querySelector('pre')!.textContent).toBe('{"ok":1,"n":2}');

  await act(async () => root.unmount());
});
