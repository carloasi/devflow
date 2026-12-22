// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Monaco não roda no happy-dom: um textarea no lugar do editor.
vi.mock('next/dynamic', () => ({
  default: () => (props: { value: string; onChange: (v: string) => void }) =>
    React.createElement('textarea', { 'data-testid': 'md-editor', value: props.value, onChange: (e: any) => props.onChange(e.target.value) }),
}));
const openUrl = vi.fn(async () => {});
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

// Environment ativo com baseUrl (links "{{baseUrl}}/…" da doc) e os avisos.
const envMock = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('@/components/EnvironmentContext', () => ({
  useOptionalEnvironment: () => ({ activeEnv: { values: [{ key: 'baseUrl', value: 'https://api.x.com', enabled: true }] } }),
}));
vi.mock('sonner', () => ({ toast: { error: envMock.toastError, success: vi.fn(), info: vi.fn() } }));

// O Claude Code de mentira: cada teste diz o que ele responde.
const ai = vi.hoisted(() => ({ cancelGeneration: vi.fn(), generate: { fn: async (): Promise<string> => '' } }));
vi.mock('@/claude/generateText', async original => {
  const real: any = await original();
  return { ...real, generateWithClaude: vi.fn(() => ai.generate.fn()), cancelGeneration: ai.cancelGeneration };
});

import { RequestDocs } from './RequestDocs';
import { getHistoryKeys } from '@/lib/tabHistoryKeys';

let container: HTMLDivElement;
let root: Root;
let value: string;
const onChange = vi.fn((v: string) => {
  value = v;
  render();
});
const onOpenAiPanel = vi.fn();
const aiPrompt = () => 'PERGUNTA';

function render() {
  act(() => root.render(React.createElement(RequestDocs, { value, onChange, aiPrompt, onOpenAiPanel })));
}
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim().includes(text))!;

