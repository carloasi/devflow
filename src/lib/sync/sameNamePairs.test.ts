import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { nodeHashes, type NodeHashes } from '@/lib/syncBase';
import { withoutSessionTokens } from '@/lib/jwt';
import { envBaseWithNewIds, environmentHashes, rebaseEnvironments, remoteEnvIdAdoption } from './envMerge';
import { baseAfterPush, preparePush } from './pushPipeline';
import { applyReview, rebaseCollections, reviewInput, type RebaseResult } from './rebase';

const req = (id: string, name: string, url = `/${id}`) =>
  ({ id, name, type: 'request', method: 'GET', request: { url, headers: [], body: '' } }) as unknown as CollectionItem;
const folder = (id: string, name: string, item: CollectionItem[]) => ({ id, name, type: 'folder', item }) as CollectionItem;

/** "pasta/pasta/nome=url" de cada request, em ordem alfabética. */
const contents = (tree: CollectionItem[], at = ''): string[] =>
  tree.flatMap(i => (i.type === 'request' ? [`${at}${i.name}=${i.request?.url}`] : contents(i.item ?? [], `${at}${i.name}/`))).sort();
const merge = (local: CollectionItem[], remote: CollectionItem[], base: CollectionItem[]) =>
  rebaseCollections(local, remote, nodeHashes(base), new Set(local.map(c => c.id)));

describe('requests com o mesmo nome', () => {
  const before = () => [folder('c', 'C', [folder('f', 'Flow', [req('old', 'Login')]), folder('g', 'Drafts', [req('new', 'Login')])])];
  const after = () => [folder('c', 'C', [folder('f', 'Flow', [req('new', 'Login')]), folder('g', 'Drafts', [])])];

  it('apagar uma e mover outra pro lugar dela: a movida mantém o próprio conteúdo', () => {
    const mine = merge(after(), before(), before());
    expect(mine.conflicts).toEqual([]);
    expect(contents(mine.merged)).toEqual(['C/Flow/Login=/new']);

    const theirs = merge(before(), after(), before());
    expect(theirs.conflicts).toEqual([]);
    expect(contents(theirs.merged)).toEqual(['C/Flow/Login=/new']);
  });

  it('dentro de uma pasta movida vale a mesma regra', () => {
    const tree = (flow: CollectionItem[], drafts: CollectionItem[], inK: boolean) => {
      const f = folder('f', 'Flow', flow);
      return [folder('c', 'C', [folder('k', 'K', inK ? [f] : []), folder('g', 'Drafts', drafts), ...(inK ? [] : [f])])];
    };
    const base = tree([req('old', 'Login')], [req('new', 'Login')], false);
    const r = merge(tree([req('new', 'Login')], [], true), base, base);
    expect(contents(r.merged)).toEqual(['C/K/Flow/Login=/new']);
  });

  it('apagar e recriar aqui não é conflito', () => {
    const base = [folder('c', 'C', [req('old', 'Login', '/v1')])];
    const r = merge([folder('c', 'C', [req('n9', 'Login', '/v2')])], base, base);
    expect(r.conflicts).toEqual([]);
    expect(r.outgoing).toBe(1);
    expect(contents(r.merged)).toEqual(['C/Login=/v2']);
  });

  it('recriada pelo colega: as mudanças dele seguem entrando', () => {
    const tree = (id: string, url: string) => [folder('c', 'C', [folder(`f-${id}`, 'Flow', [req(id, 'Login', url)])])];
    const first = merge(tree('old', '/v1'), tree('n9', '/v2'), tree('old', '/v1'));
    expect(first.conflicts).toEqual([]);
    expect(contents(first.merged)).toEqual(['C/Flow/Login=/v2']);
    // A base gravada com o id de lá (pulls de antes) ou com o daqui.
    for (const base of [tree('n9', '/v2'), first.remote]) {
      expect(merge(first.merged, tree('n9', '/v2'), base)).toMatchObject({ conflicts: [], incoming: 0, outgoing: 0 });
      const next = merge(first.merged, tree('n9', '/v3'), base);
      expect(next.conflicts).toEqual([]);
      expect(contents(next.merged)).toEqual(['C/Flow/Login=/v3']);
    }
  });

  it('recriada aqui e mudada pelo colega: pergunta', () => {
    const one = (id: string, url: string) => [folder('c', 'C', [req(id, 'Login', url)])];
    expect(merge(one('n9', '/v2'), one('old', '/v3'), one('old', '/v1')).conflicts).toEqual(['n9']);
  });
});

