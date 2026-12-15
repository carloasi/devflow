import { CollectionItem } from '@/app/types/CollectionItem';
import { LoadTestFlowStep } from './types';
import { oauth2AccessToken, requestHasBody } from '@/lib/defaultHeaders';
import { sanitizeJsonBodyForSend } from '@/lib/sanitizeJsonBody';
import { extractGraphQLParts } from '@/lib/graphqlBody';
import { replacePathParams } from '@/lib/pathParams';
import { encodePathValue, encodeQueryString } from '@/components/helper/buildFinalUrl';

// ─────────────────────────────────────────────────────────────────────────
// A request vai pro motor de carga como o Runner a manda (runCollectionRequest):
// antes ia o texto do editor, e o que passava no Runner falhava sob carga —
//  - GraphQL ia com `variables` em STRING (servidores GraphQL recusam);
//  - JSON com "// comentário" ou vírgula sobrando ia cru (400 no servidor);
//  - a query ia sem codificar: "+03:00" e "a+b@x.com" chegavam com espaço.
// Tudo isso preservando os {{…}}, que o motor resolve a cada request.
// ─────────────────────────────────────────────────────────────────────────

/** :param do caminho trocado pelo valor (mesma regra do Runner, replaceUrlParams). */
function withPathValues(url: string, params: { key: string; value?: string; enabled?: boolean }[]): string {
  return replacePathParams(url, name => {
    const found = params.find(p => p.key === name && p.enabled !== false);
    return found && encodePathValue(found.value || '');
  });
}

/**
 * Body GraphQL como vai na rede: { query, variables } com variables como OBJETO.
 * O texto das variables entra como JSON (não como string): depois que o motor
 * resolve os {{…}} dele, é o objeto que o Runner mandaria.
 */
export function graphqlBodyForLoad(raw: string): string {
  const { query, variables } = extractGraphQLParts(raw);
  const vars = sanitizeJsonBodyForSend(variables).trim() || '{}';
  return `{"query":${JSON.stringify(query)},"variables":${vars}}`;
}

// CollectionItem[] -> LoadTestFlowStep[] — SEM resolver {{variáveis}} aqui
// (os :pathParams sim, com valores fixos). A partir da Fase 3 isso é feito
// no lado Rust, por VU, a cada request do fluxo (porque o envMap de cada VU
// evolui durante o fluxo via post-response script, então resolver uma vez só
// no frontend não é mais suficiente).
export function buildFlowSteps(items: CollectionItem[]): LoadTestFlowStep[] {
  return items
    // gRPC ainda não entra no motor de carga (que é só HTTP).
    .filter(item => !!item.request && item.protocol !== 'grpc')
    .map((item): LoadTestFlowStep => {
      const req = item.request!;
      // OAuth 2.0 com token vai como o Send manda: Authorization com o access
      // token (ver oauth2AccessToken). O motor de carga só conhece bearer, então
      // vai como bearer — ou, com outro prefixo, como header da request.
      const oauth = oauth2AccessToken(req.auth);
      const auth = (oauth && oauth.prefix === 'Bearer' ? { type: 'bearer', token: oauth.token } : req.auth) as any;
      const oauthHeader =
        oauth && oauth.prefix !== 'Bearer' && !(req.headers || []).some(h => h.enabled !== false && h.key.trim().toLowerCase() === 'authorization')
          ? [{ key: 'Authorization', value: `${oauth.prefix} ${oauth.token}`, enabled: true }]
          : [];

      return {
        name: item.name,
        method: item.method || 'GET',
        // Path params já trocados aqui: a query é codificada depois (como no
        // Runner), e um ":id" dentro dela viraria "%3Aid" antes de ser trocado.
        url: encodeQueryString(withPathValues(req.url || '', req.urlexport?.variable || [])),
        pathParams: [],
        headers: [
          ...(req.headers || []).map(h => ({
            key: h.key,
            value: h.value || '',
            enabled: h.enabled !== false,
          })),
          ...oauthHeader,
        ],
        disabledDefaultHeaders: req.disabledDefaultHeaders ?? [],
        // bodyType 'none' não manda body (mesma regra do envio normal).
        body: !requestHasBody(req.bodyType, req.body)
          ? undefined
          : req.bodyType === 'graphql'
            ? graphqlBodyForLoad(req.body!)
            : sanitizeJsonBodyForSend(req.body!),
        auth: auth
          ? {
              type: auth.type,
              token: auth.token,
              username: auth.username,
              password: auth.password,
              key: auth.key,
              value: auth.value,
            }
          : undefined,
        preRequestScript: req.scripts?.preRequest?.trim() ? req.scripts.preRequest : undefined,
        postResponseScript: req.scripts?.postResponse?.trim() ? req.scripts.postResponse : undefined,
      };
    });
}