beforeEach(() => {
  value = '';
  onChange.mockClear();
  onOpenAiPanel.mockClear();
  ai.cancelGeneration.mockClear();
  openUrl.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('aba Docs', () => {
  it('vazio: "Document this request…" abre a edição', () => {
    render();
    expect(container.textContent).toContain('Document this request…');
    act(() => button('Document this request').click());
    expect(container.querySelector('[data-testid="md-editor"]')).toBeTruthy();
  });

  const type = (text: string) => {
    const editor = container.querySelector<HTMLTextAreaElement>('[data-testid="md-editor"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(editor, text);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('editar grava na aba; Esc fecha o editor GUARDANDO o texto (não perde o que foi escrito)', () => {
    value = 'Original';
    render();
    act(() => button('Edit').click());
    expect(container.textContent).not.toContain('Discard changes');
    type('Novo texto');
    expect(value).toBe('Novo texto');
    expect(container.textContent).toContain('Edited');
    act(() => {
      container.querySelector('[data-testid="md-editor"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(value).toBe('Novo texto');
    expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
  });

  it('depois do Ctrl+S (aba sem alteração pendente) o rodapé não pede mais pra salvar', () => {
    value = 'Original';
    let unsaved = true;
    const renderWith = () => act(() => root.render(React.createElement(RequestDocs, { value, onChange, unsaved })));
    renderWith();
    act(() => button('Edit').click());
    type('Editado');
    renderWith();
    expect(container.textContent).toContain('Edited — Ctrl+S saves the request');
    unsaved = false; // a aba foi salva
    renderWith();
    expect(container.textContent).toContain('Edited — saved');
    expect(container.textContent).not.toContain('Ctrl+S saves the request');
  });

  it('clicar no texto da doc NÃO abre a edição — só o botão Edit', () => {
    value = '## Para que serve\nCria a order.';
    render();
    act(() => { container.querySelector('h2')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    act(() => { container.querySelector('p')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
    act(() => button('Edit').click());
    expect(container.querySelector('[data-testid="md-editor"]')).toBeTruthy();
  });

  it('"Discard changes" volta ao texto de quando a edição começou', () => {
    value = 'Original';
    render();
    act(() => button('Edit').click());
    type('Outro texto');
    act(() => button('Discard changes').click());
    expect(value).toBe('Original');
    expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
  });

  it('barra de formatação, contagem de palavras e os modos Write/Split/Preview', () => {
    value = 'Cria a order';
    render();
    act(() => button('Edit').click());
    expect(container.textContent).toContain('3 words');
    const bold = container.querySelector<HTMLButtonElement>('button[aria-label="Bold"]')!;
    expect(bold.title).toBe('Bold (Ctrl+B)');
    act(() => bold.click());
    expect(value).toBe('Cria a order**bold text**');

    act(() => button('Split').click());
    expect(container.querySelector('strong')?.textContent).toBe('bold text');
    expect(container.querySelector('[data-testid="md-editor"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="docs-preview"]')!.className).not.toContain('rounded-lg');
    act(() => button('Preview').click());
    expect(bold.disabled).toBe(true);
    // Preview sozinho: cartão com borda.
    expect(container.querySelector('[data-testid="docs-preview"]')!.className).toContain('border-pm-border');
    act(() => button('Write').click());
    expect(container.querySelector('strong')).toBeNull();
  });

  it('Split: a divisória redimensiona (arrastar, setas, duplo clique) e o app lembra', () => {
    localStorage.removeItem('devflow_docs_split');
    value = 'Texto';
    render();
    act(() => button('Edit').click());
    act(() => button('Split').click());
    const sep = container.querySelector<HTMLElement>('[role="separator"]')!;
    const editorPane = () => container.querySelector('[data-testid="md-editor"]')!.parentElement as HTMLElement;
    expect(editorPane().style.width).toBe('50%');

    // Arrastar até 30% da largura
    const box = sep.parentElement!;
    box.getBoundingClientRect = () => ({ left: 100, width: 1000, top: 0, height: 500, right: 1100, bottom: 500, x: 100, y: 0, toJSON: () => ({}) });
    act(() => sep.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 600 })));
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400 })));
    act(() => window.dispatchEvent(new MouseEvent('pointerup', {})));
    expect(editorPane().style.width).toBe('30%');
    expect(localStorage.getItem('devflow_docs_split')).toBe('30');

    // Não encolhe além do limite; setas mexem de 5 em 5; duplo clique centraliza
    act(() => window.dispatchEvent(new MouseEvent('pointermove', { clientX: 0 })));
    expect(editorPane().style.width).toBe('30%'); // soltou: não segue mais o mouse
    act(() => sep.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(sep.getAttribute('aria-valuenow')).toBe('25');
    act(() => sep.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(editorPane().style.width).toBe('50%');
    act(() => {
      sep.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 600 }));
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 1090 }));
      window.dispatchEvent(new MouseEvent('pointerup', {}));
    });
    expect(editorPane().style.width).toBe('80%');
  });

  it('vazio: "Start from a template" abre o editor com as seções', () => {
    render();
    act(() => button('Start from a template').click());
    expect(value).toMatch(/^## (Purpose|Para que serve)/);
    expect(container.querySelector('[data-testid="md-editor"]')).toBeTruthy();
  });

  it('leitura: cabeçalho com tamanho da doc, {{variáveis}} em destaque e código com "Copy"', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    value = 'Usa o {{bearerToken}} gerado no passo 01.\n\n```json\n{ "amount": 10 }\n```';
    render();
    expect(container.textContent).toContain('Documentation');
    expect(container.textContent).toMatch(/\d+ words · 1 min read/);
    expect(container.querySelector('[data-doc-var]')?.textContent).toBe('{{bearerToken}}');
    expect(container.textContent).toContain('json');
    const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith('{ "amount": 10 }');
    expect(container.textContent).toContain('Copied');
    // Copiar não abre a edição.
    expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
  });

  it('índice "[Autenticação](#autenticação)" rola até o título (âncoras como no GitHub)', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); } as any;
    try {
      value = '- [Autenticação](#autenticação)\n- [Body](#body)\n\n## Autenticação\nMSAL\n\n## Body\nJSON\n\n## Body\nde novo';
      render();
      expect([...container.querySelectorAll('h2')].map(h => h.id)).toEqual(['doc-autenticação', 'doc-body', 'doc-body-1']);
      const link = [...container.querySelectorAll('a')].find(a => a.textContent === 'Autenticação')!;
      await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      expect(scrolled).toEqual(['doc-autenticação']);
      expect(openUrl).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('doc muda de fora com o editor aberto e sem edição: vira o ponto de partida (Discard não traz a velha de volta)', () => {
    value = 'Doc velha';
    render();
    act(() => button('Edit').click());
    // Um agente (MCP) ou um sync recarrega a aba:
    value = 'Doc do agente';
    render();
    expect(container.textContent).not.toContain('Edited');
    expect(container.textContent).not.toContain('Discard changes');
    type('Doc do agente + minha linha');
    act(() => button('Discard changes').click());
    expect(value).toBe('Doc do agente');
  });

  it('notas de rodapé: o número leva à nota e o ↩ volta', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); } as any;
    try {
      value = 'Usa o token v1[^1].\n\n[^1]: Gerado no passo 01.';
      render();
      const ref = container.querySelector<HTMLAnchorElement>('a[href="#user-content-fn-1"]')!;
      await act(async () => { ref.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      const back = container.querySelector<HTMLAnchorElement>('a[href="#user-content-fnref-1"]')!;
      await act(async () => { back.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      expect(scrolled).toEqual(['user-content-fn-1', 'user-content-fnref-1']);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('vazio: cartão explicando o que documentar', () => {
    render();
    expect(container.textContent).toContain('No documentation yet');
    expect(container.textContent).toContain('It goes with the export and the GitHub sync.');
  });

  it('checklist aparece como caixinhas', () => {
    value = '- [x] token gerado\n- [ ] order criada';
    render();
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect([...boxes].map(b => b.checked)).toEqual([true, false]);
  });

  it('Markdown formatado (título, tabela, código) — sem executar HTML colado', () => {
    value = [
      '## Para que serve',
      'Cria a **order**.',
      '',
      '| Campo | Tipo |',
      '| --- | --- |',
      '| amount | number |',
      '',
      '`{{bearerToken}}`',
      '',
      '<img src=x onerror="alert(1)"><script>alert(2)</script>',
    ].join('\n');
    render();
    expect(container.querySelector('h2')?.textContent).toBe('Para que serve');
    expect(container.querySelector('strong')?.textContent).toBe('order');
    expect(container.querySelector('table td')?.textContent).toBe('amount');
    expect(container.querySelector('code')?.textContent).toBe('{{bearerToken}}');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
  });

  it('link abre no navegador do sistema, não dentro do app', async () => {
    value = '[Swagger](https://api.example.com/docs)';
    render();
    const link = container.querySelector('a')!;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(openUrl).toHaveBeenCalledWith('https://api.example.com/docs');
    // E clicar no link não abre a edição.
    expect(container.querySelector('[data-testid="md-editor"]')).toBeNull();
  });

  it('link com {{variável}} abre com o environment ativo; variável que falta é avisada', async () => {
    value = '[Swagger]({{baseUrl}}/swagger) e [Admin]({{adminUrl}}/x)';
    render();
    const [swagger, admin] = [...container.querySelectorAll('a')];
    await act(async () => { swagger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(openUrl).toHaveBeenCalledWith('https://api.x.com/swagger');
    await act(async () => { admin.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(envMock.toastError).toHaveBeenCalledWith(expect.stringContaining('variables'), { description: '{{adminUrl}}' });
  });

  it('a descrição não entra no Ctrl+Z da aba (o editor tem o próprio)', () => {
    expect(getHistoryKeys({ description: 'x', urlInput: 'y' })).toEqual(['urlInput']);
  });
});

describe('aba Docs: busca dentro da doc (leitura)', () => {
  const search = () => container.querySelector<HTMLInputElement>('input[aria-label="Search in this doc"]');
  const iconButton = (title: string) => container.querySelector<HTMLButtonElement>(`button[title^="${title}"]`)!;

  it('Ctrl+F abre a busca; digitar marca os matches e mostra "1/N"; Esc fecha', () => {
    value = '## Token\nO token vem do passo 01. Token expira em 1h.';
    render();
    expect(search()).toBeNull();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })));
    const input = search()!;
    expect(input).toBeTruthy();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(input, 'token'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('1/3'); // Token (h2) + token + Token
    expect(container.querySelectorAll('mark[data-doc-search-match]').length).toBe(3);

    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(search()).toBeNull();
    expect(container.querySelector('mark[data-doc-search-match]')).toBeNull();
  });

  it('Enter/Shift+Enter e as setas avançam e voltam entre os matches, dando a volta', () => {
    value = 'ab ab ab';
    render();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })));
    const input = search()!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(input, 'ab'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('1/3');

    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(container.textContent).toContain('2/3');
    act(() => iconButton('Previous match').click());
    expect(container.textContent).toContain('1/3');
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })));
    expect(container.textContent).toContain('3/3'); // deu a volta pro último
  });

  it('sem match mostra "0/0"; clicar no botão de busca também abre', () => {
    value = 'Texto qualquer';
    render();
    act(() => iconButton('Search in this doc').click());
    const input = search()!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(input, 'xyz'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('0/0');
    expect(container.querySelector('mark[data-doc-search-match]')).toBeNull();
  });

  it('não diferencia maiúsculas/minúsculas', () => {
    value = 'O Token e o token são a mesma coisa.';
    render();
    act(() => iconButton('Search in this doc').click());
    const input = search()!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(input, 'TOKEN'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.querySelectorAll('mark[data-doc-search-match]').length).toBe(2);
  });

  it('editando, Ctrl+F não abre a busca da doc (o Monaco tem a própria)', () => {
    value = 'Token aqui';
    render();
    act(() => button('Edit').click());
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })));
    expect(search()).toBeNull();
  });
});

