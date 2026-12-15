import { DYNAMIC_VARIABLES } from './resolveVariables';

/**
 * A URL final pode ser enviada? Devolve a mensagem de erro, ou null.
 *
 * Um host sem ponto é válido: intranet, container do Docker (http://api:8080),
 * IPv6. Só "http:///api/x" (a {{variável}} do host resolveu vazia) é recusado
 * à parte, porque o new URL promove "api" a host e a request iria pro lugar
 * errado.
 */
export function validateResolvedUrl(resolvedUrl: string): string | null {
  const error = `Invalid URI "${resolvedUrl}"`;
  if (!resolvedUrl.trim() || /\{\{[^}]+\}\}/.test(resolvedUrl) || /^\s*https?:\/{3,}/i.test(resolvedUrl)) return error;
  try {
    const { protocol } = new URL(resolvedUrl);
    return protocol === 'http:' || protocol === 'https:' ? null : error;
  } catch {
    return error;
  }
}

/** Explicação do "Debug with AI" para um envio que falhou. */
export function diagnoseError(rawUrl: string, errorMsg: string, envMap: Record<string, string>): string {
  const names = new Set([...rawUrl.matchAll(/\{\{(.*?)\}\}/g)].map(m => m[1].trim()));
  const missing = [...names].filter(name => !envMap[name]?.trim() && !DYNAMIC_VARIABLES.has(name)).map(name => `"{{${name}}}"`);
  if (missing.length === 1) {
    return `Variable ${missing[0]} doesn't exist or is empty in the active environment. Check that you selected the right environment and that the variable is filled in.`;
  }
  if (missing.length > 1) {
    return `Variables ${missing.join(', ')} don't exist or are empty in the active environment. Check that you selected the right environment and that the variables are filled in.`;
  }
  if (errorMsg.includes('Invalid URI')) {
    return 'The final URL ended up incomplete or malformed — likely a variable wasn\'t resolved correctly before sending.';
  }
  return 'Could not identify the exact cause. Check the URL, the active environment, and your network connectivity.';
}
