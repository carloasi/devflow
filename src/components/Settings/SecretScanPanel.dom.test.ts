// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { SecretScanPanel } from './SecretScanPanel';

// Settings → Security: extrair credencial para o environment ativo.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAKE = 'not-a-real-secret-0000';
const collections = [
  {
    id: 'r1', name: 'R1', type: 'request', method: 'GET',
    request: { url: '', headers: [], auth: { type: 'bearer', token: FAKE } },
  },
  // Segunda, pra lista não zerar (com a lista vazia a tela não mostra o aviso).
  {
    id: 'r2', name: 'R2', type: 'request', method: 'GET',
    request: { url: '', headers: [], auth: { type: 'bearer', token: 'another-fake-value-1' } },
  },
] as unknown as CollectionItem[];

let container: HTMLDivElement;
let root: Root;
const onApply = vi.fn();

async function renderAndScan(environmentVariables: { key: string; value: string }[] | null) {
  act(() => {
    root.render(React.createElement(SecretScanPanel, { collections, onApply, environmentVariables }));
  });
  const scan = [...container.querySelectorAll('button')].find(b => b.textContent === 'Scan workspace')!;
  await act(async () => {
    scan.click();
    await new Promise(r => setTimeout(r, 0));
  });
}

const extractButton = () =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'token')

beforeEach(() => {
  onApply.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SecretScanPanel: extrair', () => {
  // Antes: sem environment ativo, a request virava {{token}} e o valor não
  // ia para lugar nenhum — a credencial sumia.
  it('sem environment ativo o botão de extrair fica desligado', async () => {
    await renderAndScan(null);
    expect(extractButton()!.disabled).toBe(true);
  });

  it('nome já usado no environment com outro valor: extrai para token2 e diz isso', async () => {
    await renderAndScan([{ key: 'token', value: 'outro-valor-999' }]);
    await act(async () => { extractButton()!.click(); });

    expect(onApply).toHaveBeenCalledTimes(1);
    const [roots, variables] = onApply.mock.calls[0];
    expect(variables).toEqual([{ key: 'token2', value: FAKE }]);
    expect(roots[0].request.auth.token).toBe('{{token2}}');
    expect(container.textContent).toContain('Moved to {{token2}}.');
  });
});
