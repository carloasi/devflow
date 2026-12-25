import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { discardEnvironmentChange, discardEverything, discardLocalChange, itemText, namePathIn } from './discardChange';
import { buildSyncOverview, withContentPreviews } from './syncOverview';
import { rebaseCollections } from './rebase';
import { nodeHashes } from '@/lib/syncBase';

const req = (id: string, url = '/x', body = ''): CollectionItem => ({
  id,
  name: id,
  type: 'request',
  method: 'POST',
  request: { url, urlexport: { host: [], path: [], raw: url }, headers: [{ key: 'X-App', value: 'devflow', enabled: true }], body, bodyType: body ? 'raw' : 'none' },
});
const folder = (id: string, items: CollectionItem[]): CollectionItem => ({ id, name: id, type: 'folder', item: items });
const ids = (tree: CollectionItem[]): string[] =>
  tree.flatMap(i => [i.id, ...(i.item ? ids(i.item) : [])]);

describe('discardEverything', () => {
  it('fica igual ao GitHub, e continua o que é só desta máquina', () => {
    const value = (key: string, v: string) => ({ key, value: v, type: 'default', enabled: true });
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJh';
    const remote = {
      collections: [folder('A', [req('a1'), req('apagada')]), folder('B', [req('b1')])],
      environments: [{ id: 'e', name: 'Dev', values: [value('url', 'github'), value('token', '')] }],
    };
    const next = discardEverything(
      {
        collections: [folder('B', [{ ...req('b1', '/minha'), starred: true }]), folder('Nova', [req('n')]), folder('A', [req('a1'), req('criada')])],
        environments: [
          { id: 'meu', name: 'Meu', values: [] },
          { id: 'e', name: 'Dev', color: 3, isDirty: true, values: [value('url', 'minha'), value('token', jwt), value('nova', '1')] },
        ],
      },
      remote
    );
    expect(next.collections).toEqual([folder('B', [{ ...req('b1'), starred: true }]), remote.collections[0]]);
    expect(next.environments).toEqual([
      { id: 'e', name: 'Dev', color: 3, isDirty: false, values: [value('url', 'github'), value('token', jwt)] },
    ]);
  });
});

describe('discardLocalChange', () => {
  const remote = [folder('Settings', [folder('FiltersIp', [req('ListFilters')]), req('Other', '/other')])];

  it('item novo daqui é apagado', () => {
    const local = [folder('Settings', [folder('FiltersIp', [req('ListFilters'), req('AddFilter')]), req('Other', '/other')])];
    const { tree, action } = discardLocalChange(local, remote, 'AddFilter');
    expect(action).toBe('deleted');
    expect(ids(tree)).toEqual(ids(remote));
  });

  it('item alterado volta ao conteúdo do GitHub', () => {
    const local = [folder('Settings', [folder('FiltersIp', [req('ListFilters', '/mudei')]), req('Other', '/other')])];
    const { tree, action } = discardLocalChange(local, remote, 'ListFilters');
    expect(action).toBe('reverted');
    expect(tree).toEqual(remote);
  });

  it('item apagado aqui volta, no lugar de lá', () => {
    const local = [folder('Settings', [folder('FiltersIp', []), req('Other', '/other')])];
    const { tree, action } = discardLocalChange(local, remote, 'ListFilters');
    expect(action).toBe('restored');
    expect(tree).toEqual(remote);
  });

  it('item movido volta pra pasta de lá', () => {
    const local = [folder('Settings', [folder('FiltersIp', []), req('Other', '/other'), req('ListFilters')])];
    const { tree } = discardLocalChange(local, remote, 'ListFilters');
    expect(tree).toEqual(remote);
  });

  it('pasta volta com o que tinha lá, sem duplicar o filho que aqui foi movido pra fora', () => {
    const local = [folder('Settings', [folder('FiltersIp', [req('Novo')]), req('Other', '/other'), req('ListFilters')])];
    const { tree } = discardLocalChange(local, remote, 'FiltersIp');
    expect(ids(tree).filter(id => id === 'ListFilters')).toHaveLength(1);
    // O que foi criado aqui dentro dela fica (tem a própria linha na Central).
    expect(tree).toEqual([folder('Settings', [folder('FiltersIp', [req('Novo'), req('ListFilters')]), req('Other', '/other')])]);
  });

  it('descartar a pasta não apaga a request nova de dentro dela (nem a subpasta nova)', () => {
    const remoteTree = [folder('S', [folder('F', [req('a')])])];
    const local = [folder('S', [{ ...folder('F renamed', [req('a'), req('nova'), folder('sub', [req('x')])]), id: 'F' }])];
    const { tree, action } = discardLocalChange(local, remoteTree, 'F');
    expect(action).toBe('reverted');
    const f = tree[0].item![0];
    expect(f.name).toBe('F');
    expect(ids([f])).toEqual(expect.arrayContaining(['a', 'nova', 'sub', 'x']));
  });
});

