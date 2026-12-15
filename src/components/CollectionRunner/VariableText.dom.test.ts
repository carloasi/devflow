// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// O popover de verdade usa o EnvironmentContext; aqui só as props importam.
const popovers: any[] = [];
vi.mock('./VariableQuickPopover', () => ({ VariableQuickPopover: (props: any) => { popovers.push(props); return null; } }));

import { replaceTokenAt, VariableText } from './VariableText';

let root: Root;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('trocar a variável pelo chip da URL', () => {
  const url = '{{base}}/orders/{{id}}/items/{{id}}';

  it('troca a ocorrência clicada, não a primeira igual a ela', async () => {
    const onReplaceToken = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(VariableText, { text: url, valueOf: () => 'x', onCommit: () => {}, activeEnvId: 'env', onReplaceToken }));
    });
    const chips = [...container.querySelectorAll<HTMLElement>('span')].filter(s => s.textContent === '{{id}}');
    expect(chips).toHaveLength(2);
    await act(async () => chips[1].click());
    await act(async () => popovers.at(-1).onReplaceWith('itemId'));
    const [token, newKey, offset] = onReplaceToken.mock.calls[0];
    // Antes: a troca ia no primeiro {{id}}.
    expect(replaceTokenAt(url, token, offset, newKey)).toBe('{{base}}/orders/{{id}}/items/{{itemId}}');
  });

  it('se o texto mudou e o token não está mais ali, troca a primeira ocorrência', () => {
    expect(replaceTokenAt('{{a}}/{{b}}', '{{b}}', 0, 'c')).toBe('{{a}}/{{c}}');
  });
});
