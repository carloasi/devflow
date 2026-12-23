// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { recordNetlog } from '@/lib/netlogStore';
import { CyberpunkHud } from './CyberpunkHud';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@/components/SkinContext', () => ({ useSkin: () => ({ skinId: 'cyberpunk' }) }));

it('NETLOG conta falhas não vistas, lista as requests e abre a clicada', () => {
  const opened: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(CyberpunkHud, { onOpenRequest: id => opened.push(id) })));
  const badge = () => document.querySelector('.cp-log-badge')?.textContent;
  const toggle = document.querySelector<HTMLButtonElement>('#cyberpunk-hud-toggle')!;

  const sent = { name: 'Token', method: 'POST', url: 'https://api.x.com/api/v1/token?key=abc', timeMs: 12 };
  act(() => {
    recordNetlog({ ...sent, itemId: 'ok', status: '201', failed: false });
    recordNetlog({ ...sent, itemId: 'bad', status: '500', failed: true });
  });
  expect(badge()).toBe('1');

  act(() => toggle.click());
  expect(badge()).toBeUndefined();
  const rows = document.querySelectorAll<HTMLButtonElement>('#cyberpunk-hud-log button');
  expect(rows).toHaveLength(2);
  expect(rows[1].dataset.state).toBe('failed');
  expect(rows[0].querySelector('.cp-log-url')?.textContent).toBe('/api/v1/token');
  expect(document.body.innerHTML).not.toContain('abc');
  act(() => rows[1].click());
  expect(opened).toEqual(['bad']);

  act(() => toggle.click());
  expect(badge()).toBeUndefined();
  act(() => root.unmount());
});
