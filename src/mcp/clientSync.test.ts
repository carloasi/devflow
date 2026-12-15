import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clientSyncFailures, forgetSynced, needsSync, rememberSynced, syncClientsIfNeeded, syncedClients, tokenFingerprint } from './clientSync';
import { EMPTY_CONNECTIONS, mcpConnectionsReducer } from './mcpConnections';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});

describe('clientes mantidos em dia', () => {
  it('sem cliente conectado pelo botão, nada é regravado', async () => {
    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => {}) };
    expect(await syncClientsIfNeeded(37650, 'tok', writers)).toBeNull();
    expect(writers.azul).not.toHaveBeenCalled();
  });

  it('conectado: só regrava quando a porta ou o token mudam — e o token não vai pro storage', async () => {
    await rememberSynced('azul', 37650, 'tok1');
    expect(syncedClients()).toEqual(['azul']);
    expect(JSON.stringify([...Array(5)].map((_, i) => localStorage.getItem(['devflow_mcp_last_synced', 'devflow_mcp_synced_clients'][i] ?? '')))).not.toContain('tok1');

    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => {}) };
    expect(await syncClientsIfNeeded(37650, 'tok1', writers)).toBeNull();
    const result = await syncClientsIfNeeded(37650, 'tok2', writers);
    expect(result).toEqual({ updated: ['azul'], failed: [] });
    expect(writers.azul).toHaveBeenCalledWith(37650, 'tok2');
    expect(await syncClientsIfNeeded(37650, 'tok2', writers)).toBeNull();
  });

  it('falha num cliente fica registrada e tenta de novo na próxima', async () => {
    await rememberSynced('claude', 37650, 'a');
    await rememberSynced('azul', 37650, 'a');
    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => { throw new Error('sem permissão'); }) };
    const result = await syncClientsIfNeeded(37651, 'a', writers);
    expect(result).toEqual({ updated: ['claude'], failed: [{ client: 'azul', error: 'sem permissão' }] });
    expect(needsSync({ port: 37650, fingerprint: await tokenFingerprint('a') }, 37651, await tokenFingerprint('a'), ['azul'])).toBe(true);
  });
});

describe('desconectar um cliente', () => {
  it('ele não é registrado de novo quando o token muda; o outro continua em dia', async () => {
    await rememberSynced('claude', 37650, 'tokenantigo');
    await rememberSynced('azul', 37650, 'tokenantigo');
    forgetSynced('claude');
    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => {}) };
    await syncClientsIfNeeded(37650, 'tokennovo', writers);
    expect(writers.claude).not.toHaveBeenCalled();
    expect(writers.azul).toHaveBeenCalledTimes(1);
  });
});

describe('nome do cliente', () => {
  it('o Azul EngAI aparece pelo nome, pela marca que o DevFlow grava no .mcp.json dele', () => {
    const s = mcpConnectionsReducer(EMPTY_CONNECTIONS, {
      type: 'request',
      meta: { sessionId: 'a', clientTag: 'azul-engai', userAgent: 'claude-code/2.1' },
      method: 'initialize',
      clientInfo: { name: 'claude-code' },
      at: 1,
    });
    expect(s.sessions[0].clientName).toBe('Azul EngAI');
  });
});

describe('sincronização por cliente', () => {
  it('cliente que falhou é tentado de novo mesmo depois de outro ser conectado pelo botão', async () => {
    await rememberSynced('claude', 37650, 'token-1');
    const failing = { claude: vi.fn(async () => { throw new Error('claude not found'); }), azul: vi.fn(async () => {}) };
    expect(await syncClientsIfNeeded(37650, 'token-2', failing)).toEqual({ updated: [], failed: [{ client: 'claude', error: 'claude not found' }] });
    expect(clientSyncFailures().map(f => `${f.client}: ${f.error}`)).toEqual(['claude: claude not found']);
    // O Azul EngAI é conectado com o token novo.
    await rememberSynced('azul', 37650, 'token-2');
    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => {}) };
    // Antes: null — o Claude ficava com o token antigo pra sempre.
    expect(await syncClientsIfNeeded(37650, 'token-2', writers)).toEqual({ updated: ['claude'], failed: [] });
    expect(writers.azul).not.toHaveBeenCalled();
    expect(clientSyncFailures()).toEqual([]);
  });

  it('o registro antigo (um só pra todos) continua valendo pros clientes de então', async () => {
    localStorage.setItem('devflow_mcp_synced_clients', JSON.stringify(['claude']));
    localStorage.setItem('devflow_mcp_last_synced', JSON.stringify({ port: 37650, fingerprint: await tokenFingerprint('t') }));
    const writers = { claude: vi.fn(async () => {}), azul: vi.fn(async () => {}) };
    expect(await syncClientsIfNeeded(37650, 't', writers)).toBeNull();
    expect(await syncClientsIfNeeded(37651, 't', writers)).toEqual({ updated: ['claude'], failed: [] });
  });
});

describe('falha de regravação nunca guarda nem mostra o token do MCP', () => {
  const TOKEN = 'devflow_tok_7f3a9b2c1d4e5f60718293a4b5c6d7e8';
  it('a mensagem que ecoa o comando (com o Bearer) é guardada sem o token', async () => {
    await rememberSynced('claude', 1, 'old');
    await rememberSynced('azul', 1, 'old');
    await syncClientsIfNeeded(37650, TOKEN, {
      claude: async () => {
        throw new Error(`error: unknown option in: mcp add devflow http://127.0.0.1:37650/mcp --header Authorization: Bearer ${TOKEN}`);
      },
      azul: async () => {
        throw new Error(`failed to write mcp_settings.json: {"headers":{"Authorization":"${TOKEN}"}}`);
      },
    });
    const stored = JSON.stringify(clientSyncFailures());
    // Antes: o token inteiro no armazenamento — e o get_mcp_status o repetia ao agente.
    expect(stored).not.toContain(TOKEN);
    expect(clientSyncFailures().map(f => f.error).join(' ')).toMatch(/unknown option.*failed to write/);
  });
});

describe('falha guardada antes da correção', () => {
  it('a leitura mascara o Bearer de uma entrada antiga', () => {
    localStorage.setItem('devflow_mcp_sync_failures', JSON.stringify([{ client: 'claude', at: 1, error: 'mcp add --header Authorization: Bearer devflow_tok_antigo_123456789' }]));
    expect(clientSyncFailures()[0].error).not.toContain('devflow_tok_antigo_123456789');
  });
});

describe('withoutToken mascara qualquer Bearer', () => {
  it('mesmo curto ou entre aspas (a regex tinha perdido as barras: /(Bearers+)[^s"\']+/)', async () => {
    const { withoutToken } = await import('./clientSync');
    expect(withoutToken('header Authorization: Bearer abc123 rejected')).toBe('header Authorization: Bearer ••• rejected');
    expect(withoutToken('"Authorization":"Bearer xyz"')).not.toContain('xyz');
  });
});
