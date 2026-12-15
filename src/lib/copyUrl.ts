// O que o botão de copiar da barra de URL põe na área de transferência.
//
// Clique: a URL como o Send a manda (path params trocados, query codificada,
// {{variáveis}} resolvidas) — pra colar no navegador ou num terminal.
// Shift+clique: o texto da barra, com as {{variáveis}} — pra colar noutra
// request ou num chat sem levar o valor de um token junto.

import type { QueryParam } from '@/app/types/QueryParam';
import type { EnvironmentValue } from '@/app/types/Environment';
import { buildRequestUrl } from '@/components/helper/buildFinalUrl';
import { buildEnvMap } from '@/lib/envMap';
import { resolveVariables } from '@/lib/resolveVariables';

export interface UrlToCopy {
  urlInput?: string;
  params?: QueryParam[];
  queryParams?: QueryParam[];
}

export function urlToCopy(tab: UrlToCopy, envValues: EnvironmentValue[] | undefined | null, raw: boolean): string {
  const url = tab.urlInput || '';
  if (raw) return url;
  const built = buildRequestUrl(url, tab.params || [], tab.queryParams || []);
  return resolveVariables(built, buildEnvMap(envValues));
}

export const COPY_URL_TITLE = 'Copy resolved URL — Shift+click copies it with the {{variables}}';
