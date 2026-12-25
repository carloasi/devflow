// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SyncOverview, SyncItem } from '@/lib/sync/syncOverview';
import { closeSyncCenter, openSyncCenter, SyncSetupError, type SyncActionResult } from '@/lib/sync/syncCenterStore';

// Testes de TELA da Central de Sincronização: ela abre, mostra o que vem e o
// que vai, e os botões de cada linha chamam a ação certa, com o escopo do
// item — o que até aqui só era conferido à mão no app.

import { SyncCenter } from './SyncCenter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, path: string[], over: Partial<SyncItem> = {}): SyncItem => ({
  id,
  path,
  change: 'changed',
  conflict: false,
  fields: [],
  rootId: 'c1',
  existsHere: true,
  kind: 'request',
  ...over,
});

const overview = (over: Partial<SyncOverview> = {}): SyncOverview => ({
  incoming: [item('a', ['API', 'Login'])],
  outgoing: [item('b', ['API', 'Checkout'])],
  conflicts: [],
  envIncoming: [],
  envOutgoing: [],
  envKeptMine: [],
  envSessionTokens: [],
  envValues: {},
  markers: { added: [], changed: [], removed: [] },
  ...over,
});

let container: HTMLDivElement;
let root: Root;
const done: SyncActionResult = { result: 'done', messages: [{ type: 'success', message: 'Done.' }] };
let props: {
  workspace: string;
  loadOverview: ReturnType<typeof vi.fn>;
  lastChangeOf: ReturnType<typeof vi.fn>;
  runAction: ReturnType<typeof vi.fn>;
  discard: ReturnType<typeof vi.fn>;
  discardAll: ReturnType<typeof vi.fn>;
  openItem: ReturnType<typeof vi.fn>;
  openSettings: ReturnType<typeof vi.fn>;
};

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

async function mount(tab?: 'incoming' | 'outgoing') {
  await act(async () => {
    root.render(React.createElement(SyncCenter, props));
  });
  await act(async () => {
    openSyncCenter(tab ? { tab } : {});
  });
  await flush();
}

const byTitle = (title: string) => [...document.querySelectorAll<HTMLButtonElement>(`button[title="${title}"]`)];
const text = () => document.body.textContent ?? '';

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  props = {
    workspace: 'W',
    loadOverview: vi.fn(async () => overview()),
    lastChangeOf: vi.fn(async () => ({ authorName: 'Bia', date: new Date().toISOString() })),
    runAction: vi.fn(async () => done),
    discard: vi.fn(async () => done),
    discardAll: vi.fn(async () => done),
    openItem: vi.fn(),
    openSettings: vi.fn(),
  };
});

