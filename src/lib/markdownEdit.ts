// ─────────────────────────────────────────────────────────────────────────
// A formatação do editor de Docs (barra e atalhos), sem depender do Monaco:
// recebe o texto e a seleção (offsets) e devolve UMA troca — o trecho
// [from, to) do texto antigo vira `insert` — e a seleção nova (offsets no
// texto novo). O editor aplica a troca como uma edição só (um Ctrl+Z desfaz).
// ─────────────────────────────────────────────────────────────────────────

export type MdCommand =
  | 'bold' | 'italic' | 'strike' | 'code'
  | 'h1' | 'h2' | 'h3'
  | 'ul' | 'ol' | 'task' | 'quote'
  | 'codeblock' | 'link' | 'table' | 'hr';

export interface Sel {
  start: number;
  end: number;
}

export interface MdEdit {
  from: number;
  to: number;
  insert: string;
  selection: Sel;
}

/** Aplica a troca ao texto (o que o editor faria). */
export function applyMdEdit(text: string, edit: MdEdit): string {
  return text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
}

const WRAP: Partial<Record<MdCommand, { mark: string; placeholder: string }>> = {
  bold: { mark: '**', placeholder: 'bold text' },
  italic: { mark: '_', placeholder: 'italic text' },
  strike: { mark: '~~', placeholder: 'struck text' },
  code: { mark: '`', placeholder: 'code' },
};

function wrap(text: string, sel: Sel, mark: string, placeholder: string): MdEdit {
  const m = mark.length;
  const selected = text.slice(sel.start, sel.end);
  // Já marcado por fora (**|texto|**): tira as marcas.
  if (sel.start >= m && text.slice(sel.start - m, sel.start) === mark && text.slice(sel.end, sel.end + m) === mark) {
    return {
      from: sel.start - m,
      to: sel.end + m,
      insert: selected,
      selection: { start: sel.start - m, end: sel.end - m },
    };
  }
  // A seleção inclui as marcas (|**texto**|): tira também.
  if (selected.length >= 2 * m && selected.startsWith(mark) && selected.endsWith(mark)) {
    const inner = selected.slice(m, selected.length - m);
    return { from: sel.start, to: sel.end, insert: inner, selection: { start: sel.start, end: sel.start + inner.length } };
  }
  // Espaço nas pontas fica de fora (**texto** e não ** texto **).
  const lead = selected.length - selected.trimStart().length;
  const trail = selected.length - selected.trimEnd().length;
  const core = selected.trim() || placeholder;
  const insert = `${selected.slice(0, lead)}${mark}${core}${mark}${selected.trim() ? selected.slice(selected.length - trail) : ''}`;
  const coreStart = sel.start + lead + m;
  return { from: sel.start, to: sel.end, insert, selection: { start: coreStart, end: coreStart + core.length } };
}

/** As linhas inteiras que a seleção toca. */
function lineSpan(text: string, sel: Sel): Sel {
  const start = text.lastIndexOf('\n', sel.start - 1) + 1;
  // Seleção terminando no começo de uma linha (seleção de linhas inteiras) não leva essa linha.
  const endAt = sel.end > sel.start && text[sel.end - 1] === '\n' ? sel.end - 1 : sel.end;
  const nl = text.indexOf('\n', endAt);
  return { start, end: nl === -1 ? text.length : nl };
}

const HEADING = /^(\s{0,3})#{1,6}\s+/;
const PREFIX: Partial<Record<MdCommand, { test: RegExp; strip: RegExp; add: (i: number) => string }>> = {
  ul: { test: /^\s*[-*+]\s+(?!\[[ xX]\])/, strip: /^(\s*)[-*+]\s+/, add: () => '- ' },
  ol: { test: /^\s*\d+[.)]\s+/, strip: /^(\s*)\d+[.)]\s+/, add: i => `${i + 1}. ` },
  task: { test: /^\s*[-*+]\s+\[[ xX]\]\s+/, strip: /^(\s*)[-*+]\s+\[[ xX]\]\s+/, add: () => '- [ ] ' },
  quote: { test: /^\s*>\s?/, strip: /^(\s*)>\s?/, add: () => '> ' },
};
// O que sai da linha antes de pôr outro tipo de lista (trocar "- " por "1. ").
const ANY_LIST = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;

