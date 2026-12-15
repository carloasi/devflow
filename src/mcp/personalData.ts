// ─────────────────────────────────────────────────────────────────────────
// Dados pessoais no que o agente recebe de uma EXECUÇÃO (resposta da API,
// console, histórico): CPF, e-mail, telefone, nome, nascimento, documento e
// cartão. Daí iam pro modelo e pra transcrição da conversa em disco.
//
// A definição da request (get_request) fica como está: foi o usuário quem a
// escreveu, e o agente precisa dela pra montar e corrigir o fluxo.
//
// Cada valor vira "•••(email 1)". O mesmo valor leva sempre o mesmo número na
// resposta: o agente ainda vê se o que voltou é igual ao que foi enviado. Com o
// "•••", a escrita que devolver um deles é recusada (assertNoMaskedValues).
// ─────────────────────────────────────────────────────────────────────────

type Kind = 'name' | 'birth date' | 'email' | 'phone' | 'document' | 'card';

/** Ferramentas cujo resultado traz dado que veio da API. */
export const PERSONAL_DATA_TOOLS = new Set([
  'run_request', 'run_collection', 'run_load_test', 'list_load_tests', 'get_response', 'get_last_run',
  'get_console_logs', 'explain_failure', 'get_example', 'search_requests',
]);

// Pelo FIM do nome ("passengerFirstName"), como a máscara de segredos. "name"
// sozinho fica: quase sempre é nome de request, pasta, cidade ou tarifa.
const FIELDS: Array<[Kind, string]> = [
  ['name', '(?:first|last|middle|full|given|family|sur|maiden|mother|father|holder|passenger|customer|traveler|traveller|contact)[-_]?names?|sobrenome|nome[-_]?(?:completo|passageiro|cliente|titular|mae|pai)|(?:primeiro|ultimo)[-_]?nome'],
  ['birth date', 'birth[-_]?(?:date|day)|date[-_]?of[-_]?birth|dob|data[-_]?(?:de[-_]?)?nascimento|nascimento'],
  ['email', 'e?[-_]?mail(?:[-_]?address)?'],
  ['phone', '(?:phone|mobile|telefone|celular)(?:[-_]?number)?'],
  ['document', 'cpf|passport(?:[-_]?number)?|passaporte|(?:document|doc|national|tax)[-_]?(?:number|id)|(?:numero[-_]?)?documento'],
];
const FIELD_NAMES = FIELDS.map(([kind, names]) => ({ kind, name: new RegExp(`^[\\w.-]{0,60}?(?:${names})$`, 'i') }));
const kindOf = (name: string) => FIELD_NAMES.find(f => f.name.test(name))?.kind;

// "campo": em JSON dentro de texto, também com as aspas escapadas (JSON dentro de JSON).
const FIELD = /(\\{0,7})"([\w.-]{2,80})\1"\s{0,20}:\s{0,20}/g;

/** Onde termina o texto que começa em from: a aspa com o mesmo escape da de abertura (-1 = foi cortado antes). */
function closingQuote(text: string, from: number, escapes: number): number {
  for (let at = text.indexOf('"', from); at !== -1; at = text.indexOf('"', at + 1)) {
    let slashes = 0;
    while (at - slashes > from && text[at - slashes - 1] === '\\') slashes++;
    if (slashes >= escapes && (slashes - escapes) % (2 * (escapes + 1)) === 0) return at - escapes;
  }
  return -1;
}

/** Troca o valor dos campos pessoais de um JSON em texto. Lê uma vez, do começo ao fim. */
function replaceFields(text: string, tag: (kind: Kind, value: string) => string): string {
  let out = '';
  let done = 0;
  FIELD.lastIndex = 0;
  for (let match = FIELD.exec(text); match; match = FIELD.exec(text)) {
    const kind = kindOf(match[2]);
    if (!kind) continue;
    const open = match[1] + '"';
    const start = FIELD.lastIndex;
    let end: number;
    let value: string;
    let close = open;
    if (text.startsWith(open, start)) {
      const quote = closingQuote(text, start + open.length, match[1].length);
      value = text.slice(start + open.length, quote === -1 ? undefined : quote);
      end = quote === -1 ? text.length : quote + open.length;
      if (quote === -1) close = '';
    } else {
      value = /^-?\d[\d.]*/.exec(text.slice(start, start + 40))?.[0] ?? '';
      end = start + value.length;
    }
    if (isPlain(value)) continue;
    out += text.slice(done, start) + open + tag(kind, value) + close;
    done = end;
    FIELD.lastIndex = end;
  }
  return out + text.slice(done);
}

const EMAIL = /[A-Za-z0-9._%+-]{1,64}(?:@|%40)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}/g;
const CPF = /(?<![\w.-])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![\w-]|\.\d)/g;
const CARD = /(?<![\w.-])[3-6]\d{3}(?:([ -]?)\d{4}\1\d{4}\1\d{4}|\d{11})(?![\w-]|\.\d)/g;

