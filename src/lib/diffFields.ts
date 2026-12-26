import type { CollectionItem } from '@/app/types/CollectionItem';
import { REST_DIFF_FIELDS } from '@/lib/sync/fieldMerge';

// ─────────────────────────────────────────────────────────────────────────
// Edição de um campo na tela de comparação.
//
// Sem isto a escolha era binária: a versão daqui ou a de lá, inteira. Mas o
// caso que dói é justamente o do meio — o colega mudou o corpo e você mudou
// outra parte do mesmo corpo, e nenhum dos dois lados sozinho está certo.
//
// Três responsabilidades, todas puras: dizer quais campos dá pra editar,
// converter entre o valor e o texto que aparece na caixa, e gravar o valor
// editado de volta no nó.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Campos cujo valor é texto puro — editados como estão. A doc (aba Docs)
 * também: sem ela aqui, um conflito na doc só deixava escolher um lado, e
 * qualquer diferença nela travava o Merge e a edição do resto do item.
 */
const TEXT_FIELDS = new Set(['name', 'method', 'url', 'body', 'preRequestScript', 'postResponseScript', 'description']);

/** Campos estruturados — editados como JSON e validados antes de aplicar. */
const JSON_FIELDS = new Set(['headers', 'auth', 'example', 'markers', 'markerNotes']);

/**
 * `order` fica de fora de propósito: ele não é um campo guardado, é a
 * sequência dos filhos, derivada. Editar a lista de nomes não teria como
 * voltar pros nós certos — e um "resolvi" que não aplica é pior que não
 * oferecer.
 */
export function isEditableField(field: string): boolean {
  return TEXT_FIELDS.has(field) || JSON_FIELDS.has(field);
}

/**
 * Campos sem texto pra editar: no Merge, só dá pra escolher um dos lados. Sem
 * isto o Merge ficava com o do GitHub neles, sem avisar.
 */
export function isPickField(field: string): boolean {
  return field === 'order' || REST_DIFF_FIELDS.has(field);
}

/** O rascunho de um campo desses: de que lado ele sai. São também os overrides de `order`. */
export const KEEP_MINE = 'mine';
export const TAKE_GITHUB = 'github';

export function isJsonField(field: string): boolean {
  return JSON_FIELDS.has(field);
}

export function formatFieldValue(field: string, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export type ParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

export function parseFieldValue(field: string, text: string): ParseResult {
  if (!isJsonField(field)) return { ok: true, value: text };

  const trimmed = text.trim();
  // Vazio é legítimo: significa "este nó não tem auth / não tem example".
  if (trimmed === '') return { ok: true, value: undefined };

  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch (e) {
    // A mensagem do JSON.parse diz a posição, que é o que ajuda a achar o
    // erro numa caixa de texto.
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Grava o valor editado no nó, devolvendo uma cópia.
 *
 * Campo desconhecido devolve o nó intacto em vez de inventar uma chave: é
 * preferível a edição não ter efeito a corromper a request com um campo que
 * o resto do app não lê.
 */
export function applyFieldOverride(
  node: CollectionItem,
  field: string,
  value: unknown
): CollectionItem {
  const next: CollectionItem = { ...node };
  const request = { ...(node.request ?? { url: '', urlexport: { host: [], path: [], raw: '' }, headers: [] }) };

  switch (field) {
    case 'name':
      next.name = String(value ?? '');
      return next;

    case 'method':
      next.method = String(value ?? 'GET').toUpperCase() as CollectionItem['method'];
      return next;

    case 'url': {
      const url = String(value ?? '');
      // `urlexport.raw` acompanha: os dois guardam a mesma URL, e deixá-los
      // divergentes é o tipo de inconsistência que só aparece na exportação.
      next.request = { ...request, url, urlexport: { ...request.urlexport, raw: url } };
      return next;
    }

    // Não editável na tela (não está em TEXT/JSON_FIELDS): é o merge
    // automático por campo (lib/sync/fieldMerge) que leva o urlexport junto
    // com a URL, aplicado DEPOIS dela.
    case 'pathParams': {
      // Só os valores dos path params; o resto do urlexport fica.
      type UrlExport = NonNullable<CollectionItem['request']>['urlexport'];
      const variable = (Array.isArray(value) ? value : []) as UrlExport['variable'];
      next.request = { ...request, urlexport: { ...request.urlexport, variable } };
      return next;
    }

    case 'urlexport':
      if (value && typeof value === 'object') {
        next.request = { ...request, urlexport: value as NonNullable<CollectionItem['request']>['urlexport'] };
      }
      return next;

    case 'description': {
      const text = typeof value === 'string' ? value : '';
      if (!text) delete next.description;
      else next.description = text;
      return next;
    }

    case 'body':
      next.request = { ...request, body: String(value ?? '') };
      return next;

    case 'headers': {
      type Headers = NonNullable<CollectionItem['request']>['headers'];
      // Valor que não é lista cai pra vazio em vez de entrar como está: um
      // `headers` que não é array quebra todo lugar que itera sobre ele.
      next.request = { ...request, headers: (Array.isArray(value) ? value : []) as Headers };
      return next;
    }

    case 'auth':
      next.request = { ...request, auth: value as NonNullable<CollectionItem['request']>['auth'] };
      return next;

    case 'preRequestScript':
      next.request = {
        ...request,
        scripts: { preRequest: String(value ?? ''), postResponse: request.scripts?.postResponse ?? '' },
      };
      return next;

    case 'postResponseScript':
      next.request = {
        ...request,
        scripts: { preRequest: request.scripts?.preRequest ?? '', postResponse: String(value ?? '') },
      };
      return next;

    case 'example':
      next.example = value as CollectionItem['example'];
      return next;

    // Omite o campo em vez de gravar array/objeto vazio — mesma regra de
    // lib/markers.ts (setMarkers/setMarkerNote), pra um "Keep both" que dá
    // em lista vazia (não deveria acontecer, mas por via das dúvidas) não
    // sujar o nó com `markers: []`.
    case 'markers': {
      const ids = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
      if (ids.length === 0) {
        delete next.markers;
        return next;
      }
      next.markers = ids;
      return next;
    }

    case 'markerNotes': {
      const notes =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, string>)
          : {};
      if (Object.keys(notes).length === 0) {
        delete next.markerNotes;
        return next;
      }
      next.markerNotes = notes;
      return next;
    }

    case 'bodyType':
    case 'disabledDefaultHeaders':
    case 'disabledQueryParams': {
      const target: Record<string, unknown> = { ...request };
      if (value === undefined) delete target[field];
      else target[field] = value;
      next.request = target as unknown as CollectionItem['request'];
      return next;
    }

    case 'protocol':
    case 'grpc':
    case 'variable': {
      const target = next as unknown as Record<string, unknown>;
      if (value === undefined) delete target[field];
      else target[field] = value;
      return next;
    }

    default:
      return node;
  }
}

/** Overrides por nó: { [nodeId]: { [field]: valor } }. */
export type OverrideMap = Record<string, Record<string, unknown>>;

export function applyOverrides(node: CollectionItem, fields: Record<string, unknown> | undefined): CollectionItem {
  if (!fields) return node;
  let result = node;
  for (const [field, value] of Object.entries(fields)) {
    result = applyFieldOverride(result, field, value);
  }
  return result;
}
