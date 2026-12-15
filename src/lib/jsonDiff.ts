// ─────────────────────────────────────────────────────────────────────────
// Diferença campo a campo entre dois JSONs, com o caminho de cada uma
// ("data[0].price.total").
//
// Listas de objetos são casadas pelo campo que identifica cada item (id, code,
// name…), quando há um: por posição, um item a mais no começo deslocava a
// lista e todos os outros apareciam diferentes. Sem um campo assim, por posição.
//
// Só diz ONDE e O QUE difere; se a diferença importa (um id que muda a cada
// run não importa) é decisão de quem usa — ver runPairCompare.ts.
// ─────────────────────────────────────────────────────────────────────────

/** changed: mesmo tipo, outro valor · type: outro tipo (inclui null) · onlyA/onlyB: só existe num lado. */
export type JsonDiffKind = 'changed' | 'type' | 'onlyA' | 'onlyB';

export interface JsonDiff {
  path: string;
  /** O caminho sem dizer QUAL item da lista ("data[*].price.total"): serve pra
   *  apontar o campo em outro run, em que a lista pode ter outros itens. */
  pattern: string;
  /** Nome do campo mais próximo ("token" em data.token e em token[0]): diz se o valor é secreto. */
  field: string;
  kind: JsonDiffKind;
  a?: unknown;
  b?: unknown;
}

/**
 * JSON.parse que não perde número grande: 98765432109876543210 vira texto com
 * os dígitos como vieram. No JSON.parse comum, dois ids que só diferem nos
 * últimos dígitos viravam o mesmo número — e a comparação dizia "igual".
 */
export function parseJsonExact(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value = JSON.parse(text, ((_key: string, v: unknown, context?: { source?: string }) =>
      typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) && context?.source ? context.source : v
    ) as (key: string, value: unknown) => unknown);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

const join = (path: string, key: string) =>
  /^[\w$-]+$/.test(key) ? (path ? `${path}.${key}` : key) : `${path}[${JSON.stringify(key)}]`;

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

// Na ordem de preferência.
const IDENTITY_FIELDS = ['id', 'code', 'key', 'number', 'reference', 'name', 'type'];

export interface DiffJsonOptions {
  /** Este valor pode identificar um item da lista? (Ele aparece no caminho: um segredo não pode.) */
  canIdentify?: (field: string, value: string | number) => boolean;
}

/**
 * O campo que identifica os itens das duas listas: existe em todos, não repete
 * em nenhuma, e ao menos metade da menor tem par na outra. Sem essa última
 * regra, uma lista com ids gerados a cada run não casaria item nenhum — e toda
 * ela apareceria como "só num lado".
 */
function identityField(left: unknown[], right: unknown[], options: DiffJsonOptions): string | undefined {
  if (left.length === 0 || right.length === 0) return undefined;
  const keysOf = (list: unknown[], field: string): Set<unknown> | undefined => {
    const seen = new Set<unknown>();
    for (const item of list) {
      if (typeOf(item) !== 'object' || !has(item as object, field)) return undefined;
      const v = (item as Record<string, unknown>)[field];
      if ((typeof v !== 'string' && typeof v !== 'number') || v === '' || seen.has(v)) return undefined;
      if (options.canIdentify && !options.canIdentify(field, v)) return undefined;
      seen.add(v);
    }
    return seen;
  };
  return IDENTITY_FIELDS.find(field => {
    const a = keysOf(left, field);
    const b = a && keysOf(right, field);
    if (!a || !b) return false;
    const shared = [...a].filter(v => b.has(v)).length;
    return shared * 2 >= Math.min(a.size, b.size);
  });
}

export function diffJson(a: unknown, b: unknown, options: DiffJsonOptions = {}): JsonDiff[] {
  const out: JsonDiff[] = [];
  const walk = (x: unknown, y: unknown, path: string, pattern: string, field: string) => {
    const type = typeOf(x);
    if (type !== typeOf(y)) {
      out.push({ path, pattern, field, kind: 'type', a: x, b: y });
      return;
    }
    if (type === 'array') {
      const left = x as unknown[];
      const right = y as unknown[];
      const any = `${pattern}[*]`;
      const identity = identityField(left, right, options);
      if (identity) {
        const idOf = (item: unknown) => (item as Record<string, unknown>)[identity];
        const others = new Map(right.map(item => [idOf(item), item]));
        for (const item of left) {
          const id = idOf(item);
          const at = `${path}[${identity}=${id}]`;
          if (others.has(id)) walk(item, others.get(id), at, any, field);
          else out.push({ path: at, pattern: any, field, kind: 'onlyA', a: item });
          others.delete(id);
        }
        for (const [id, item] of others) out.push({ path: `${path}[${identity}=${id}]`, pattern: any, field, kind: 'onlyB', b: item });
        return;
      }
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const at = `${path}[${i}]`;
        if (i >= left.length) out.push({ path: at, pattern: any, field, kind: 'onlyB', b: right[i] });
        else if (i >= right.length) out.push({ path: at, pattern: any, field, kind: 'onlyA', a: left[i] });
        else walk(left[i], right[i], at, any, field);
      }
      return;
    }
    if (type === 'object') {
      const left = x as Record<string, unknown>;
      const right = y as Record<string, unknown>;
      for (const key of Object.keys(left)) {
        if (has(right, key)) walk(left[key], right[key], join(path, key), join(pattern, key), key);
        else out.push({ path: join(path, key), pattern: join(pattern, key), field: key, kind: 'onlyA', a: left[key] });
      }
      for (const key of Object.keys(right)) {
        if (!has(left, key)) out.push({ path: join(path, key), pattern: join(pattern, key), field: key, kind: 'onlyB', b: right[key] });
      }
      return;
    }
    if (x !== y) out.push({ path, pattern, field, kind: 'changed', a: x, b: y });
  };
  walk(a, b, '', '', '');
  return out;
}