function validCpf(text: string): boolean {
  const d = text.replace(/\D/g, '');
  if (/^(\d)\1+$/.test(d)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(d[i]) * (length + 1 - i);
    return ((sum * 10) % 11) % 10 === Number(d[length]);
  };
  return check(9) && check(10);
}

function validCard(text: string): boolean {
  const digits = text.replace(/\D/g, '').split('').reverse().map(Number);
  const sum = digits.reduce((acc, d, i) => acc + (i % 2 === 0 ? d : d * 2 > 9 ? d * 2 - 9 : d * 2), 0);
  return sum % 10 === 0;
}

// Vazio, {{variável}}, já mascarado e true/false/null não são dado de ninguém.
const isPlain = (value: string) => !value.trim() || /\{\{|•••|^\[(?:hidden|redacted)/.test(value) || /^(?:true|false|null|undefined)$/i.test(value.trim());

/** Um mascarador por resposta: os números começam do 1 e são os mesmos nela toda. */
export function createPersonalMask() {
  const tags = new Map<string, string>();
  const counts = new Map<Kind, number>();
  const tag = (kind: Kind, value: string) => {
    const plain = kind === 'document' || kind === 'card' || kind === 'phone' ? value.replace(/[\s().+-]/g, '') : value.trim().replace('%40', '@');
    const key = `${kind}|${plain.toLowerCase()}`;
    let found = tags.get(key);
    if (!found) {
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      found = `•••(${kind} ${n})`;
      tags.set(key, found);
    }
    return found;
  };

  const text = (input: string): string => {
    const out = replaceFields(input, tag);
    // Número solto num JSON ("id": 52998224725) ganha aspas, pro JSON continuar válido.
    const swap = (kind: Kind, valid: (value: string) => boolean) => (match: string, ...rest: unknown[]) => {
      if (!valid(match)) return match;
      const at = rest.find((r): r is number => typeof r === 'number') ?? 0;
      const whole = rest[rest.length - 1] as string;
      const bare = /^\d+$/.test(match) && /"\s*:\s*$/.test(whole.slice(Math.max(0, at - 12), at)) && /^\s*[,}\]]/.test(whole.slice(at + match.length, at + match.length + 12));
      return bare ? `"${tag(kind, match)}"` : tag(kind, match);
    };
    return out.replace(EMAIL, swap('email', () => true)).replace(CARD, swap('card', validCard)).replace(CPF, swap('document', validCpf));
  };

  const walk = (value: unknown, name: string, depth: number): unknown => {
    if (typeof value === 'string' || typeof value === 'number') {
      const plain = String(value);
      const kind = name ? kindOf(name) : undefined;
      if (kind && !isPlain(plain)) return tag(kind, plain);
      const masked = text(plain);
      return masked === plain ? value : masked;
    }
    if (value == null || typeof value !== 'object' || depth > 14) return value;
    if (Array.isArray(value)) return value.map(v => walk(v, name, depth + 1));
    const entries = Object.entries(value as Record<string, unknown>);
    // Par {key, value} (variável, header): quem diz o que é o valor é o "key".
    const { key, path } = value as { key?: unknown; path?: unknown };
    // Diferença entre dois runs {path: "data[0].email", first, second}: o campo é o fim do path.
    const field = typeof path === 'string' ? /([\w-]+)(?:\[[^\]]*\])?$/.exec(path)?.[1] : undefined;
    const nameOf = (k: string) =>
      k === 'value' && typeof key === 'string' ? key : (k === 'first' || k === 'second') && field ? field : k;
    return Object.fromEntries(entries.map(([k, v]) => [k, walk(v, nameOf(k), depth + 1)]));
  };

  return { text, value: <T>(input: T): T => walk(input, '', 0) as T };
}

/** O resultado sem dado pessoal. Do exemplo e da busca, só a resposta salva: o resto é definição. */
export function hidePersonalData(tool: string, result: unknown, mask: ReturnType<typeof createPersonalMask>): unknown {
  if (!result || typeof result !== 'object') return mask.value(result);
  if (tool === 'get_example') return { ...result, response: mask.value((result as { response?: unknown }).response) };
  if (tool === 'search_requests') {
    const matches = (result as { matches?: { field?: string; snippet?: string }[] }).matches ?? [];
    return { ...result, matches: matches.map(m => (m.field === 'body:savedResponse' ? { ...m, snippet: mask.text(m.snippet ?? '') } : m)) };
  }
  return mask.value(result);
}

/** Um argumento copiado de uma resposta mascarada ("•••(email 1)"): não é o valor real. */
export function hasPersonalMask(args: unknown): boolean {
  return /•••\([a-z ]+ \d+\)/.test(JSON.stringify(args ?? null) ?? '');
}
