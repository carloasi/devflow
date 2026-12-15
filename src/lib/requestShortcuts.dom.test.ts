// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { isRequestShortcut, undoShortcut } from './requestShortcuts';

afterEach(() => { document.body.innerHTML = ''; });
const mount = (html: string) => {
  document.body.innerHTML = html;
  return document.querySelector('#t') as HTMLElement;
};

/** Tecla em `el`, perguntada onde o AppLayout pergunta: na janela. */
const fire = (el: HTMLElement): boolean => {
  let answer: boolean | undefined;
  window.addEventListener('keydown', e => { answer = isRequestShortcut(e); }, { once: true });
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  return answer!;
};

describe('isRequestShortcut', () => {
  it('campo e editor dentro da request: vale', () => {
    expect(fire(mount('<div data-request-area><input id="t"></div>'))).toBe(true);
    expect(fire(mount('<div data-request-area><div class="monaco-editor"><textarea id="t"></textarea></div></div>'))).toBe(true);
  });
  it('sem foco, ou numa linha da árvore: vale (abrir pela árvore e enviar)', () => {
    expect(fire(document.body)).toBe(true);
    expect(fire(mount('<div role="tree" tabindex="0" id="t"></div>'))).toBe(true);
  });
  it('Runner (diálogo) e menu da árvore: não vale', () => {
    expect(fire(mount('<div data-request-area></div><div role="dialog" id="t"></div>'))).toBe(false);
    expect(fire(mount('<div role="dialog"><button id="t"></button></div>'))).toBe(false);
    expect(fire(mount('<div role="menu"><textarea id="t"></textarea></div>'))).toBe(false);
  });
  it('botão do Runner que sai da tela ao ser acionado: não vale', () => {
    const button = mount('<div role="dialog"><button id="t"></button></div>');
    button.addEventListener('keydown', () => button.remove());
    expect(fire(button)).toBe(false);
  });
  it('campo fora da request (busca da árvore): não vale', () => {
    expect(fire(mount('<input id="t">'))).toBe(false);
    expect(fire(mount('<div contenteditable="true"><b id="t"></b></div>'))).toBe(false);
  });
  it('painel lateral não modal: botão vale, campo não', () => {
    expect(fire(mount('<div role="dialog" aria-modal="false"><button id="t"></button></div>'))).toBe(true);
    expect(fire(mount('<div role="dialog" aria-modal="false"><textarea id="t"></textarea></div>'))).toBe(false);
  });
  it('tela que cobre o app aberta: não vale nem com o foco na request', () => {
    expect(fire(mount('<div data-request-area><input id="t"></div><div data-blocking-overlay></div>'))).toBe(false);
  });
});

describe('undoShortcut', () => {
  const k = (key: string, o: Partial<KeyboardEvent> = {}) =>
    undoShortcut({ key, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...o });
  it('Ctrl+Z desfaz; Ctrl+Shift+Z e Ctrl+Y refazem', () => {
    expect(k('z')).toBe('undo');
    expect(k('Z', { shiftKey: true })).toBe('redo');
    expect(k('y')).toBe('redo');
    expect(k('z', { ctrlKey: false, metaKey: true })).toBe('undo');
  });
  it('outras combinações não', () => {
    expect(k('z', { altKey: true })).toBeNull();
    expect(k('z', { ctrlKey: false })).toBeNull();
    expect(k('y', { ctrlKey: false, metaKey: true })).toBeNull();
    expect(k('a')).toBeNull();
  });
});