function linePrefix(text: string, sel: Sel, cmd: MdCommand): MdEdit {
  const span = lineSpan(text, sel);
  const lines = text.slice(span.start, span.end).split('\n');
  let out: string[];
  if (cmd === 'h1' || cmd === 'h2' || cmd === 'h3') {
    const hashes = '#'.repeat(Number(cmd[1]));
    const all = lines.every(l => l.startsWith(`${hashes} `));
    out = lines.map(l => {
      const bare = l.replace(HEADING, '$1');
      return all ? bare : `${hashes} ${bare.trimStart()}`;
    });
  } else {
    const p = PREFIX[cmd]!;
    const filled = lines.filter(l => l.trim());
    const all = filled.length > 0 && filled.every(l => p.test.test(l));
    let n = 0;
    out = lines.map(l => {
      if (all) return l.replace(p.strip, '$1');
      if (!l.trim() && lines.length > 1) return l;
      const base = cmd === 'quote' ? l : l.replace(ANY_LIST, '$1');
      const indent = base.match(/^\s*/)![0];
      return `${indent}${p.add(n++)}${base.slice(indent.length)}`;
    });
  }
  const insert = out.join('\n');
  // Uma linha só e cursor parado: o cursor vai pro fim dela (pronto pra escrever).
  const selection =
    lines.length === 1 && sel.start === sel.end
      ? { start: span.start + insert.length, end: span.start + insert.length }
      : { start: span.start, end: span.start + insert.length };
  return { from: span.start, to: span.end, insert, selection };
}

/** Um bloco (tabela, ---, código) em linhas próprias, com linha em branco em volta. */
function block(text: string, sel: Sel, body: string, cursorAt: number, cursorEnd = cursorAt): MdEdit {
  const before = text.slice(0, sel.start);
  const after = text.slice(sel.end);
  const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const insert = `${lead}${body}${trail}`;
  const base = sel.start + lead.length;
  return { from: sel.start, to: sel.end, insert, selection: { start: base + cursorAt, end: base + cursorEnd } };
}

const URL_RE = /^https?:\/\/\S+$/i;

export function applyMarkdownCommand(cmd: MdCommand, text: string, sel: Sel): MdEdit {
  const w = WRAP[cmd];
  if (w) return wrap(text, sel, w.mark, w.placeholder);
  if (cmd in PREFIX || cmd === 'h1' || cmd === 'h2' || cmd === 'h3') return linePrefix(text, sel, cmd);

  const selected = text.slice(sel.start, sel.end);
  switch (cmd) {
    case 'link': {
      if (URL_RE.test(selected.trim())) {
        // Selecionou a URL: o cursor vai pro texto do link.
        const insert = `[](${selected.trim()})`;
        return { from: sel.start, to: sel.end, insert, selection: { start: sel.start + 1, end: sel.start + 1 } };
      }
      const label = selected || 'link text';
      const insert = `[${label}](https://)`;
      // Com texto selecionado, o cursor vai pra URL; sem, o rótulo fica selecionado.
      const selection = selected
        ? { start: sel.start + label.length + 3, end: sel.start + label.length + 11 }
        : { start: sel.start + 1, end: sel.start + 1 + label.length };
      return { from: sel.start, to: sel.end, insert, selection };
    }
    case 'codeblock': {
      const code = selected.replace(/\n$/, '');
      const lang = code ? '' : 'json';
      const body = `\`\`\`${lang}\n${code}\n\`\`\``;
      // Sem código: cursor na linha do meio; com código: o código selecionado.
      const at = 3 + lang.length + 1;
      return block(text, sel, body, at, at + code.length);
    }
    case 'table': {
      const body = '| Field | Type | Description |\n| --- | --- | --- |\n|  |  |  |';
      return block(text, sel, body, 2, 7); // "Field" selecionado
    }
    case 'hr':
      return block(text, sel, '---', 3);
    default:
      return { from: sel.start, to: sel.end, insert: selected, selection: sel };
  }
}

