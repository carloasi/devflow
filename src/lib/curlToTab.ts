// cURL lido (Import cURL ou colado na barra de URL) → campos da aba.

import type { Tab } from '@/app/types/Tab';
import type { QueryParam } from '@/app/types/QueryParam';
import type { AuthorizationDetails } from '@/app/types/AuthorizationDetails';
import type { ParsedCurlRequest } from '@/lib/curlParser';
import { mergeParamsFromUrl } from '@/components/helper/buildFinalUrl';

export type CurlTabFields = Pick<
  Tab,
  'name' | 'method' | 'urlInput' | 'params' | 'queryParams' | 'requestHeadersValue' | 'requestBodyValue' | 'bodyType' | 'auth'
>;

export function curlToTabFields(parsed: ParsedCurlRequest): CurlTabFields {
  const requestHeadersValue: QueryParam[] = parsed.headers
    .filter(h => h.key.trim())
    .map(h => ({ id: crypto.randomUUID(), key: h.key, value: h.value, enabled: h.enabled }));

  // auth: mapeia bearer/basic pro AuthorizationDetails
  let auth: AuthorizationDetails = { type: 'none' };
  if (parsed.auth?.type === 'bearer') {
    auth = { type: 'bearer', token: parsed.auth.token ?? '' };
  } else if (parsed.auth?.type === 'basic') {
    auth = {
      type: 'basic',
      username: parsed.auth.username ?? '',
      password: parsed.auth.password ?? '',
    } as AuthorizationDetails;
  }

  // A URL como veio no cURL, com a query: é ela que o Save grava, e só na
  // tabela de Params a query se perdia.
  const urlInput = parsed.url || parsed.baseUrl;

  return {
    name: `${parsed.method} ${parsed.baseUrl}`.slice(0, 60) || 'Imported cURL',
    method: parsed.method as Tab['method'],
    urlInput,
    params: [],
    queryParams: mergeParamsFromUrl(urlInput, []) ?? [],
    requestHeadersValue,
    requestBodyValue: parsed.body ?? '',
    bodyType: parsed.body ? 'raw' : 'none',
    auth,
  };
}

/**
 * Aba de request nova que ainda não tem nada (a do "+"): o cURL colado nela a
 * preenche, em vez de abrir outra e deixar esta vazia aberta. Qualquer coisa
 * escrita (URL, body, header, auth, script) já é trabalho a não sobrescrever.
 */
export function isBlankRequestTab(tab: Tab | null | undefined): boolean {
  if (!tab || !tab.isNew) return false;
  if (tab.kind === 'example' || tab.protocol === 'grpc') return false;
  return (
    !tab.urlInput?.trim() &&
    !tab.requestBodyValue?.trim() &&
    !(tab.requestHeadersValue ?? []).some(h => h.key.trim() || h.value.trim()) &&
    (!tab.auth || tab.auth.type === 'none') &&
    !tab.scripts?.preRequest?.trim() &&
    !tab.scripts?.postResponse?.trim()
  );
}
