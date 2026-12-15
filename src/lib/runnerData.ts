// ─────────────────────────────────────────────────────────────────────────
// Tabela de dados para rodar um fluxo uma vez por linha.
//
// Existe porque o padrão de uso era duplicar a sessão. Num perfil real, cinco
// sessões chamadas "BPE bloqueio pagamento …" (passport, CPF, Mercosur…)
// referenciavam EXATAMENTE as mesmas cinco requests: era um fluxo só,
// copiado cinco vezes para variar um campo. Quatro famílias assim, doze das
// trinta e seis sessões. Com uma tabela, "mais um cenário" custa uma linha em
// vez de uma cópia que envelhece sozinha.
//
// O parser é escrito à mão, e não um `split(',')`, porque planilha de caso de
// teste tem vírgula dentro de campo, aspas e quebra de linha no meio de uma
// célula. Split ingênuo não falha: ele desloca as colunas em silêncio, e o
// teste roda com os dados errados.
// ─────────────────────────────────────────────────────────────────────────

export interface DataSet {
  columns: string[];
  rows: Record<string, string>[];
}

export type DataParseResult = { ok: true; data: DataSet } | { ok: false; error: string };

/** Até onde uma linha de cabeçalho é dividida por cada candidato. */
const DELIMITERS = [',', ';', '\t'] as const;

/**
 * Descobre o separador pelo cabeçalho.
 *
 * Excel em português exporta com `;`, e o resto do mundo com `,`. Exigir um
 * só obrigaria a converter o arquivo antes — e quem converte erra.
 */
export function detectDelimiter(headerLine: string): string {
  let best = ',';
  let bestCount = 0;

  for (const d of DELIMITERS) {
    // Conta só fora de aspas: `"Smith, John";42` tem uma vírgula que não separa.
    let count = 0;
    let quoted = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') quoted = !quoted;
      else if (ch === d && !quoted) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }

  return best;
}

/** Divide o texto inteiro em células, respeitando aspas e quebras dentro delas. */
// `lines`: a linha do arquivo em que cada registro começa (1 = cabeçalho) —
// é o número que o Excel e o editor mostram, mesmo com linha em branco ou
// célula com quebra de linha no meio.
function splitRecords(text: string, delimiter: string): { records: string[][]; lines: number[] } {
  const records: string[][] = [];
  const lines: number[] = [];
  let line = 1;
  let rowStart = 1;
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '\n') line++;
    if (quoted) {
      if (ch === '"') {
        // `""` dentro de campo com aspas é uma aspa literal.
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    // Aspa só abre texto entre aspas no INÍCIO do campo (regra do CSV). No
    // meio ("O"Brien", 5") ela é um caractere comum — antes abria um texto
    // que engolia o resto do arquivo até a próxima aspa, e as colunas
    // deslocavam caladas.
    if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === '"') {
      field += ch;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      records.push(row);
      lines.push(rowStart);
      rowStart = line;
      row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }

  // Última linha sem quebra no fim.
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push(row);
    lines.push(rowStart);
  }

  return { records, lines };
}

export function parseCsv(text: string): DataParseResult {
  // BOM do Excel: se ficar, o nome da primeira coluna vira "﻿id" e
  // nenhuma {{id}} resolve.
  const clean = text.replace(/^﻿/, '');
  if (!clean.trim()) return { ok: false, error: 'The file is empty.' };

  const firstLineEnd = clean.search(/\r?\n/);
  const headerLine = firstLineEnd < 0 ? clean : clean.slice(0, firstLineEnd);
  const { records, lines } = splitRecords(clean, detectDelimiter(headerLine));

  if (records.length === 0) return { ok: false, error: 'The file is empty.' };

  const columns = records[0].map(c => c.trim());
  if (columns.every(c => c === '')) return { ok: false, error: 'The header row has no column names.' };
  // Coluna repetida: a última ganhava calada e a outra sumia do caso.
  const duplicate = columns.find((c, i) => c !== '' && columns.indexOf(c) !== i);
  if (duplicate !== undefined) {
    return { ok: false, error: `Column "${duplicate}" appears twice in the header. Rename one of them.` };
  }

  const rows: Record<string, string>[] = [];
  for (const [index, record] of records.slice(1).entries()) {
    // Linha em branco no fim do arquivo é ruído de editor, não um caso.
    if (record.every(cell => cell.trim() === '')) continue;
    // Mais valores que colunas: quase sempre uma vírgula sem aspas dentro de
    // um valor ("Silva, João"). Antes o valor seguinte caía na coluna errada
    // e o que sobrava era descartado — o caso rodava com o CPF " João".
    // Separador sobrando no fim (célula vazia a mais) não conta.
    const extra = record.slice(columns.length);
    if (extra.some(cell => cell.trim() !== '')) {
      return {
        ok: false,
        error:
          `Line ${lines[index + 1]} of the file has ${record.length} values for ${columns.length} columns. ` +
          'A value with the separator inside needs quotes, e.g. "Silva, João".',
      };
    }

    const row: Record<string, string> = {};
    columns.forEach((name, i) => {
      if (name) row[name] = record[i] ?? '';
    });
    rows.push(row);
  }

  if (rows.length === 0) return { ok: false, error: 'The file has a header but no rows.' };

  return { ok: true, data: { columns: columns.filter(Boolean), rows } };
}

