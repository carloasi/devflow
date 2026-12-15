// Caminho do `claude` escolhido pelo usuário (vazio = o do PATH). Lido pelo
// painel do Claude e pelos botões de registro do MCP — uma chave só, pra os
// dois nunca usarem CLIs diferentes.
export const BINARY_PATH_KEY = 'devflow_claude_binary_path';

export function claudeBinaryPath(): string | undefined {
  try {
    return localStorage.getItem(BINARY_PATH_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