describe('discardEnvironmentChange', () => {
  const env = (vals: Record<string, string>): Environment[] => [
    { id: 'e1', name: '5by5', values: Object.entries(vals).map(([key, value]) => ({ key, value, enabled: true, type: 'default' })) },
  ];
  const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';

  it('a variável volta ao valor do GitHub e o resto fica', () => {
    const local = env({ url: 'https://novo', other: 'a', bearerToken: JWT });
    const remote = env({ url: 'https://antigo', other: 'b', bearerToken: '' });
    const out = discardEnvironmentChange(local, remote, '5by5 › url')[0].values;
    expect(Object.fromEntries(out.map(v => [v.key, v.value]))).toEqual({ url: 'https://antigo', other: 'a', bearerToken: JWT });
  });

  it('o nome e a variável desligada também voltam', () => {
    const off = (value: string) => ({ key: 'old', value, enabled: false, type: 'default' });
    const remote = [{ ...env({ url: 'u' })[0], values: [...env({ url: 'u' })[0].values, off('1')] }];
    const local = [{ ...remote[0], name: 'Novo', values: [remote[0].values[0], off('2')] }];
    expect(discardEnvironmentChange(local, remote, 'Novo')[0].name).toBe('5by5');
    const back = discardEnvironmentChange(local, remote, 'Novo › old')[0];
    expect([back.name, back.values.map(v => v.value)]).toEqual(['Novo', ['u', '1']]);
  });
});

describe('prévia de itens novos e movidos', () => {
  it('item novo ganha o conteúdo inteiro; movido ganha os dois caminhos', () => {
    const synced = [folder('S', [folder('A', [req('m')]), folder('B', [])])];
    const local = [folder('S', [folder('A', [req('novo', '/filters', '{"ip":"1.2.3.4"}')]), folder('B', [req('m')])])];
    const result = rebaseCollections(local, synced, nodeHashes(synced), new Set(['S']));
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      local,
      synced
    );
    const novo = overview.outgoing.find(i => i.id === 'novo')!;
    expect(novo.existsHere).toBe(true);
    expect(novo.kind).toBe('request');
    expect(novo.fields[0].before).toContain('POST /filters');
    expect(novo.fields[0].before).toContain('"ip": "1.2.3.4"');
    expect(novo.fields[0].after).toBe('');
    const moved = overview.outgoing.find(i => i.id === 'm')!;
    expect(moved.change).toBe('moved');
    expect(moved.localPath).toEqual(['S', 'B', 'm']);
    expect(moved.remotePath).toEqual(['S', 'A', 'm']);
    // Agrupado na collection certa, com o caminho inteiro.
    expect(moved.rootId).toBe('S');
    expect(moved.path).toEqual(['S', 'B', 'm']);
  });

  it('pasta nova do GitHub traz o detalhe de cada request de dentro', () => {
    const synced = [folder('S', [])];
    const remote = [folder('S', [folder('v2', [req('r1', '/payment', '{"a":1}'), folder('sub', [req('r2', '/sales')])])])];
    const result = rebaseCollections(synced, remote, nodeHashes(synced), new Set());
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      synced,
      remote
    );
    const v2 = overview.incoming.find(i => i.id === 'v2')!;
    expect(v2.requests?.map(r => r.path)).toEqual([['r1'], ['sub', 'r2']]);
    expect(v2.requests?.[0].before).toBe('');
    expect(v2.requests?.[0].after).toContain('POST /payment');
    expect(v2.requests?.[0].after).toContain('"a": 1');
  });

  it('request movida pra dentro da pasta nova não aparece como nova', () => {
    const synced = [folder('S', [req('m', '/same'), req('e', '/old')])];
    const remote = [folder('S', [folder('v2', [req('m', '/same'), req('e', '/new'), req('n', '/fresh')])])];
    const result = rebaseCollections(synced, remote, nodeHashes(synced), new Set());
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      synced,
      remote
    );
    const v2 = overview.incoming.find(i => i.id === 'v2')!;
    // Só mudou de lugar: fora. Mudou de lugar e de URL: o diff contra a daqui. Nova: inteira.
    expect(v2.requests?.map(r => r.id)).toEqual(['e', 'n']);
    expect(v2.requests?.[0].before).toContain('POST /old');
    expect(v2.requests?.[0].after).toContain('POST /new');
    expect(v2.requests?.[1].before).toBe('');
  });

  it('namePathIn e itemText de pasta', () => {
    const tree = [folder('S', [folder('A', [req('r1')])])];
    expect(namePathIn(tree, 'r1')).toEqual(['S', 'A', 'r1']);
    expect(itemText(tree[0])).toBe('📁 A\n  POST r1');
  });
});

