import type { QueryParam } from '@/app/types/QueryParam';
import { replacePathParams } from '@/lib/pathParams';

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // "%" malformado: fica como veio.
    return value;
  }
}

/**
 * A query sem o fragmento ("#topo"), que não vai na rede: ia junto no último
 * valor. Um "#" logo depois do "=" é o começo de um valor (cor=#fff).
 */
function queryOf(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return '';
  const query = url.slice(start + 1);
  const hash = query.search(/(?<!=)#/);
  return hash < 0 ? query : query.slice(0, hash);
}

/**
 * Os pares key/value da query string de uma URL, já decodificados — o mesmo
 * leitor pro Send (AppLayout), a aba Params e o Collection Runner.
 *
 * Divide cada par só no PRIMEIRO "=" (e a URL só no primeiro "?"): antes era
 * split('='), e um valor com "=" — um token Base64 "abc==" — saía cortado
 * ("abc").
 */
export function parseQueryString(url: string): { key: string; value: string }[] {
  return parseQueryItems(url).map(({ key, value }) => ({ key, value }));
}

/** parseQueryString com `bare`: o par veio sem "=" ("?flag"). */
function parseQueryItems(url: string): { key: string; value: string; bare: boolean }[] {
  return queryOf(url)
    .split('&')
    .filter(Boolean)
    .map(item => {
      const eq = item.indexOf('=');
      return {
        key: safeDecodeURIComponent(eq < 0 ? item : item.slice(0, eq)),
        value: safeDecodeURIComponent(eq < 0 ? '' : item.slice(eq + 1)),
        bare: eq < 0,
      };
    });
}

/** A linha com `bare` como no texto: o campo só existe quando true. */
function withBare(param: QueryParam, bare: boolean): QueryParam {
  if (bare) return param.bare ? param : { ...param, bare: true };
  if (!param.bare) return param;
  const rest = { ...param };
  delete rest.bare;
  return rest;
}

/**
 * A URL com a query string remontada do jeito que o Send manda: cada chave e
 * valor codificados (encodeURIComponent), com as {{variáveis}} preservadas —
 * também na chave, pra um "?{{filtro}}" continuar resolvendo. Par sem "="
 * fica sem "=". Sem query, devolve a URL como veio.
 */
export function encodeQueryString(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return url;
  const encode = encodeKeepingVariables;
  const query = queryOf(url)
    .split('&')
    .filter(Boolean)
    .map(item => {
      const eq = item.indexOf('=');
      const key = encode(safeDecodeURIComponent(eq < 0 ? item : item.slice(0, eq)));
      return eq < 0 ? key : `${key}=${encode(safeDecodeURIComponent(item.slice(eq + 1)))}`;
    })
    .join('&');
  return query ? `${url.slice(0, start)}?${query}` : url.slice(0, start);
}

/** Codifica só o que está fora de {{...}}; a variável passa intacta. */
function encodeKeepingVariables(part: string): string {
  return part
    .split(/(\{\{.*?\}\})/)
    .map(piece => (/^\{\{.*\}\}$/.test(piece) ? piece : encodeURIComponent(piece)))
    .join('');
}

/** "?" e "#" escritos num path param são do valor: crus, cortavam a URL ali. */
export function encodePathValue(value: string): string {
  return value
    .split(/(\{\{.*?\}\})/)
    .map(piece => (/^\{\{.*\}\}$/.test(piece) ? piece : piece.replace(/\?/g, '%3F').replace(/#/g, '%23')))
    .join('');
}

/** `:param` do caminho trocado pelo valor, pelo nome inteiro. */
export function replaceUrlParams(
  url: string,
  params: Array<{ key: string; value: string; enabled?: boolean }>
): string {
  if (!url) return '';
  return replacePathParams(url, name => {
    const found = params.find(p => p.key === name && p.enabled !== false);
    return found && encodePathValue(found.value ?? '');
  });
}

// Reconstrói a URL a partir dos query params — usada só quando o usuário
// edita uma LINHA da tabela de Params, e nunca como reação a toda mudança de
// queryParams: isso brigava com a digitação direta na barra de URL.
export function buildUrlFromParams(url: string, params: QueryParam[]): string {
  // Sem o fragmento: parâmetro depois do "#" não vai na rede.
  const baseUrl = url.split('?')[0].split('#')[0];
  const query = params
    .filter(param => param.enabled && param.key.trim() !== '')
    .map(param => `${encodeKeepingVariables(param.key)}=${encodeKeepingVariables(param.value)}`)
    .join('&');
  return query ? `${baseUrl}?${query}` : baseUrl;
}

/**
 * A URL da barra depois de editar uma linha da aba Params: a query vem da
 * tabela, e o resto do que a pessoa escreveu fica.
 *
 * buildUrlFromParams (o do envio) mudava a request ao ser usado aqui: um
 * "?flag" sem valor voltava como "?flag=" — que muitas APIs leem diferente —
 * e o "#fragmento" sumia da barra. Aqui, chave que estava sem "=" e continua
 * sem valor sai sem "=", e o fragmento volta no fim.
 */
export function rewriteQueryFromParams(url: string, params: QueryParam[]): string {
  const start = url.indexOf('?');
  let fragment = '';
  if (start < 0) {
    const hash = url.indexOf('#');
    if (hash >= 0) fragment = url.slice(hash);
  } else {
    const query = url.slice(start + 1);
    const hash = query.search(/(?<!=)#/);
    if (hash >= 0) fragment = query.slice(hash);
  }
  const bare = new Set(
    queryOf(url).split('&').filter(item => item && !item.includes('=')).map(safeDecodeURIComponent)
  );
  const baseUrl = url.split('?')[0].split('#')[0];
  const query = params
    .filter(param => param.enabled && param.key.trim() !== '')
    .map(param =>
      // A marca da linha vale mesmo com ela desmarcada e remarcada (aí o
      // texto atual já não tem o "flag"); o texto, pra linhas sem a marca.
      param.value === '' && (param.bare || bare.has(param.key))
        ? encodeKeepingVariables(param.key)
        : `${encodeKeepingVariables(param.key)}=${encodeKeepingVariables(param.value)}`
    )
    .join('&');
  return (query ? `${baseUrl}?${query}` : baseUrl) + fragment;
}

// Casa o texto atual da URL com a tabela de Query Params já existente, SEM
// derrubar linhas desabilitadas (que nunca aparecem no texto da URL de
// propósito — ver comentário grande no useEffect "URL -> QUERY PARAMS").
// Retorna a lista mesclada, ou `null` se nada mudou (evita loop/render à
// toa).
//   - Linha desabilitada -> mantida do jeito que está, sempre.
// - Linha habilitada cuja key sumiu do texto da URL -> removida (usuário
//   apagou esse trecho direto na barra de URL).
// - Linha habilitada cuja key continua no texto mas o valor mudou ->
//   atualiza o valor (usuário editou direto na barra de URL).
// - Pares da URL que sobraram sem linha correspondente -> viram linhas
//   novas, habilitadas (usuário digitou um "&novaChave=valor" direto na
//   barra de URL).
export function mergeParamsFromUrl(url: string, currentParams: QueryParam[]): QueryParam[] | null {
  // Leitor comum (helper/buildFinalUrl): cada par dividido só no primeiro "=".
  const remaining = parseQueryItems(url)

  const takeMatch = (key: string) => {
    const idx = remaining.findIndex((p) => p.key === key)
    if (idx === -1) return undefined
    return remaining.splice(idx, 1)[0]
  }

  let changed = false
  const merged: QueryParam[] = []

  for (const param of currentParams) {
    if (!param.enabled) {
      merged.push(param)
      continue
    }

    const match = takeMatch(param.key)

    if (!match) {
      changed = true
      continue
    }

    const next = withBare(match.value !== param.value ? { ...param, value: match.value } : param, match.bare)
    if (next !== param) changed = true
    merged.push(next)
  }

  for (const leftover of remaining) {
    changed = true
    merged.push(withBare({
      id: crypto.randomUUID(),
      key: leftover.key,
      value: leftover.value,
      enabled: true,
    }, leftover.bare))
  }

  return changed ? merged : null
}

/**
 * A URL que vai na rede, ainda com as {{variáveis}}: o Send da aba, o Copy
 * URL, os snippets e o Runner montam por aqui.
 *
 * Eram dois montadores. O da aba remontava a query pela tabela de Params e
 * errava onde o do Runner acertava ({{a__b}}, {{a b}}, ?{{filtro}}): a mesma
 * request dava certo num e falhava no outro. A URL escrita é quem manda.
 *
 * `queryParams` só entra se a URL não tem query: abas antigas guardavam os
 * parâmetros só na tabela.
 */
export function buildRequestUrl(
  rawUrl: string,
  pathParams: Array<{ key: string; value: string; enabled?: boolean }> = [],
  queryParams: QueryParam[] = []
): string {
  // Espaço nas pontas (URL colada de documento) não é da URL: o do fim ia
  // pro valor do último query param ("x=1" saía "x=1%20").
  const trimmed = rawUrl.trim();
  const url = trimmed.includes('?') ? trimmed : buildUrlFromParams(trimmed, queryParams);
  return encodeQueryString(replaceUrlParams(url, pathParams));
}

type SavedParam = { key: string; value: string };

/** O que o Save grava dos desmarcados; `undefined` (sem campo) se não há nenhum. */
export function disabledParamsToSave(params: QueryParam[]): SavedParam[] | undefined {
  const off = params
    .filter(param => !param.enabled && (param.key.trim() !== '' || param.value !== ''))
    .map(({ key, value }) => ({ key, value }));
  return off.length > 0 ? off : undefined;
}

/** A tabela de Params de uma request salva: os da URL e, no fim, os desmarcados. */
export function savedQueryParams(url: string, disabled: SavedParam[] | undefined): QueryParam[] {
  const off = (disabled ?? []).map(({ key, value }) => ({
    id: crypto.randomUUID(),
    key: key ?? '',
    value: value ?? '',
    enabled: false,
  }));
  return [...(mergeParamsFromUrl(url, []) ?? []), ...off];
}
