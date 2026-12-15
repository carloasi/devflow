import { describe, expect, it } from 'vitest';
import { addArgs, diagnose, localEntriesToRemove, parseMcpList, portOf } from './claudeRegistration';
import { connectedSessions, EMPTY_CONNECTIONS, mcpConnectionsReducer } from './mcpConnections';

describe('registro no Claude Code', () => {
  it('add em escopo de usuário, com a porta e o header', () => {
    expect(addArgs(37650, 'tok')).toEqual([
      'mcp', 'add', '-s', 'user', '--transport', 'http', 'devflow', 'http://127.0.0.1:37650/mcp', '--header', 'Authorization: Bearer tok',
    ]);
  });

  it('lê a linha do devflow no claude mcp list', () => {
    const out = 'Checking MCP server health...\n\nazure: https://x/mcp (HTTP) - ✔ Connected\ndevflow: http://127.0.0.1:37650/mcp (HTTP) - ✔ Connected\n';
    expect(parseMcpList(out)).toMatchObject({ status: 'connected', url: 'http://127.0.0.1:37650/mcp' });
    expect(parseMcpList('devflow: http://127.0.0.1:49673/mcp (HTTP) - ✘ Failed to connect').status).toBe('failed');
    expect(parseMcpList('devflow: http://127.0.0.1:37650/mcp (HTTP) - ⚠ Needs authentication').status).toBe('needs-auth');
    expect(parseMcpList('outro: x').status).toBe('missing');
    expect(portOf('http://127.0.0.1:49673/mcp')).toBe(49673);
  });

  it('todas as entradas locais saem — inclusive a da porta certa, que pode ter token antigo', () => {
    const local = [
      { folder: 'C:/Users/x', url: 'http://127.0.0.1:54880/mcp' },
      { folder: 'C:/proj', url: 'http://127.0.0.1:37650/mcp' },
    ];
    expect(localEntriesToRemove(local).map(e => e.folder)).toEqual(['C:/Users/x', 'C:/proj']);
  });

  it('diagnóstico: porta errada, token velho, conectado, pastas locais, projeto e outra instância', () => {
    const base = { appPort: 37650, userUrl: 'http://127.0.0.1:37650/mcp', local: [], rejectedDuringTest: false };
    expect(diagnose({ ...base, list: { status: 'failed', url: 'http://127.0.0.1:49673/mcp' } })[0].message).toMatch(/port 49673, but DevFlow is on 37650/);
    expect(diagnose({ ...base, list: { status: 'connected', url: base.userUrl }, rejectedDuringTest: true })[0].message).toMatch(/out of date/);
    const ok = diagnose({
      ...base,
      list: { status: 'connected', url: base.userUrl },
      local: [{ folder: 'C:/Users/x', url: 'http://127.0.0.1:54880/mcp' }],
      project: [{ folder: 'C:/repo', url: 'http://127.0.0.1:1/mcp' }],
    });
    expect(ok[0]).toMatchObject({ level: 'ok' });
    expect(ok[0].message).toMatch(/open a new one/);
    expect(ok[1].message).toMatch(/C:\/Users\/x \(port 54880\)/);
    expect(ok[2].message).toMatch(/\.mcp\.json also registers devflow/);
    expect(diagnose({ ...base, userUrl: null, list: { status: 'missing' } })[0].message).toMatch(/does not have DevFlow registered/);
    expect(diagnose({ ...base, appPort: 37651, list: { status: 'connected', url: base.userUrl }, otherInstancePort: 37650 })[0].message).toMatch(
      /Another DevFlow window is serving MCP on port 37650/
    );
  });
});

describe('sessões e token anterior', () => {
  it('fica marcada enquanto chama com o token anterior e desmarca quando troca', () => {
    let s = mcpConnectionsReducer(EMPTY_CONNECTIONS, { type: 'request', meta: { sessionId: 's1', oldToken: true }, method: 'tools/list', at: 1 });
    expect(s.sessions[0].usesOldToken).toBe(true);
    s = mcpConnectionsReducer(s, { type: 'request', meta: { sessionId: 's1' }, method: 'tools/list', at: 2 });
    expect(s.sessions[0].usesOldToken).toBeUndefined();
  });

  it('a sessão do health check do teste some; a que já trabalhava fica', () => {
    let s = mcpConnectionsReducer(EMPTY_CONNECTIONS, { type: 'request', meta: { sessionId: 'real' }, method: 'tools/call', at: 500 });
    s = mcpConnectionsReducer(s, { type: 'request', meta: { sessionId: 'hc' }, method: 'initialize', clientInfo: { name: 'claude-code' }, at: 1000 });
    s = mcpConnectionsReducer(s, { type: 'forgetIdleSince', since: 900 });
    expect(connectedSessions(s, 2000).map(x => x.key)).toEqual(['real']);
  });
});