// ── Valores do JSON pelo texto que está no arquivo ──────────────────────
// O JSON.parse transforma número em número do JS: 98765432109876543210 vira
// …540000, um cartão 9111111111111111 vira …112 e 10.50 vira 10.5 — e é
// isso que ia na request. O parse continua validando; o valor de cada campo
// sai do próprio texto.

const isJsonSpace = (ch: string | undefined) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

function skipSpace(text: string, i: number): number {
  while (i < text.length && isJsonSpace(text[i])) i++;
  return i;
}

/** Fim (exclusivo) do valor JSON que começa em `i` — texto já validado. */
function endOfValue(text: string, i: number): number {
  const ch = text[i];
  if (ch === '"') {
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
    return j + 1;
  }
  if (ch === '{' || ch === '[') {
    let depth = 0;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (c === '"') j = endOfValue(text, j) - 1;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) return j + 1;
      }
    }
    return text.length;
  }
  let j = i;
  while (j < text.length && !isJsonSpace(text[j]) && text[j] !== ',' && text[j] !== '}' && text[j] !== ']') j++;
  return j;
}

/** O JSON sem espaço fora das strings — a forma compacta de antes, mas com os números como no arquivo. */
function compactJson(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') {
      const end = endOfValue(raw, i);
      out += raw.slice(i, end);
      i = end - 1;
    } else if (!isJsonSpace(raw[i])) {
      out += raw[i];
    }
  }
  return out;
}

/** Para cada objeto do array (já validado), os pares [chave, texto cru do valor], na ordem do arquivo. */
function rawEntriesOf(text: string): [string, string][][] {
  const items: [string, string][][] = [];
  let i = skipSpace(text, skipSpace(text, 0) + 1); // depois do '['
  while (i < text.length && text[i] !== ']') {
    const entries: [string, string][] = [];
    let j = skipSpace(text, i + 1); // depois do '{'
    while (j < text.length && text[j] !== '}') {
      const keyEnd = endOfValue(text, j);
      const key = JSON.parse(text.slice(j, keyEnd)) as string;
      j = skipSpace(text, skipSpace(text, keyEnd) + 1); // depois do ':'
      const valueEnd = endOfValue(text, j);
      entries.push([key, text.slice(j, valueEnd)]);
      j = skipSpace(text, valueEnd);
      if (text[j] === ',') j = skipSpace(text, j + 1);
    }
    items.push(entries);
    i = skipSpace(text, j + 1);
    if (text[i] === ',') i = skipSpace(text, i + 1);
  }
  return items;
}

/** Variável de ambiente é texto. Objeto vira JSON compacto, pra caber num {{campo}} dentro de um body. */
function cellOf(raw: string): string {
  if (raw.startsWith('"')) return JSON.parse(raw) as string;
  if (raw === 'null') return '';
  if (raw.startsWith('{') || raw.startsWith('[')) return compactJson(raw);
  return raw; // número (como escrito), true, false
}

