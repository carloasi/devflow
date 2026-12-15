// ─────────────────────────────────────────────────────────────────────────
// Registrar o servidor MCP do DevFlow no Claude Code — pelo próprio app.
//
// Antes o usuário copiava um `claude mcp add …` com o token, lembrava do
// `remove` antes (senão "already exists") e do `-s user` (senão valia só pra
// pasta onde rodou). O token acabava colado no chat, e registros antigos em
// escopo local, em outras pastas, ganhavam do de usuário sem ninguém ver.
// Aqui o app roda o CLI do usuário (comando `claude_mcp` no Rust) e lê só as
// URLs registradas (`claude_mcp_entries`), nunca os headers.
//
// As funções puras (argumentos, leitura do `claude mcp list`, diagnóstico)
// ficam separadas do invoke pra dar pra testar.
// ─────────────────────────────────────────────────────────────────────────

import { mcpStrings, type DiagnoseStrings } from '@/lib/i18n/mcpStrings';

export const SERVER_NAME = 'devflow';

export function serverUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`;
}

export function addArgs(port: number, token: string): string[] {
  return ['mcp', 'add', '-s', 'user', '--transport', 'http', SERVER_NAME, serverUrl(port), '--header', `Authorization: Bearer ${token}`];
}

export const removeUserArgs = ['mcp', 'remove', SERVER_NAME, '-s', 'user'];
export const removeLocalArgs = ['mcp', 'remove', SERVER_NAME, '-s', 'local'];
export const listArgs = ['mcp', 'list'];

export type ListStatus = 'connected' | 'needs-auth' | 'failed' | 'missing' | 'unknown';

/** A linha do devflow no `claude mcp list`: "devflow: http://… (HTTP) - ✔ Connected". */
export function parseMcpList(stdout: string, name = SERVER_NAME): { status: ListStatus; url?: string; detail?: string } {
  const line = stdout.split(/\r?\n/).find(l => l.trim().toLowerCase().startsWith(`${name.toLowerCase()}:`));
  if (!line) return { status: 'missing' };
  const url = line.match(/https?:\/\/\S+/)?.[0];
  const detail = line.split(/\s-\s/).slice(1).join(' - ').trim() || undefined;
  if (/needs auth|authentication/i.test(line)) return { status: 'needs-auth', url, detail };
  if (/failed|error|✘|✗/i.test(line)) return { status: 'failed', url, detail };
  if (/connected|✔|✓/i.test(line)) return { status: 'connected', url, detail };
  return { status: 'unknown', url, detail };
}

export function portOf(url: string | undefined | null): number | null {
  const match = url?.match(/:(\d+)(?:\/|$)/);
  return match ? Number(match[1]) : null;
}

export interface LocalEntry {
  folder: string;
  url: string;
}

/**
 * Entradas locais (por pasta) a remover: TODAS. Elas ganham da de usuário
 * naquela pasta, e a de usuário já vale em todas — uma local na porta certa
 * mas com token antigo dava 401 ali com o teste dizendo Connected.
 */
export function localEntriesToRemove(entries: LocalEntry[]): LocalEntry[] {
  return entries;
}

export type Diagnosis = { level: 'ok' | 'warn' | 'error'; message: string };

/**
 * O que dizer ao usuário depois do teste. `rejectedDuringTest` = o servidor
 * recusou o token enquanto o CLI testava (sinal mais confiável de token velho
 * que o texto do `claude mcp list`). Os textos vêm do idioma da interface
 * (mcpStrings); sem eles, inglês.
 */
export function diagnose(
  input: {
    appPort: number;
    list: { status: ListStatus; url?: string; detail?: string };
    userUrl: string | null;
    local: LocalEntry[];
    project?: LocalEntry[];
    rejectedDuringTest: boolean;
    /** Outro DevFlow serve o MCP na porta estável (este ficou numa reserva). */
    otherInstancePort?: number | null;
  },
  t: DiagnoseStrings = mcpStrings('en').diag
): Diagnosis[] {
  const out: Diagnosis[] = [];
  if (input.otherInstancePort) out.push({ level: 'error', message: t.otherInstance(input.otherInstancePort) });
  const registeredPort = portOf(input.list.url ?? input.userUrl);
  if (input.list.status === 'missing' && !input.userUrl) {
    out.push({ level: 'error', message: t.notRegistered });
  } else if (registeredPort !== null && registeredPort !== input.appPort) {
    out.push({ level: 'error', message: t.wrongPort(registeredPort, input.appPort) });
  } else if (input.rejectedDuringTest || input.list.status === 'needs-auth') {
    out.push({ level: 'error', message: t.staleToken });
  } else if (input.list.status === 'connected') {
    out.push({ level: 'ok', message: t.connected });
  } else if (input.list.status === 'failed') {
    out.push({ level: 'error', message: t.unreachable(input.list.detail) });
  } else {
    out.push({ level: 'warn', message: t.unknownStatus });
  }
  if (input.local.length) {
    out.push({
      level: 'warn',
      message: t.localEntries(
        input.local.length,
        input.local.map(e => `${e.folder} (${t.portLabel(portOf(e.url) ?? '?')})`).join(', ')
      ),
    });
  }
  for (const entry of input.project ?? []) {
    out.push({ level: 'warn', message: t.projectEntry(entry.folder, portOf(entry.url) ?? '?') });
  }
  return out;
}
