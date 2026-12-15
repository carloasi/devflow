import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { createSecretRedactor, isHiddenVariable } from '@/mcp/redactSecrets';
import { scrubText } from '@/mcp/mcpCallLog';

// ─────────────────────────────────────────────────────────────────────────
// Tirar segredo de tudo que sai do Runner pra fora do app: o relatório HTML,
// o Export JSON e o "Copy failure". São textos feitos pra anexar num card,
// mandar pra outra equipe ou colar num chat — e carregavam o token e a chave
// de assinatura de verdade (headers resolvidos, variáveis gravadas, a
// resposta do passo de token).
//
// Três camadas: o valor de toda variável secreta do run vira {{nome}}; header
// com nome de credencial vira •••; e o texto passa pela limpeza de padrões
// (Bearer, JWT, ?api_key=…).
// ─────────────────────────────────────────────────────────────────────────

const SECRET_HEADER = /auth|token|key|secret|password|senha|cookie|session|signature/i;
const MASK = '•••';

export interface RunRedactor {
  text: (value: string | undefined | null) => string;
  headers: (headers: Record<string, string> | undefined) => Record<string, string>;
  /** Valor de variável gravada: segredo vira •••, o resto passa pela limpeza. */
  variable: (key: string, value: string) => string;
}

export function makeRunRedactor(entries: RunEntry[]): RunRedactor {
  const ran = entries.filter(e => e.outcome);
  const secrets = createSecretRedactor(
    ran.map(e => e.outcome!.envAfter),
    ran.flatMap(e => e.outcome!.variablesSet ?? [])
  );
  const text = (value: string | undefined | null) => scrubText(secrets(value ?? ''));
  return {
    text,
    headers: headers =>
      Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k, SECRET_HEADER.test(k) ? MASK : text(v)])),
    // isHiddenVariable: também os curtos (cvv, pin), que no texto livre não dá
    // pra trocar, mas aqui estão sozinhos com o nome do lado.
    variable: (key, value) => (isHiddenVariable(key, value) ? MASK : text(value)),
  };
}
