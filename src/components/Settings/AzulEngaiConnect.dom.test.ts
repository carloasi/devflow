// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// O cadastro de MCP do Azul EngAI como o Rust o descreve (sem token nenhum).
let status: any = null;
const writeAzulEngai = vi.fn(async () => {});
const removeAzulEngai = vi.hoisted(() => vi.fn(async () => {}));
const forgetSynced = vi.hoisted(() => vi.fn());
vi.mock('@/mcp/clientWriters', () => ({
  azulEngaiStatus: vi.fn(async () => status),
  removeAzulEngai,
  writeAzulEngai: (...args: unknown[]) => writeAzulEngai(...(args as [])),
}));
vi.mock('@/mcp/clientSync', () => ({ rememberSynced: vi.fn(async () => {}), forgetSynced }));

import { AzulEngaiConnect } from './AzulEngaiConnect';

let root: Root;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function show() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(React.createElement(AzulEngaiConnect, { port: 37650, token: 'abc' })));
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
}

describe('Conectar ao Azul EngAI', () => {
  it('avisa quando o cadastro tem entradas que não são servidor (um cadastro pela metade)', async () => {
    status = { installed: true, folder: 'C:\\x', mcpUrl: null, invalidEntries: ['Header', 'URL'] };
    await show();
    expect(container.textContent).toContain('Header, URL');
  });

  it('desconectar: só aparece conectado; tira o registro e deixa de mantê-lo em dia', async () => {
    const button = () => [...container.querySelectorAll('button')].find(b => /^(Disconnect|Desconectar)/.test(b.textContent ?? ''));
    status = { installed: true, folder: 'C:/x', mcpUrl: 'http://127.0.0.1:37650/mcp', invalidEntries: [] };
    await show();
    removeAzulEngai.mockImplementation(async () => { status = { ...status, mcpUrl: null }; });
    await act(async () => button()!.click());
    expect(removeAzulEngai).toHaveBeenCalledTimes(1);
    expect(forgetSynced).toHaveBeenCalledWith('azul');
    expect(button()).toBeUndefined();
  });

  it('conectado na porta atual: sem aviso', async () => {
    status = { installed: true, folder: 'C:\\x', mcpUrl: 'http://127.0.0.1:37650/mcp', invalidEntries: [] };
    await show();
    expect(container.textContent).toContain('37650');
    expect(container.textContent).not.toMatch(/Header|URL\)/);
  });
});
