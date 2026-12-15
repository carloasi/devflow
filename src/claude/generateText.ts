import { invoke } from '@tauri-apps/api/core';
import { claudeBinaryPath } from './binaryPath';
import { CLAUDE_API_KEY_SECRET, readClaudeAuthMode, readClaudeIsolated } from './useClaudeAuth';
import { getSecret } from '@/lib/secureStorage';

// ─────────────────────────────────────────────────────────────────────────
// Uma pergunta ao Claude Code, só o texto de volta (sem sessão, MCP nem
// ferramentas) — ver claude_generate no Rust. Usa o mesmo CLI, a mesma
// conta/chave e o mesmo perfil do painel do Claude.
// ─────────────────────────────────────────────────────────────────────────

async function apiKey(): Promise<string | undefined> {
  if (readClaudeAuthMode() !== 'apiKey') return undefined;
  try {
    return (await getSecret(CLAUDE_API_KEY_SECRET)) || undefined;
  } catch {
    return undefined;
  }
}

// Cancelados antes de a geração chegar no Rust (ler a chave da API leva um
// tempo): o Cancel/sair da aba nesse intervalo não tinha o que cancelar lá,
// e o Claude rodava até o tempo limite pra ninguém.
const cancelledEarly = new Set<string>();

export async function generateWithClaude(prompt: string, runId: string, timeoutSecs = 180): Promise<string> {
  try {
    const key = await apiKey();
    if (cancelledEarly.has(runId)) throw 'Cancelled';
    return await invoke<string>('claude_generate', {
      prompt,
      binaryPath: claudeBinaryPath(),
      apiKey: key,
      isolated: readClaudeIsolated(),
      runId,
      timeoutSecs,
    });
  } finally {
    cancelledEarly.delete(runId);
  }
}

export function cancelGeneration(runId: string) {
  cancelledEarly.add(runId);
  invoke('claude_generate_cancel', { runId }).catch(() => {});
}

/**
 * O CLI não está instalado/achável: aí vale o plano B (abrir o painel). Só o
 * erro de INICIAR o programa (claude_generate no Rust) — um "model not found"
 * ou 404 da API é outro problema, e a mensagem certa é a dele.
 */
export function isClaudeMissing(error: string): boolean {
  return /could not start the claude cli/i.test(error);
}

/**
 * Tira a cerca ```markdown … ``` quando o modelo embrulha a resposta nela —
 * também quando ele "apresenta" a resposta numa frase antes (ou comenta
 * depois). Blocos de outra linguagem (```json…) são da doc e ficam.
 */
export function unwrapMarkdown(text: string): string {
  const trimmed = text.trim();
  const whole = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)\n```$/i.exec(trimmed);
  if (whole) return whole[1].trim();
  const inner = /```(?:markdown|md)[ \t]*\n([\s\S]*)\n```[ \t]*(?=\n|$)/i.exec(trimmed);
  if (inner) {
    const before = trimmed.slice(0, inner.index).trim();
    const after = trimmed.slice(inner.index + inner[0].length).trim();
    // Só uma frase em volta (não uma doc com um exemplo de markdown dentro).
    if (before.length <= 300 && after.length <= 300 && !/\n\s*\n/.test(before)) return inner[1].trim();
  }
  return trimmed;
}
