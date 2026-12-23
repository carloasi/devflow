import { resolveVariables } from './resolveVariables';
import { sanitizeJsonBodyForSend } from './sanitizeJsonBody';

// ─────────────────────────────────────────────────────────────────────────
// Body de uma request GraphQL: do formato em que o editor guarda pro que vai
// na rede. Um lugar só pro Send e pro Collection Runner — antes só o Send
// fazia a conversão, e o Runner (e o run_request/run_collection do MCP, que
// usam o mesmo caminho) mandava o texto guardado como estava, com
// `variables` em STRING; servidores GraphQL recusam isso.
// ─────────────────────────────────────────────────────────────────────────

// O RequestBodySelector guarda o body de uma aba GraphQL como um único JSON
// serializado ({ query, variables }), com `variables` em formato de STRING
// bruta (pra preservar o que o usuário digitou). Aqui a gente extrai essas
// duas partes de volta a partir desse texto interno.
export function extractGraphQLParts(raw: string): { query: string; variables: string } {
  if (!raw || !raw.trim()) return { query: '', variables: '{}' };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.query === 'string') {
      const variables =
        typeof parsed.variables === 'string'
          ? parsed.variables
          : parsed.variables !== undefined
          ? JSON.stringify(parsed.variables)
          : '{}';
      return { query: parsed.query, variables };
    }
  } catch {
    // não era JSON - cai no fallback abaixo
  }
  return { query: raw, variables: '{}' };
}

// Monta o payload real que vai na rede: resolve variáveis de ambiente na query
// e nas variables, parseia as variables pra um objeto JSON de verdade (o
// protocolo GraphQL-over-HTTP exige `variables` como objeto, não string) e
// serializa tudo em `{ query, variables }`. Lança erro se o JSON de variables
// for inválido, pra quem chama decidir como avisar o usuário.
export function buildGraphQLRequestBody(raw: string, envMap: Record<string, string>): string {
  const { query, variables } = extractGraphQLParts(raw);
  const resolvedQuery = resolveVariables(query, envMap);
  const resolvedVariablesRaw = resolveVariables(variables, envMap).trim();

  let variablesObj: unknown = {};
  if (resolvedVariablesRaw) {
    try {
      variablesObj = JSON.parse(sanitizeJsonBodyForSend(resolvedVariablesRaw));
    } catch {
      throw new Error('GraphQL Variables contains invalid JSON.');
    }
  }

  return JSON.stringify({ query: resolvedQuery, variables: variablesObj });
}

/** O mesmo, com undefined no lugar do erro (ver RebuiltParts em preRequestResolution). */
export function tryBuildGraphQLRequestBody(raw: string, envMap: Record<string, string>): string | undefined {
  try {
    return buildGraphQLRequestBody(raw, envMap);
  } catch {
    return undefined;
  }
}