describe('payload na prévia', () => {
  it('mostra o body formatado, os path params e avisa quando o tipo é "none"', () => {
    const post: CollectionItem = {
      id: 'p', name: 'AddFilter', type: 'request', method: 'POST',
      request: {
        url: '{{base}}/filters/:id',
        urlexport: { host: [], path: [], raw: '', variable: [{ id: 'v', key: 'id', value: '7', enabled: true }] },
        headers: [], body: '{"ip":"1.2.3.4","enabled":true}', bodyType: 'raw',
      },
    };
    const text = itemText(post);
    expect(text).toContain('Path params:\n  id = 7');
    expect(text).toContain('Body (raw):\n{\n  "ip": "1.2.3.4",\n  "enabled": true\n}');
    expect(itemText({ ...post, request: { ...post.request!, bodyType: 'none' } })).toContain('Body (type "none" — kept, not sent):');
  });

  it('não arredonda um id grande nem troca 99.90 por 99.9 no body da prévia', () => {
    const post: CollectionItem = {
      id: 'p', name: 'Order', type: 'request', method: 'POST',
      request: {
        url: '{{base}}/orders',
        urlexport: { host: [], path: [], raw: '', variable: [] },
        headers: [], body: '{"id":12345678901234567890,"price":99.90}', bodyType: 'raw',
      },
    };
    expect(itemText(post)).toContain('"id": 12345678901234567890,\n  "price": 99.90');
  });

  it('request alterada ganha a request completa dos dois lados, com o payload', () => {
    const synced = [folder('S', [req('r', '/x', '{"a":1}')])];
    const local = [folder('S', [req('r', '/y', '{"a":1}')])];
    const result = rebaseCollections(local, synced, nodeHashes(synced), new Set(['S']));
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      local,
      synced
    );
    const item = overview.outgoing.find(i => i.id === 'r')!;
    const content = item.fields.find(f => f.field === 'content')!;
    expect(content.before).toContain('POST /y');
    expect(content.before).toContain('"a": 1');
    expect(content.after).toContain('POST /x');
  });
});

describe('descartar dentro de pasta apagada aqui', () => {
  it('a pasta volta vazia e só o item entra nela', () => {
    const remote = [folder('S', [folder('F', [req('child'), req('other')]), req('keep')])];
    const local = [folder('S', [req('keep')])];
    const { tree, action } = discardLocalChange(local, remote, 'child');
    expect(action).toBe('restored');
    expect(ids(tree)).toEqual(['S', 'F', 'child', 'keep']);
  });

  it('a prévia diz quantas requests voltam com a pasta apagada', () => {
    const synced = [folder('S', [folder('F', [req('a'), req('b')])])];
    const local = [folder('S', [])];
    const result = rebaseCollections(local, synced, nodeHashes(synced), new Set(['S']));
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      local,
      synced
    );
    // Pasta apagada aparece sozinha (os filhos vão junto com ela).
    const deletedFolder = overview.outgoing.find(i => i.id === 'F')!;
    expect(deletedFolder.change).toBe('deleted');
    expect(deletedFolder.insideRequests).toBe(2);
    // A collection onde ela fica existe aqui: não há pasta a recriar.
    expect(deletedFolder.missingParent).toBeUndefined();
  });

  it('collection nova conta as requests que vão ser apagadas', () => {
    const local = [folder('Nova', [folder('P', [req('x'), req('y')]), req('z')])];
    const result = rebaseCollections(local, [], {}, new Set(['Nova']));
    const overview = withContentPreviews(
      buildSyncOverview(result, { incomingNames: [], outgoingNames: [], keptMineNames: [] }),
      local,
      []
    );
    const root = overview.outgoing.find(i => i.id === 'Nova')!;
    expect(root.change).toBe('new');
    expect(root.insideRequests).toBe(3);
  });
});

describe('discardLocalChange and stars', () => {
  it('the item that comes back from GitHub keeps the star it had here, also inside a folder', () => {
    const local = [folder('A', [{ ...req('a1', '/mine'), starred: true }, req('a2')])];
    const remote = [folder('A', [req('a1'), req('a2')])];
    for (const id of ['a1', 'A']) {
      const a1 = discardLocalChange(local, remote, id).tree[0].item![0];
      expect(a1).toMatchObject({ starred: true, request: { url: '/x' } });
    }
  });
});
