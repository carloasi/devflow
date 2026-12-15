// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { buildFlowData } from './buildFlowHtml';

// O runner HTML exportado de verdade (public/runtime/flow-runner.js) num DOM:
// os links da doc não podem tirar o runner da tela.

const runner = readFileSync(resolve(__dirname, '../../../public/runtime/flow-runner.js'), 'utf8');

const flowOf = (description: string) =>
  buildFlowData(
    {
      id: 'f', name: 'Flow 05', type: 'folder', description,
      item: [{ id: 'r', name: 'Order', type: 'request', method: 'GET', request: { url: '{{baseUrl}}/x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '' } }],
    } as unknown as CollectionItem,
    { path: ['Grupos', 'Flow 05'], environments: [{ name: 'dev', envMap: { baseUrl: 'https://api.x.com' } }] }
  );

function boot(description: string) {
  document.body.innerHTML = '<div id="app"></div>';
  const data = document.createElement('script');
  data.id = 'flow-data';
  data.type = 'application/json';
  data.textContent = JSON.stringify({ ...flowOf(description), runtime: { bootstrap: '', moment: '' } });
  document.body.appendChild(data);
  new Function(runner)();
}

const click = (a: Element) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  a.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  localStorage.clear();
});

describe('runner exportado: links da doc', () => {
  it('link externo abre numa aba nova (o runner fica)', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    boot('[Site](https://x.com/docs)');
    const event = click(document.querySelector('.doc-md a')!);
    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://x.com/docs', '_blank', 'noopener');
    open.mockRestore();
  });

  it('link com {{variável}} usa o environment escolhido; variável que falta é avisada', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    boot('[Swagger]({{baseUrl}}/swagger) [Admin]({{adminUrl}}/x)');
    const [swagger, admin] = [...document.querySelectorAll('.doc-md a')];
    click(swagger);
    expect(open).toHaveBeenCalledWith('https://api.x.com/swagger', '_blank', 'noopener');
    click(admin);
    expect(open).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toContain('{{adminUrl}}');
    open.mockRestore();
    alert.mockRestore();
  });

  it('índice "#seção" rola até o título daquela doc', () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); } as never;
    try {
      boot('- [Autenticação](#autenticação)\n\n## Autenticação\nMSAL');
      expect(document.querySelector('.doc-md h2')!.id).toBe('doc-autenticação');
      click(document.querySelector('.doc-md a')!);
      expect(scrolled).toEqual(['doc-autenticação']);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