describe('Write with AI (Claude Code direto na aba)', () => {
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };

  it('gera um rascunho; nada muda até Inserir', async () => {
    ai.generate.fn = async () => '```markdown\n## Para que serve\nCria a order.\n```';
    render();
    await act(async () => button('Write with AI').click());
    await settle();
    expect(container.textContent).toContain('Draft from Claude');
    expect(container.querySelector('h2')?.textContent).toBe('Para que serve'); // a cerca ```markdown sai
    expect(onChange).not.toHaveBeenCalled();
    act(() => button('Insert').click());
    expect(value).toBe('## Para que serve\nCria a order.');
  });

  it('com docs: Append junta no fim, Replace troca, Discard descarta', async () => {
    ai.generate.fn = async () => 'Novo trecho';
    value = 'Atual';
    render();
    await act(async () => button('AI').click());
    await settle();
    act(() => button('Append').click());
    expect(value).toBe('Atual\n\nNovo trecho');
    await act(async () => button('AI').click());
    await settle();
    act(() => button('Discard').click());
    expect(value).toBe('Atual\n\nNovo trecho');
  });

  it('sem o Claude Code: avisa e oferece abrir no painel com a mesma pergunta', async () => {
    ai.generate.fn = async () => { throw 'Could not start the claude CLI: program not found'; };
    render();
    await act(async () => button('Write with AI').click());
    await settle();
    expect(container.textContent).toContain('Claude Code was not found');
    act(() => button('Open in the Claude panel').click());
    expect(onOpenAiPanel).toHaveBeenCalledWith('PERGUNTA');
  });

  it('resposta vazia vira erro — nunca um rascunho vazio que o Replace usaria pra apagar a doc', async () => {
    ai.generate.fn = async () => '  \n```markdown\n\n```\n';
    value = 'Doc atual';
    render();
    await act(async () => button('AI').click());
    await settle();
    expect(container.textContent).toContain('Claude returned an empty answer');
    expect(container.textContent).not.toContain('Replace');
    expect(value).toBe('Doc atual');
  });

  it('sair da aba Docs no meio da geração cancela o Claude', async () => {
    ai.generate.fn = () => new Promise(() => {});
    render();
    await act(async () => button('Write with AI').click());
    act(() => root.render(React.createElement('div')));
    expect(ai.cancelGeneration).toHaveBeenCalledTimes(1);
  });

  it('Cancel encerra a geração', async () => {
    ai.generate.fn = () => new Promise(() => {});
    render();
    await act(async () => button('Write with AI').click());
    expect(container.textContent).toContain('Claude is writing');
    act(() => button('Cancel').click());
    expect(ai.cancelGeneration).toHaveBeenCalled();
    expect(container.textContent).not.toContain('Claude is writing');
  });
});
