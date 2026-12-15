import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-store', () => ({ LazyStore: class { async get() {} async set() {} async save() {} async entries() { return []; } async delete() {} } }));

import { ApiResponse } from '@/app/types/DataResponse';
import { responseText } from '@/lib/responseText';
import { getResponseHistory, pushResponseHistory, toApiResponse } from './responseHistoryStore';

const push = (id: string, body: string) => {
  pushResponseHistory(id, new ApiResponse({ status: 200, body, headers: {}, is_binary: false } as never));
  return getResponseHistory(id)[0];
};

describe('histórico de respostas — texto original', () => {
  it('número grande volta igual', () => {
    expect(responseText(toApiResponse(push('a', '{"id":98765432109876543210}')))).toBe('{\n  "id": 98765432109876543210\n}');
  });
  it('só guarda o texto quando ele faz diferença', () => {
    expect(push('b', '{"id":1}')).not.toHaveProperty('rawBody');
    expect(push('c', 'texto')).not.toHaveProperty('rawBody');
  });
  it('resposta grande demais não leva o texto junto', () => {
    expect(push('d', `{"id":98765432109876543210,"x":"${'a'.repeat(300_000)}"}`)).not.toHaveProperty('rawBody');
  });
});