// O mesmo item com um id aqui (old) e outro no GitHub (n9): a sincronização
// SEGUINTE também tem que saber que são o mesmo.
describe('ids diferentes, na sincronização seguinte', () => {
  const tree = (...items: CollectionItem[]) => [folder('c', 'C', [...items, folder('g', 'G', [])])];
  const all = new Set(['c']);
  const afterPull = (r: RebaseResult): NodeHashes => ({ ...nodeHashes(r.remote), ...r.links });
  const update = (base: NodeHashes, u: { hashes: NodeHashes; dropKeys: string[] }) => ({
    ...Object.fromEntries(Object.entries(base).filter(([k]) => !u.dropKeys.includes(k))),
    ...u.hashes,
  });
  const pulled = () => {
    const theirs = tree(req('n9', 'Login', '/v2'));
    const r = rebaseCollections(tree(req('old', 'Login', '/v1')), theirs, nodeHashes(tree(req('old', 'Login', '/v1'))), new Set());
    return { theirs, base: afterPull(r) };
  };

  it('o que você apaga, move ou renomeia continua assim', () => {
    const { theirs, base } = pulled();
    const moved = [folder('c', 'C', [folder('g', 'G', [req('old', 'Login', '/v2')])])];
    for (const mine of [tree(), tree(req('old', 'Entrar', '/v2')), moved]) {
      const r = rebaseCollections(mine, theirs, base, all);
      expect(r.conflicts).toEqual([]);
      expect(contents(r.merged)).toEqual(contents(mine));
    }
  });

  it('o que o colega apaga, move ou renomeia chega aqui', () => {
    const { base } = pulled();
    const moved = [folder('c', 'C', [folder('g', 'G', [req('n9', 'Login', '/v2')])])];
    for (const theirs of [tree(), tree(req('n9', 'Entrar', '/v2')), moved]) {
      const r = rebaseCollections(tree(req('old', 'Login', '/v2')), theirs, base, new Set());
      expect(r.conflicts).toEqual([]);
      expect(contents(r.merged)).toEqual(contents(theirs));
    }
  });

  it('envio que falhou, ou de um item só: a recriada aqui não vira conflito', () => {
    const base = nodeHashes(tree(req('old', 'Login', '/v1'), req('o', 'Other')));
    const mine = tree(req('n9', 'Login', '/v2'), req('o', 'Other'));
    const theirs = tree(req('old', 'Login', '/v1'), req('o', 'Other', '/theirs'));
    const input = { mode: 'normal' as const, local: { collections: mine, environments: [] }, remote: { collections: theirs, environments: [] }, base, pendingCollectionIds: all };

    const push = preparePush({ ...input, scope: { kind: 'workspace' } });
    if (push.status !== 'ready') throw new Error(push.status);
    const failed = rebaseCollections(push.localNext.collections, theirs, update(base, push.baseAdopt), all);
    expect(failed).toMatchObject({ conflicts: [], incoming: 0, outgoing: 1 });

    const scope = { kind: 'item' as const, rootId: 'c', itemId: 'o' };
    const item = preparePush({ ...input, scope });
    if (item.status !== 'ready') throw new Error(item.status);
    const local = { collections: item.localNext.collections!, environments: [] };
    const after = baseAfterPush({ scope, local, sent: item.send, base: update(base, item.baseAdopt), rebase: item.report.rebase });
    expect(contents(item.send.collections)).toEqual(['C/Login=/v1', 'C/Other=/theirs']);
    const next = rebaseCollections(local.collections, item.send.collections, update(update(base, item.baseAdopt), after), all);
    expect(next).toMatchObject({ conflicts: [], incoming: 0, outgoing: 1 });
  });
});

