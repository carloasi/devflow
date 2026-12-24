// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';

const secrets = vi.hoisted(() => new Set<string>());
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-store', () => ({ LazyStore: class { async clear() {} async save() {} } }));
vi.mock('@/lib/skinImage', () => ({ removeSkinImage: async () => undefined }));
vi.mock('@/lib/secureStorage', () => ({ deleteSecret: async (key: string) => void secrets.delete(key) }));

import { resetAppToFactoryDefaults } from './factoryReset';

it('"Reset everything" leaves no secret in the system vault', async () => {
  for (const key of ['gh_sync_token', 'gh_sync_passphrase', 'claude_api_key', 'devflow_mcp_token', 'devflow_mcp_token_previous']) secrets.add(key);
  await resetAppToFactoryDefaults();
  expect([...secrets]).toEqual([]);
});
