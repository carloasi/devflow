// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import { syncedClients, rememberSynced } from '@/mcp/clientSync';
import { EMPTY_CONNECTIONS } from '@/mcp/mcpConnections';
import { ClaudeCodeConnect } from './ClaudeCodeConnect';

// "Desconectar do Claude Code": tira o registro de usuário e os locais, e o
// app para de registrar de novo sozinho.

let root: Root;
let container: HTMLDivElement;
let registered: { userUrl: string | null; local: { folder: string; url: string }[] };
let removeWorks: boolean;
const url = 'http://127.0.0.1:37650/mcp';
const onDisconnected = vi.fn();

beforeEach(async () => {
  localStorage.clear();
  onDisconnected.mockClear();
  removeWorks = true;
  registered = { userUrl: url, local: [{ folder: 'C:/proj', url }] };
  invoke.mockReset().mockImplementation(async (command: string, input: { args?: string[]; cwd?: string }) => {
    if (command === 'claude_mcp_entries') return { ...registered, project: [] };
    if (!removeWorks) return { code: 1, stdout: '', stderr: 'locked' };
    if (input.args?.at(-1) === 'local') registered = { ...registered, local: registered.local.filter(e => e.folder !== input.cwd) };
    else registered = { ...registered, userUrl: null };
    return { code: 0, stdout: '', stderr: '' };
  });
  await rememberSynced('claude', 37650, 'abc');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(React.createElement(ClaudeCodeConnect, { port: 37650, token: 'abc', connections: EMPTY_CONNECTIONS, onDisconnected }))
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const disconnect = async () => {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === 'Disconnect Claude Code')!;
  await act(async () => button.click());
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
};

describe('Desconectar do Claude Code', () => {
  it('tira todos os registros, encerra as sessões e não registra de novo', async () => {
    await disconnect();
    expect(registered).toEqual({ userUrl: null, local: [] });
    expect(syncedClients()).toEqual([]);
    expect(onDisconnected).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Disconnected:');
  });

  it('o CLI falhou e o registro continua: diz o erro, sem fingir que desconectou', async () => {
    removeWorks = false;
    await disconnect();
    expect(container.textContent).toContain('Could not disconnect Claude Code: locked');
    expect(syncedClients()).toEqual(['claude']);
    expect(onDisconnected).not.toHaveBeenCalled();
  });
});
