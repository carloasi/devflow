import { prettyJsonText } from './prettyJson';

// ─────────────────────────────────────────────────────────────────────────
// O body de uma resposta como texto formatado — o MESMO texto que o servidor
// mandou, só reindentado.
//
// O app guardava só o JSON.parse do body e, pra mostrar, fazia
// JSON.stringify de volta: um bookingId 98765432109876543210 aparecia como
// …540000 e 99.90 como 99.9 no painel do Send, no "Save as example" e no
// get_response do MCP. Com o texto original (rawBody) a formatação não toca
// nos valores (ver prettyJson).
// ─────────────────────────────────────────────────────────────────────────

export interface ResponseBodySource {
  parsedBody: unknown;
  rawBody?: string;
}

/**
 * O body como texto, qualquer que seja o tipo: o que a tela mostra e o que o
 * Copy, o Download e a janela separada entregam — os quatro iguais.
 */
export function responseText(response: ResponseBodySource): string {
  const { parsedBody: parsed, rawBody } = response;
  const json = formattedJsonBody(response);
  if (json !== undefined) return json;
  if (typeof rawBody === 'string') return rawBody;
  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed) ?? '';
}

/**
 * JSON (objeto/lista): o texto original reindentado; sem ele (resposta
 * restaurada de antes), o JSON.stringify de sempre. Outro tipo: undefined —
 * quem chama decide como mostrar texto puro.
 */
export function formattedJsonBody(response: ResponseBodySource): string | undefined {
  const parsed = response.parsedBody;
  if (parsed === null || typeof parsed !== 'object') return undefined;
  if (typeof response.rawBody === 'string' && response.rawBody.trim()) return prettyJsonText(response.rawBody);
  return JSON.stringify(parsed, null, 2);
}
