import { invoke } from '@tauri-apps/api/core';
import { claudeBinaryPath } from '@/claude/binaryPath';
import { addArgs, removeUserArgs } from './claudeRegistration';
import type { SyncedClient } from './clientSync';

// O que regrava cada cliente (usado pelos botões e pela sincronização
// automática). O token vai direto pro Rust/CLI; nada é mostrado.

interface CliOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

export const runClaudeMcp = (args: string[], cwd?: string) =>
  invoke<CliOutput>('claude_mcp', { binaryPath: claudeBinaryPath(), args, cwd });

/** Claude Code (escopo de usuário): remove o antigo e registra o atual. */
export async function writeClaudeCode(port: number, token: string): Promise<void> {
  await runClaudeMcp(removeUserArgs).catch(() => undefined);
  const added = await runClaudeMcp(addArgs(port, token));
  if (added.code !== 0) throw new Error(added.stderr.trim() || added.stdout.trim() || `exit code ${added.code}`);
}

/** Azul EngAI: grava a entrada devflow no cadastro de MCP dele (mcp_settings.json). */
export async function writeAzulEngai(port: number, token: string): Promise<void> {
  await invoke<string>('azul_engai_connect', { port, token });
}

export async function removeAzulEngai(): Promise<void> {
  await invoke<void>('azul_engai_disconnect');
}

export const CLIENT_WRITERS: Record<SyncedClient, (port: number, token: string) => Promise<void>> = {
  claude: writeClaudeCode,
  azul: writeAzulEngai,
};

export interface AzulEngaiStatus {
  installed: boolean;
  folder: string | null;
  mcpUrl: string | null;
  /** Entradas do cadastro que não são servidor (ex. "URL", "Header") e o invalidam inteiro. */
  invalidEntries: string[];
}

export const azulEngaiStatus = () => invoke<AzulEngaiStatus>('azul_engai_status');
