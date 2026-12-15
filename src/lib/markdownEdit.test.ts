import { describe, expect, it } from 'vitest';
import { applyMarkdownCommand, applyMdEdit, continueList, docsTemplate, insideCodeFence, wordCount, type MdCommand } from './markdownEdit';

// "|" marca a seleção: "a|b|c" = "b" selecionado; "ab|c" = cursor depois do b.
function parse(s: string) {
  const first = s.indexOf('|');
  const second = s.indexOf('|', first + 1);
  const text = s.replace(/\|/g, '');
  return second === -1 ? { text, sel: { start: first, end: first } } : { text, sel: { start: first, end: second - 1 } };
}
function run(cmd: MdCommand, s: string) {
  const { text, sel } = parse(s);
  const edit = applyMarkdownCommand(cmd, text, sel);
  const out = applyMdEdit(text, edit);
  const { start, end } = edit.selection;
  return start === end ? out.slice(0, start) + '|' + out.slice(start) : out.slice(0, start) + '|' + out.slice(start, end) + '|' + out.slice(end);
}

describe('formatação do editor de Docs', () => {
  it('negrito/itálico/código: envolve, e de novo tira', () => {
    expect(run('bold', 'cria a |order| agora')).toBe('cria a **|order|** agora');
    expect(run('bold', 'cria a **|order|** agora')).toBe('cria a |order| agora');
    expect(run('bold', 'cria a |**order**| agora')).toBe('cria a |order| agora');
    expect(run('italic', 'x |y| z')).toBe('x _|y|_ z');
    expect(run('code', '|{{token}}|')).toBe('`|{{token}}|`');
    expect(run('strike', '|velho|')).toBe('~~|velho|~~');
  });

  it('sem seleção entra um texto de exemplo, já selecionado pra digitar por cima', () => {
    expect(run('bold', 'a |')).toBe('a **|bold text|**');
  });

  it('espaço nas pontas da seleção fica fora das marcas', () => {
    expect(run('bold', 'a| order |b')).toBe('a **|order|** b');
  });

  it('título troca de nível e, repetido, sai', () => {
    expect(run('h2', 'Para que |serve')).toBe('## Para que serve|');
    expect(run('h3', '## Para que |serve')).toBe('### Para que serve|');
    expect(run('h2', '## Para que |serve')).toBe('Para que serve|');
  });

  it('listas em várias linhas: numera, troca de tipo e tira', () => {
    expect(run('ol', '|a\nb\nc|')).toBe('|1. a\n2. b\n3. c|');
    expect(run('ul', '|1. a\n2. b|')).toBe('|- a\n- b|');
    expect(run('ul', '|- a\n- b|')).toBe('|a\nb|');
    expect(run('task', 'fazer |isso')).toBe('- [ ] fazer isso|');
    expect(run('ul', '- [ ] fazer |isso')).toBe('- fazer isso|');
    expect(run('quote', '|nota|')).toBe('|> nota|');
  });

  it('link: com texto vai pra URL; com URL vai pro texto', () => {
    expect(run('link', 'veja o |Swagger|')).toBe('veja o [Swagger](|https://|)');
    expect(run('link', '|https://api.x.com/docs|')).toBe('[|](https://api.x.com/docs)');
    expect(run('link', '|')).toBe('[|link text|](https://)');
  });

  it('blocos (código, tabela, ---) ficam em linhas próprias', () => {
    expect(run('codeblock', 'texto|')).toBe('texto\n\n```json\n|\n```\n');
    const edit = applyMarkdownCommand('table', 'a\nb', { start: 1, end: 1 });
    const out = applyMdEdit('a\nb', edit);
    expect(out).toBe('a\n\n| Field | Type | Description |\n| --- | --- | --- |\n|  |  |  |\n\nb');
    expect(out.slice(edit.selection.start, edit.selection.end)).toBe('Field');
    expect(run('hr', '|')).toBe('---|\n');
  });
});

describe('Enter numa lista', () => {
  it('continua a lista e numera o próximo', () => {
    expect(continueList('- item')).toEqual({ prefix: '- ' });
    expect(continueList('  * item')).toEqual({ prefix: '  * ' });
    expect(continueList('3. item')).toEqual({ prefix: '4. ' });
    expect(continueList('- [x] feito')).toEqual({ prefix: '- [ ] ' });
    expect(continueList('> nota')).toEqual({ prefix: '> ' });
  });

  it('cursor logo depois do marcador ("- |texto"): cria item novo, não apaga o marcador', () => {
    expect(continueList('- ', { after: 'texto' })).toEqual({ prefix: '- ' });
    expect(continueList('2. ', { after: 'texto' })).toEqual({ prefix: '3. ' });
    expect(continueList('- [ ] ', { after: 'tarefa' })).toEqual({ prefix: '- [ ] ' });
    expect(continueList('- ', { after: '   ' })).toEqual({ exit: true });
  });

  it('dentro de bloco ``` o Enter é o normal', () => {
    expect(continueList('- name: x', { inCode: insideCodeFence('```yaml\nitems:\n') })).toBeNull();
    expect(insideCodeFence('```yaml\n- a\n```\n')).toBe(false);
    expect(insideCodeFence('texto\n~~~\n')).toBe(true);
    expect(continueList('- item', { inCode: insideCodeFence('```\nx\n```\n') })).toEqual({ prefix: '- ' });
  });

  it('item vazio sai da lista; texto comum é Enter normal', () => {
    expect(continueList('- ')).toEqual({ exit: true });
    expect(continueList('2. ')).toEqual({ exit: true });
    expect(continueList('- [ ] ')).toEqual({ exit: true });
    expect(continueList('texto')).toBeNull();
    expect(continueList('**negrito**')).toBeNull();
    expect(continueList('---')).toBeNull();
  });
});

describe('contagem e esqueleto', () => {
  it('conta palavras sem a marcação', () => {
    expect(wordCount('## Para que serve\n- **cria** a order')).toBe(6);
    expect(wordCount('  ')).toBe(0);
  });

  it('esqueleto da request e do flow no idioma do app', () => {
    expect(docsTemplate('request', 'pt-BR')).toMatch(/^## Para que serve/);
    expect(docsTemplate('request', 'en')).toContain('## Responses');
    expect(docsTemplate('folder', 'pt-BR')).toContain('## Passo a passo');
  });
});