export function parseJsonRows(text: string): DataParseResult {
  let parsed: unknown;
  // BOM que o Bloco de Notas/Excel gravam no início: o CSV já tirava, o
  // JSON falhava com "Unexpected token" por um caractere invisível.
  const source = text.replace(/^\uFEFF/, '');
  try {
    parsed = JSON.parse(source);
  } catch (e) {
    return { ok: false, error: `Invalid JSON: ${(e as Error).message}` };
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, error: 'Expected an array of objects, one per iteration.' };
  }
  if (parsed.length === 0) return { ok: false, error: 'The array is empty.' };

  for (const [i, item] of parsed.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Item ${i + 1} is not an object.` };
    }
  }

  const columns: string[] = [];
  const rows: Record<string, string>[] = [];
  for (const entries of rawEntriesOf(source)) {
    const row: Record<string, string> = {};
    for (const [key, raw] of entries) {
      if (!columns.includes(key)) columns.push(key);
      // Chave repetida no mesmo objeto: a última vale, como no JSON.parse.
      row[key] = cellOf(raw);
    }
    rows.push(row);
  }

  return { ok: true, data: { columns, rows } };
}

/**
 * Colunas que TODAS as linhas trazem. Num JSON, cada objeto tem as suas
 * chaves: na linha que não traz uma coluna, o valor vem do environment (ou a
 * request sai com {{coluna}} literal) — não dá pra contar com o arquivo.
 */
export function fullColumns(data: DataSet, include: (index: number) => boolean = () => true): string[] {
  const rows = data.rows.filter((_, i) => include(i));
  return data.columns.filter(c => rows.every(r => Object.prototype.hasOwnProperty.call(r, c)));
}

/** 'Row 2 has no "valor"' — uma frase por linha com coluna faltando, até `max`. */
export function describeMissingCells(data: DataSet, max = 3): string | null {
  const lines: string[] = [];
  data.rows.forEach((row, i) => {
    const missing = data.columns.filter(c => !Object.prototype.hasOwnProperty.call(row, c));
    if (missing.length > 0) lines.push(`Row ${i + 1} has no ${missing.map(c => `"${c}"`).join(', ')}`);
  });
  if (lines.length === 0) return null;
  const rest = lines.length - max;
  return lines.slice(0, max).join('. ') + (rest > 0 ? ` — and ${rest} more row${rest === 1 ? '' : 's'}` : '') + '.';
}

export function parseDataFile(text: string, fileName = ''): DataParseResult {
  // Pela extensão quando dá; senão, pelo conteúdo — um arquivo arrastado de
  // outro lugar pode não ter extensão nenhuma.
  const looksJson = /\.json$/i.test(fileName) || /^\s*\[/.test(text.replace(/^﻿/, ''));
  return looksJson ? parseJsonRows(text) : parseCsv(text);
}

/**
 * Como a linha aparece no relatório.
 *
 * O valor da primeira coluna, porque numa planilha de caso de teste ela é o
 * identificador do cenário ("passport válido"). Vazio cai no número, que ao
 * menos localiza a linha no arquivo.
 */
// Quantas linhas têm cada valor da primeira coluna — uma vez por tabela. A
// tela chama rowLabel pra cada passo a cada render (dataMissing); comparar
// cada linha com todas levava 260 ms por render com 2000 linhas.
const countsCache = new WeakMap<Record<string, string>[], { column: string; counts: Map<string, number> }>();
function firstColumnCounts(rows: Record<string, string>[], column: string): Map<string, number> {
  const cached = countsCache.get(rows);
  if (cached && cached.column === column) return cached.counts;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const v = r[column]?.trim();
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  countsCache.set(rows, { column, counts });
  return counts;
}

export function rowLabel(row: Record<string, string>, columns: string[], index: number, rows?: Record<string, string>[]): string {
  const first = columns[0] ? row[columns[0]]?.trim() : '';
  if (!first) return `Row ${index + 1}`;
  // Repetido em outra linha ("negativo" em vários casos): no Copy failures,
  // no JUnit e no HTML os casos não se distinguiam. Vai o número da linha.
  const repeated = !!rows && (firstColumnCounts(rows, columns[0]).get(first) ?? 0) > 1;
  return repeated ? `${first} (row ${index + 1})` : first;
}

/**
 * O rótulo guardado num run ainda é desta linha? Aceita também a forma sem o
 * número (run guardado antes de os repetidos ganharem "(row N)").
 */
export function sameRowLabel(stored: string, row: Record<string, string>, columns: string[], index: number, rows: Record<string, string>[]): boolean {
  return stored === rowLabel(row, columns, index, rows) || stored === rowLabel(row, columns, index);
}

/**
 * Ambiente de uma iteração: a base, com a linha por cima.
 *
 * A linha vence porque é o que distingue este caso dos outros — se o
 * environment já tiver `cpf`, o da tabela é o que vale.
 */
export function envForRow(
  baseEnv: Record<string, string>,
  row: Record<string, string>
): Record<string, string> {
  return { ...baseEnv, ...row };
}