describe('pasta apagada aqui', () => {
  const x = req('x', 'X');
  const y = req('y', 'Y');
  const tree = (inF: CollectionItem[] | null, inH: CollectionItem[]) => [
    folder('c', 'C', [...(inF ? [folder('f', 'F', inF)] : []), folder('h', 'H', inH)]),
  ];
  const review = (local: CollectionItem[], remote: CollectionItem[], base: NodeHashes, take: string[]) => {
    const input = reviewInput(local, remote, base);
    return contents(applyReview(local, input.remote, input.base, input.nodes, { selected: new Set(take), overrides: {} }));
  };

  it('o que o colega tirou dela antes não some do GitHub sem perguntar', () => {
    const base = nodeHashes(tree([x, y], []));
    const push = preparePush({
      scope: { kind: 'workspace' }, mode: 'normal', base, pendingCollectionIds: new Set(['c']),
      local: { collections: tree(null, []), environments: [] },
      remote: { collections: tree([y], [x]), environments: [] },
    });
    expect(push).toMatchObject({ status: 'review', conflicts: ['x'] });
    expect(review(tree(null, []), tree([y], [x]), base, ['x'])).toEqual(['C/H/X=/x']);
    expect(review(tree(null, []), tree([y], [x]), base, [])).toEqual([]);
  });

  it('o que o colega pôs nela também pergunta, nos dois sentidos', () => {
    const base = nodeHashes(tree([y], [x]));
    const deletedHere = tree(null, [x]);
    const movedThere = tree([y, x], []);
    expect(rebaseCollections(deletedHere, movedThere, base, new Set(['c'])).conflicts).toEqual(['f']);
    expect(review(deletedHere, movedThere, base, ['f'])).toEqual(['C/F/X=/x', 'C/F/Y=/y']);
    expect(review(deletedHere, movedThere, base, [])).toEqual(['C/H/X=/x']);
    expect(rebaseCollections(movedThere, deletedHere, base, new Set(['c'])).conflicts).toEqual(['f']);
  });
});

describe('environments', () => {
  const env = (id: string, values: Record<string, string | { value: string; description?: string }>, name = 'Dev') =>
    ({
      id, name,
      values: Object.entries(values).map(([key, v]) => ({ key, enabled: true, type: 'default', ...(typeof v === 'string' ? { value: v } : v) })),
    }) as unknown as Environment;
  const values = (e: Environment) => Object.fromEntries(e.values.map(v => [v.key, v.value]));

  it('apagado e recriado pelo colega: os valores dele não são sobrescritos', () => {
    const mine = [env('id1', { url: 'old', mine: '1' })];
    const theirs = [env('id2', { url: 'NEW', mine: '1' })];
    const base = environmentHashes(mine);
    const ids = remoteEnvIdAdoption(mine, theirs);
    const { hashes, dropKeys } = envBaseWithNewIds(base, ids);
    const moved = { ...Object.fromEntries(Object.entries(base).filter(([k]) => !dropKeys.includes(k))), ...hashes };
    expect(moved).toEqual(environmentHashes([env('id2', { url: 'old', mine: '1' })]));

    const push = preparePush({
      scope: { kind: 'workspace' }, mode: 'normal', base: moved, pendingCollectionIds: new Set(),
      local: { collections: [], environments: [{ ...mine[0], id: 'id2', values: env('', { url: 'old', mine: '2' }).values }] },
      remote: { collections: [], environments: theirs },
    });
    if (push.status !== 'ready') throw new Error(push.status);
    expect(values(push.send.environments[0])).toEqual({ url: 'NEW', mine: '2' });
  });

  it('a base que já fala do id de lá não é trocada', () => {
    const base = environmentHashes([env('id1', { a: '1' }), env('id2', { a: '2' })]);
    expect(envBaseWithNewIds(base, new Map([['id1', 'id2']]))).toEqual({ hashes: {}, dropKeys: [] });
    expect(envBaseWithNewIds(null, new Map([['id1', 'id2']]))).toEqual({ hashes: {}, dropKeys: [] });
  });

  it('apagado pelo colega sai daqui mesmo com token de sessão', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
    const base = environmentHashes(withoutSessionTokens([env('e', { url: 'u', bearerToken: jwt })]));
    expect(rebaseEnvironments([env('e', { url: 'u', bearerToken: jwt, otherToken: jwt })], [], base).merged).toEqual([]);
    expect(rebaseEnvironments([env('e', { url: 'changed', bearerToken: jwt })], [], base).merged).toHaveLength(1);
  });

  it('descrição apagada pelo colega sai daqui', () => {
    const mine = [env('e', { url: { value: 'u', description: 'old' } })];
    const theirs = [env('e', { url: 'u' })];
    const r = rebaseEnvironments(mine, theirs, environmentHashes(mine));
    expect(r.merged[0].values[0].description).toBeUndefined();
    expect(rebaseEnvironments(r.merged, theirs, environmentHashes(theirs)).incoming).toBe(0);
  });
});
