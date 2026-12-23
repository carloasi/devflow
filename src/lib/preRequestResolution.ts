// ─────────────────────────────────────────────────────────────────────────
// Variáveis criadas/alteradas no pre-request valem na PRÓPRIA request.
//
// O envio resolvia os {{...}} de URL, headers e body ANTES do pre-request e
// não resolvia de novo depois. Resultado: um pm.environment.set("data", ...)
// no pre-request só chegava à request SEGUINTE — diferente do Postman, e o
// motivo de scripts precisarem reescrever pm.request.body na mão.
//
// Agora, depois do pre-request, cada parte da request é decidida assim:
//   • o script NÃO mexeu na parte  → recalculada dos templates com o env
//     novo (pega variáveis novas e valores alterados);
//   • o script mexeu               → fica a versão do script, só com os
//     {{...}} que sobraram resolvidos (respeita o que ele escreveu).
//
// Nos headers a decisão é por HEADER: adicionar um X-Sign não pode congelar o
// Authorization com o token que o mesmo script acabou de renovar.
//
// Variáveis dinâmicas ({{$guid}}, {{$timestamp}}…) geram outro valor a cada
// montagem. A parte que não depende de nenhuma variável alterada fica a que o
// script VIU: um script que assina o body assinava um $guid e ia outro.
//
// O Load Test (load_test.rs) e o HTML do flow (flow-runner.js) repetem estas
// regras.
// ─────────────────────────────────────────────────────────────────────────

import { DYNAMIC_VARIABLES } from './resolveVariables';

export interface RequestParts {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Partes remontadas. Body undefined: não deu pra montar com aquele env (GraphQL com variables inválido). */
export type RebuiltParts = Omit<RequestParts, 'body'> & { body: string | undefined };

function mergeHeaders(
  before: Record<string, string>,
  after: Record<string, string>,
  fresh: Record<string, string>,
  resolveText: (text: string) => string
): Record<string, string> {
  const result: Record<string, string> = {};
  // O que o script escreveu (novo ou com outro valor).
  const written = Object.entries(after).filter(([key, value]) => before[key] !== value);
  const writtenNames = new Set(written.map(([key]) => key.toLowerCase()));
  // O que ele apagou não volta.
  const removed = (key: string) => key in before && !(key in after);

  for (const [key, value] of Object.entries(fresh)) {
    if (!removed(key) && !writtenNames.has(key.toLowerCase())) result[key] = value;
  }
  for (const [key, value] of written) result[resolveText(key)] = resolveText(String(value ?? ''));
  return result;
}

/** O env com as dinâmicas paradas: duas montagens só diferem pelas variáveis. */
function withFixedDynamics(env: Record<string, string>): Record<string, string> {
  // "0" também serve onde o JSON espera um número.
  return { ...Object.fromEntries([...DYNAMIC_VARIABLES].map(name => [name, '0'])), ...env };
}

/** As partes com o env novo; o que nenhuma variável alterada tocou fica igual a `before`. */
function rebuildKeepingSeen(
  before: RequestParts,
  rebuild: (env: Record<string, string>) => RebuiltParts,
  envBefore: Record<string, string>,
  env: Record<string, string>
): RequestParts {
  const rebuilt = rebuild(env);
  const old = rebuild(withFixedDynamics(envBefore));
  const now = rebuild(withFixedDynamics(env));
  return {
    url: old.url === now.url ? before.url : rebuilt.url,
    headers: Object.fromEntries(
      Object.entries(rebuilt.headers).map(([key, value]) => [
        key,
        key in before.headers && old.headers[key] === now.headers[key] ? before.headers[key] : value,
      ])
    ),
    // Sem como montar, fica o de antes do script; url e headers seguem com o env novo.
    body: rebuilt.body === undefined || old.body === now.body ? before.body : rebuilt.body,
  };
}

export function resolveAfterPreRequest(options: {
  // O que foi entregue ao script (resolvido com o env de antes).
  before: RequestParts;
  // O que o script devolveu em pm.request (pode faltar).
  after: Partial<RequestParts> | undefined;
  // Recalcula as partes a partir dos templates da request com um env.
  rebuild: (env: Record<string, string>) => RebuiltParts;
  env: Record<string, string>;
  // O env com que `before` foi montado.
  envBefore: Record<string, string>;
  resolve: (text: string, env: Record<string, string>) => string;
}): RequestParts {
  const { before, after, env, resolve } = options;

  let rebuilt: RequestParts | null = null;
  const fresh = () => (rebuilt ??= rebuildKeepingSeen(before, options.rebuild, options.envBefore, env));

  const url = after?.url && after.url !== before.url ? resolve(after.url, env) : fresh().url;

  const headers = after?.headers
    ? mergeHeaders(before.headers, after.headers, fresh().headers, text => resolve(text, env))
    : fresh().headers;

  const body = after?.body !== undefined && after.body !== before.body ? resolve(after.body, env) : fresh().body;

  return { url, headers, body };
}