afterEach(async () => {
  await act(async () => {
    closeSyncCenter();
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = '';
});

describe('Sync Center', () => {
  it('opens and reads GitHub once, showing what is coming in', async () => {
    await mount('incoming');
    expect(props.loadOverview).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Login');
  });

  it('refreshing asks again who changed it last', async () => {
    await mount('incoming');
    expect(text()).toContain('Bia');
    props.lastChangeOf.mockImplementation(async () => ({ authorName: 'Caio', date: new Date().toISOString() }));
    await click(document.querySelector<HTMLElement>('button[title="Refresh"], button[aria-label="Refresh"]')!);
    expect(props.loadOverview).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Caio');
    expect(text()).not.toContain('Bia');
  });

  it('"Receive only this" on a row receives that item only', async () => {
    await mount('incoming');
    const [receive] = byTitle('Bring only this item from GitHub — the rest stays as it is');
    expect(receive).toBeTruthy();
    await click(receive);
    expect(props.runAction).toHaveBeenCalledTimes(1);
    const [action, scope] = props.runAction.mock.calls[0];
    expect(action).toBe('receive');
    expect(scope).toMatchObject({ itemId: 'a' });
  });

  it('"Send only this" on a row sends that item only', async () => {
    await mount('outgoing');
    expect(text()).toContain('Checkout');
    const [send] = byTitle('Send only this item');
    expect(send).toBeTruthy();
    await click(send);
    const [action, scope] = props.runAction.mock.calls[0];
    expect(action).toBe('send');
    expect(scope).toMatchObject({ itemId: 'b' });
  });

  it('while an action runs, the row buttons are disabled (no second action on top)', async () => {
    let finish: (r: SyncActionResult) => void = () => undefined;
    props.runAction = vi.fn(() => new Promise<SyncActionResult>(resolve => (finish = resolve)));
    await mount('outgoing');
    const [send] = byTitle('Send only this item');
    await click(send);
    expect(byTitle('Send only this item').every(b => b.disabled)).toBe(true);
    await act(async () => finish(done));
    await flush();
  });

  it('"Discard all" asks first, says what is lost, and only then discards', async () => {
    const all = 'Discard every unsent change: the whole workspace becomes like GitHub — nothing is sent';
    const dialogButton = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(b => b.textContent?.trim() === label)!;
    props.loadOverview = vi.fn(async () =>
      overview({ outgoing: [item('b', ['API', 'Checkout']), item('n', ['API', 'New'], { change: 'new', kind: 'folder', insideRequests: 3 })] })
    );
    await mount('outgoing');
    await click(byTitle(all)[0]);
    expect(text()).toContain('3 item(s) created here will be deleted');
    expect(text()).toContain('1 change(s) waiting to be received come in too');
    await click(dialogButton('Cancel'));
    expect(props.discardAll).not.toHaveBeenCalled();
    await click(byTitle(all)[0]);
    await click(dialogButton('Discard all'));
    expect(props.discardAll).toHaveBeenCalledTimes(1);
    expect(props.runAction).not.toHaveBeenCalled();
  });

  it('"Discard all" is off with nothing of yours to discard', async () => {
    props.loadOverview = vi.fn(async () => overview({ outgoing: [] }));
    await mount('incoming');
    expect(byTitle('Discard every unsent change: the whole workspace becomes like GitHub — nothing is sent')[0].disabled).toBe(true);
  });

  it('a failed read shows the error instead of "nothing to do"', async () => {
    props.loadOverview = vi.fn(async () => {
      throw new Error('Could not read GitHub.');
    });
    await mount();
    expect(text()).toContain('Could not read GitHub.');
  });
});

describe('Sync Center: "Undo" na visão lado a lado', () => {
  it('um item apagado aqui volta: Undo confirma e descarta a mudança daquele item', async () => {
    props.loadOverview = vi.fn(async () =>
      overview({
        incoming: [],
        outgoing: [
          item('d', ['API', '05- Exemplo erro'], {
            change: 'deleted',
            existsHere: false,
            fields: [{ field: 'content', before: 'GET {{base}}/x', after: '', base: null } as never],
          }),
        ],
      })
    );
    await mount('outgoing');
    // A Central abre direto na visão lado a lado.
    const [undo] = byTitle(
      'Undo this change here: the item goes back to the GitHub version (a deleted item comes back) — nothing is sent'
    );
    expect(undo).toBeTruthy();
    expect(undo.textContent).toContain('Undo');
    await click(undo);
    expect(text()).toContain('"05- Exemplo erro" comes back, with the GitHub content.');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Discard')!;
    await click(confirm);
    expect(props.discard).toHaveBeenCalledWith({ itemId: 'd', label: '05- Exemplo erro' });
  });
});

describe('Sync Center: visão lado a lado', () => {
  const changed = (id: string, name: string) =>
    item(id, ['API', name], { fields: [{ field: 'url', before: 'a', after: 'b', base: null } as never] });

  it('says what else the tab has (environments), and "Back to the list" shows it', async () => {
    props.loadOverview = vi.fn(async () => overview({ outgoing: [changed('b', 'Checkout')], envOutgoing: ['Dev › baseUrl'] }));
    await mount('outgoing');
    expect(text()).toContain('Also in this tab: 1 environment variable(s).');
    await click([...document.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.textContent === 'Back to the list').at(-1)!);
    expect(text()).toContain('baseUrl');
  });

  it('a refresh that fails shows the error over the old list', async () => {
    props.loadOverview = vi.fn(async () => overview({ incoming: [changed('a', 'Login')] }));
    await mount('incoming');
    props.loadOverview.mockRejectedValue(new Error('OFFLINE'));
    await click(document.querySelector<HTMLElement>('button[aria-label="Refresh"]')!);
    expect(text()).toContain('OFFLINE');
    expect(text()).toContain('Login');
  });

  it('in the discard confirmation, Ctrl+Enter sends nothing; a discard that fails says why', async () => {
    props.loadOverview = vi.fn(async () => overview({ outgoing: [changed('b', 'Checkout')] }));
    props.discard = vi.fn(async () => {
      throw new Error('DISK FULL');
    });
    await mount('outgoing');
    const press = (el: Element) =>
      act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    await click([...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Undo')!);
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')];
    await press(buttons[0]);
    expect(props.runAction).not.toHaveBeenCalled();
    await click(buttons.at(-1)!);
    expect(text()).toContain('DISK FULL');
    // Na própria Central o atalho continua valendo.
    await press(document.querySelector('button[aria-label="Refresh"]')!);
    expect(props.runAction).toHaveBeenCalledWith('all', undefined, expect.anything());
  });
});

describe('Sync Center — settings, selection and commit message', () => {
  const byText = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label);
  const box = (name: string) => document.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label='Select "${name}" to send']`);
  const list = () =>
    overview({
      incoming: [],
      outgoing: [
        item('f', ['API', 'Orders'], { kind: 'folder' }),
        item('g', ['API', 'Orders', 'Cart']),
        // Uma request com o nome da pasta não leva o que é da pasta.
        item('r', ['API', 'Orders']),
        item('b', ['API', 'Checkout']),
        item('d', ['API', 'Gone'], { change: 'deleted' }),
      ],
      envOutgoing: ['Dev › url', 'Dev › user'],
    });

  it('an error fixed in the settings offers to open them; any other does not', async () => {
    props.loadOverview = vi.fn(async () => {
      throw new SyncSetupError('NO TOKEN');
    });
    await mount('incoming');
    expect(text()).toContain('NO TOKEN');
    await click(byText('Open settings')!);
    expect(props.openSettings).toHaveBeenCalledTimes(1);
    props.loadOverview.mockRejectedValue(new Error('OFFLINE'));
    await click(document.querySelector<HTMLElement>('button[aria-label="Refresh"]')!);
    expect(text()).toContain('OFFLINE');
    expect(byText('Open settings')).toBeUndefined();
  });

  it('sends only what was selected, with the message written, and then clears both', async () => {
    props.loadOverview = vi.fn(async () => list());
    await mount('outgoing');
    expect(box('Gone')!.disabled).toBe(true);
    await click(box('Orders')!);
    // Vai junto com a pasta: marcado e travado.
    expect([box('Cart')!.checked, box('Cart')!.disabled]).toEqual([true, true]);
    await click(box('Dev')!);
    const [folder, request] = document.querySelectorAll<HTMLInputElement>(`input[aria-label='Select "Orders" to send']`);
    await click(folder);
    await click(request);
    expect(box('Cart')!.checked).toBe(false);
    await click(request);
    await click(folder);

    const message = document.querySelector<HTMLInputElement>('input[maxlength="200"]')!;
    expect(message.placeholder).toBe('Orders changed, Cart changed, environment Dev changed');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(message, 'Orders v2');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byText('Send 3 selected')!);
    expect(props.runAction).toHaveBeenCalledWith(
      'send',
      { picks: [{ rootId: 'c1', itemId: 'f' }, { rootId: 'c1', itemId: 'g' }], environmentNames: ['Dev'] },
      expect.objectContaining({ message: 'Orders v2' })
    );
    expect(byText('Send 3 selected')).toBeUndefined();
    expect(document.querySelector<HTMLInputElement>('input[maxlength="200"]')!.value).toBe('');
  });

  it('a send that failed keeps the selection', async () => {
    props.loadOverview = vi.fn(async () => list());
    props.runAction = vi.fn(async (): Promise<SyncActionResult> => ({ result: 'failed', messages: [{ type: 'error', message: 'NOPE' }] }));
    await mount('outgoing');
    await click(box('Checkout')!);
    await click(byText('Send 1 selected')!);
    expect(text()).toContain('NOPE');
    expect(box('Checkout')!.checked).toBe(true);
  });
});

describe('Sync Center — what a push takes', () => {
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label)!;
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(b => [b.checked, b.disabled]);

  it('an environment deleted here cannot be picked', async () => {
    props.loadOverview = vi.fn(async () =>
      overview({ incoming: [], outgoing: [], envOutgoing: ['QA', 'New'], envValues: { QA: { remote: 'a = 1' }, New: { local: 'a = 1' } } })
    );
    await mount('outgoing');
    expect(boxes()).toEqual([[false, true], [false, false]]);
  });

  it('a picked request takes its example', async () => {
    props.loadOverview = vi.fn(async () =>
      overview({ incoming: [], outgoing: [item('r', ['API', 'R']), item('x', ['API', 'R', 'X'], { kind: 'example' })] })
    );
    await mount('outgoing');
    await click(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(boxes()).toEqual([[true, false], [true, true]]);
  });

  it('a change only in the markers is listed and can be sent', async () => {
    props.loadOverview = vi.fn(async () =>
      overview({ incoming: [], outgoing: [], markersOutgoing: { added: ['Urgente'], changed: [], removed: [] } })
    );
    await mount('outgoing');
    expect(text()).toContain('Urgente');
    expect(button('Send only').disabled).toBe(false);
  });
});