/**
 * Enter numa linha de lista/citação: o que vai no começo da linha nova
 * (`prefix`), ou `exit` quando o item está vazio (Enter de novo sai da lista,
 * como no Postman/Notion/GitHub). `null` = Enter normal.
 *
 * `after`: o resto da linha depois do cursor. Item "vazio" só quando a linha
 * inteira é só o marcador — com o cursor em "- |texto", o Enter cria um item
 * novo (o texto desce com o marcador) em vez de apagar o "- ".
 * `inCode`: o cursor está num bloco ``` — lá "- " e "> " são código (YAML,
 * diff, shell), e o Enter é o normal.
 */
export function continueList(
  beforeCursor: string,
  opts: { after?: string; inCode?: boolean } = {}
): { exit: true } | { prefix: string } | null {
  if (opts.inCode) return null;
  const rest = (opts.after ?? '').trim();
  const r = continueListBefore(beforeCursor);
  if (r && 'exit' in r && rest) return { prefix: listPrefixOf(beforeCursor) };
  return r;
}

/** O marcador da linha, pronto pra linha nova (mesmo número: o item atual "desce"). */
function listPrefixOf(beforeCursor: string): string {
  const m = beforeCursor.match(/^(\s*)(?:([-*+])\s+(\[[ xX]\]\s*)?|(\d+)([.)])\s+|>\s?)/);
  if (!m) return '';
  if (m[2]) return `${m[1]}${m[2]} ${m[3] ? '[ ] ' : ''}`;
  if (m[4]) return `${m[1]}${Number(m[4]) + 1}${m[5]} `;
  return `${m[1]}> `;
}

/** Se o fim de `textAbove` (as linhas antes do cursor) está dentro de um bloco ```/~~~. */
export function insideCodeFence(textAbove: string): boolean {
  let open = false;
  for (const line of textAbove.split(/\r?\n/)) if (/^\s{0,3}(```|~~~)/.test(line)) open = !open;
  return open;
}

function continueListBefore(beforeCursor: string): { exit: true } | { prefix: string } | null {
  let m = beforeCursor.match(/^(\s*)([-*+])\s+\[[ xX]\]\s*(.*)$/);
  if (m) return m[3].trim() ? { prefix: `${m[1]}${m[2]} [ ] ` } : { exit: true };
  m = beforeCursor.match(/^(\s*)([-*+])\s+(.*)$/);
  if (m) return m[3].trim() ? { prefix: `${m[1]}${m[2]} ` } : { exit: true };
  m = beforeCursor.match(/^(\s*)(\d+)([.)])\s+(.*)$/);
  if (m) return m[4].trim() ? { prefix: `${m[1]}${Number(m[2]) + 1}${m[3]} ` } : { exit: true };
  m = beforeCursor.match(/^(\s*)>\s?(.*)$/);
  if (m) return m[2].trim() ? { prefix: `${m[1]}> ` } : { exit: true };
  return null;
}

export function wordCount(text: string): number {
  const words = text.replace(/[#>*_`~|[\]()-]/g, ' ').trim();
  return words ? words.split(/\s+/).length : 0;
}

/** O esqueleto da documentação: seções pra preencher (request ou flow). */
export function docsTemplate(kind: 'request' | 'folder', language: string): string {
  const pt = language === 'pt-BR';
  if (kind === 'folder') {
    return pt
      ? '## Objetivo\n\n\n## Pré-requisitos\n- Environment: \n- Massa de dados: \n\n## Passo a passo\n1. \n\n## Resultado esperado\n\n\n## Como reexecutar / limpar\n'
      : '## Goal\n\n\n## Prerequisites\n- Environment: \n- Test data: \n\n## Steps\n1. \n\n## Expected result\n\n\n## Re-running / cleanup\n';
  }
  return pt
    ? '## Para que serve\n\n\n## Autenticação\n\n\n## Parâmetros\n| Nome | Onde | Obrigatório | Descrição |\n| --- | --- | --- | --- |\n|  |  |  |  |\n\n## Body\n\n\n## Respostas\n| Status | Quando |\n| --- | --- |\n| 200 |  |\n\n## Variáveis gravadas\n\n\n## Depende de\n'
    : '## Purpose\n\n\n## Authentication\n\n\n## Parameters\n| Name | In | Required | Description |\n| --- | --- | --- | --- |\n|  |  |  |  |\n\n## Body\n\n\n## Responses\n| Status | When |\n| --- | --- |\n| 200 |  |\n\n## Variables set\n\n\n## Depends on\n';
}
