// @vitest-environment happy-dom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const params = vi.hoisted(() => new URLSearchParams('key=response-viewer:1'));
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('next/dynamic', () => ({ default: () => ({ value }: { value?: string }) => createElement('pre', null, value) }));
vi.mock('@/lib/monacoLoader', () => ({}));
vi.mock('@/components/TitleBar', () => ({ TitleBar: () => null }));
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
