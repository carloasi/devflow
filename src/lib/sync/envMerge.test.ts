import { describe, expect, it } from 'vitest';
import type { Environment } from '@/app/types/Environment';
import { adoptedRemoteEnvBase, discardHiddenDifference, envKeepMineIds, environmentHashes, rebaseEnvironments } from './envMerge';
import { withoutSessionTokens } from '@/lib/jwt';

const env = (vars: Record<string, string>, id = 'e1', name = 'tst'): Environment => ({
  id,
  name,
  values: Object.entries(vars).map(([key, value]) => ({ key, value, type: 'default', enabled: true })),
});

const valuesOf = (envs: Environment[], id = 'e1') =>
  Object.fromEntries((envs.find(e => e.id === id)?.values ?? []).map(v => [v.key, v.value]));

const synced = () => [env({ baseUrl: 'https://tst', token: 't0', user: 'ana' })];
const base = environmentHashes(synced());

describe('envKeepMineIds', () => {
  it('protects my unpushed variable and a variable I deleted; not one only GitHub changed', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine' })]; // user apagada aqui, token mudado aqui
    const remote = [env({ baseUrl: 'https://hml', token: 't0', user: 'ana' })]; // baseUrl mudou só lá
    expect([...envKeepMineIds(local, remote, base)].sort()).toEqual(['e1:token', 'e1:user']);
  });

  it('without a base, any variable that differs stays mine', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine', user: 'ana' })];
    const remote = [env({ baseUrl: 'https://hml', token: 't0', user: 'ana' })];
    expect([...envKeepMineIds(local, remote, null)].sort()).toEqual(['e1:baseUrl', 'e1:token']);
  });
});

describe('rebaseEnvironments', () => {
  it('names what stayed mine', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine', user: 'ana' })];
    const remote = [env({ baseUrl: 'https://tst', token: 't-theirs', user: 'ana' })];
    expect(rebaseEnvironments(local, remote, base).keptMineNames).toEqual(['tst › token']);
  });

  it('keeps my variable and takes theirs when different variables changed', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine', user: 'ana' })];
    const remote = [env({ baseUrl: 'https://hml', token: 't0', user: 'ana' })];

    const r = rebaseEnvironments(local, remote, base);

    expect(valuesOf(r.merged)).toEqual({ baseUrl: 'https://hml', token: 't-mine', user: 'ana' });
    expect(r.incoming).toBe(1);
  });

  it('the same variable changed on both sides keeps mine', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine', user: 'ana' })];
    const remote = [env({ baseUrl: 'https://tst', token: 't-theirs', user: 'ana' })];

    const r = rebaseEnvironments(local, remote, base);

    expect(valuesOf(r.merged).token).toBe('t-mine');
    expect(r.keptMine).toBe(1);
  });

  it('adds variables created on GitHub and keeps the ones created here', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't0', user: 'ana', mine: '1' })];
    const remote = [env({ baseUrl: 'https://tst', token: 't0', user: 'ana', theirs: '2' })];

    expect(valuesOf(rebaseEnvironments(local, remote, base).merged)).toMatchObject({ mine: '1', theirs: '2' });
  });

  it('a variable deleted on GitHub goes away unless I changed it', () => {
    const remote = [env({ baseUrl: 'https://tst', token: 't0' })];

    expect(valuesOf(rebaseEnvironments(synced(), remote, base).merged)).not.toHaveProperty('user');
    const changed = [env({ baseUrl: 'https://tst', token: 't0', user: 'bia' })];
    expect(valuesOf(rebaseEnvironments(changed, remote, base).merged).user).toBe('bia');
  });

  it('a variable I deleted stays deleted', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't0' })];

    expect(valuesOf(rebaseEnvironments(local, synced(), base).merged)).not.toHaveProperty('user');
  });

  it('brings a whole environment created on GitHub', () => {
    const remote = [...synced(), env({ baseUrl: 'https://prd' }, 'e2', 'prd')];

    const r = rebaseEnvironments(synced(), remote, base);

    expect(r.merged.map(e => e.id)).toEqual(['e1', 'e2']);
  });

  it('without a base, keeps mine on every changed variable', () => {
    const local = [env({ baseUrl: 'https://tst', token: 't-mine', user: 'ana' })];
    const remote = [env({ baseUrl: 'https://hml', token: 't0', user: 'ana' })];

    expect(valuesOf(rebaseEnvironments(local, remote, null).merged)).toMatchObject({ baseUrl: 'https://tst', token: 't-mine' });
  });
});

describe('environments casados pelo nome, com ids diferentes', () => {
  it('a mudança feita no GitHub entra, mesmo com a base gravada com o id de lá', () => {
    const remoteAtSync = env({ baseUrl: 'https://old' }, 'REMOTE', 'Dev');
    const baseFromPull = environmentHashes([remoteAtSync]); // o pull grava com o id do GitHub
    const local = [env({ baseUrl: 'https://old' }, 'LOCAL', 'Dev')];
    const remote = [env({ baseUrl: 'https://new' }, 'REMOTE', 'Dev')];

    const result = rebaseEnvironments(local, remote, baseFromPull);
    expect(result.incoming).toBe(1);
    expect(result.keptMine).toBe(0);
    expect(valuesOf(result.merged, 'LOCAL')).toEqual({ baseUrl: 'https://new' });
    expect([...envKeepMineIds(local, remote, baseFromPull)]).toEqual([]);
  });
});

describe('tokens de sessão', () => {
  const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
  const make = (vals: Record<string, string>) => [env(vals, 'e1', 'env-tst')];

  it('depois do envio não aparecem em "Para enviar" (sobem vazios de propósito)', () => {
    const local = make({ baseUrl: 'x', bearerToken: JWT, orderToken: JWT });
    const remote = withoutSessionTokens(local);
    const r = rebaseEnvironments(local, remote, environmentHashes(remote));
    expect(r.outgoingNames).toEqual([]);
    expect(r.keptMineNames).toEqual([]);
    expect(r.sessionTokenNames.sort()).toEqual(['env-tst › bearerToken', 'env-tst › orderToken']);
  });

  it('o token daqui fica quando o do GitHub é outro, e o resto do merge segue', () => {
    const synced = make({ baseUrl: 'x', bearerToken: '' });
    const local = make({ baseUrl: 'x', bearerToken: JWT });
    const remote = make({ baseUrl: 'y', bearerToken: '' });
    const r = rebaseEnvironments(local, remote, environmentHashes(synced));
    expect(r.incomingNames).toEqual(['env-tst › baseUrl']);
    const merged = r.merged[0].values;
    expect(merged.find(v => v.key === 'bearerToken')?.value).toBe(JWT);
    expect(merged.find(v => v.key === 'baseUrl')?.value).toBe('y');
  });
});

describe('variável de token só no GitHub (arquivo antigo, com o token de alguém)', () => {
  const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
  it('chega aqui vazia, sem o token de outra pessoa', () => {
    const local = [env({ baseUrl: 'x' }, 'e1', 'env-tst')];
    const remote = [env({ baseUrl: 'x', accessToken: JWT }, 'e1', 'env-tst')];
    const r = rebaseEnvironments(local, remote, environmentHashes(local));
    expect(r.incomingNames).toEqual(['env-tst › accessToken']);
    expect(valuesOf(r.merged)).toEqual({ baseUrl: 'x', accessToken: '' });
  });
});

describe('valores pro diff da Central', () => {
  it('dá o valor daqui e o do GitHub de cada variável listada', () => {
    const synced = [env({ url: 'https://old' }, 'e1', '5by5')];
    const local = [env({ url: 'https://new' }, 'e1', '5by5')];
    const r = rebaseEnvironments(local, synced, environmentHashes(synced));
    expect(r.outgoingNames).toEqual(['5by5 › url']);
    expect(r.values['5by5 › url']).toEqual({ local: 'https://new', remote: 'https://old' });
  });

  it('variável secret, ou com cara de credencial, vem mascarada', () => {
    const secret = (value: string): Environment[] => [{ id: 'e1', name: 'Dev', values: [{ key: 'pin', value, type: 'secret', enabled: true }] }];
    expect(rebaseEnvironments(secret('1111'), secret('2222'), environmentHashes(secret('2222'))).values['Dev › pin'])
      .toEqual({ local: '••••', remote: '•••• (different)' });
    const r = rebaseEnvironments([env({ url: 'x', client_secret: 'abcdef-0123456789' }, 'e2', 'novo')], [], null);
    expect(r.values['novo'].local).toBe('url = x\nclient_secret = abcdef…6789 (17 chars)');
  });

  it('environment só daqui vem como "chave = valor", sem token de sessão', () => {
    const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
    const local = [env({ url: 'x', bearerToken: JWT }, 'e2', 'novo')];
    const r = rebaseEnvironments(local, [], null);
    expect(r.values['novo']).toEqual({ local: 'url = x\nbearerToken = ', remote: undefined });
  });
});

describe('nome e variáveis desabilitadas', () => {
  const off = (key: string, value: string) => ({ key, value, type: 'default', enabled: false });
  const withOff = (value: string | null, name = 'tst'): Environment[] => {
    const e = env({ user: 'ana' }, 'e1', name);
    return [{ ...e, values: value === null ? e.values : [...e.values, off('old', value)] }];
  };
  const oldOf = (envs: Environment[]) => envs[0].values.filter(v => v.key === 'old').map(v => v.value);
  const b = environmentHashes(withOff('1'));

  it('o colega renomeou o environment: o nome novo chega', () => {
    const r = rebaseEnvironments(withOff('1'), withOff('1', 'hml'), b);
    expect(r.merged[0].name).toBe('hml');
    expect(r.incoming).toBe(1);
  });

  it('eu renomeei: fica o meu', () => {
    expect(rebaseEnvironments(withOff('1', 'meu'), withOff('1'), b).merged[0].name).toBe('meu');
  });

  it('desabilitada criada, mudada ou apagada lá chega aqui; a minha mudança fica', () => {
    expect(oldOf(rebaseEnvironments(withOff(null), withOff('1'), environmentHashes(withOff(null))).merged)).toEqual(['1']);
    expect(oldOf(rebaseEnvironments(withOff('1'), withOff('2'), b).merged)).toEqual(['2']);
    expect(oldOf(rebaseEnvironments(withOff('1'), withOff(null), b).merged)).toEqual([]);
    expect(oldOf(rebaseEnvironments(withOff('meu'), withOff('2'), b).merged)).toEqual(['meu']);
    expect(oldOf(rebaseEnvironments(withOff(null), withOff('1'), b).merged)).toEqual([]);
  });

  it('descartado (os dois tinham mudado), a próxima mudança do colega entra', () => {
    const theirs = withOff('2', 'hml');
    let mine = withOff('meu', 'meu');
    mine = discardHiddenDifference(mine, theirs, 'meu › old');
    mine = discardHiddenDifference(mine, theirs, 'meu');
    const adopted = { ...b, ...adoptedRemoteEnvBase(mine, theirs, b).hashes };
    const r = rebaseEnvironments(mine, withOff('3', 'prd'), adopted);
    expect([r.merged[0].name, oldOf(r.merged), r.keptMine]).toEqual(['prd', ['3'], 0]);
  });

  it('o que mudou aqui aparece pra enviar, com os dois valores, e some depois de enviado', () => {
    const names = (mine: Environment[], theirs = withOff('1'), from: typeof b | null = b) => {
      const r = rebaseEnvironments(mine, theirs, from);
      return [r.outgoingNames, r.keptMineNames, r.incomingNames];
    };
    expect(names(withOff('1', 'meu'))).toEqual([['meu'], [], []]);
    expect(names(withOff('meu'))).toEqual([['tst › old'], [], []]);
    expect(names(withOff(null))).toEqual([['tst › old'], [], []]);
    expect(names(withOff('meu'), withOff('2'))).toEqual([[], ['tst › old'], []]);
    expect(names(withOff('1'), withOff('2'))).toEqual([[], [], ['tst › old']]);
    expect(names(withOff('1'))).toEqual([[], [], []]);
    expect(names(withOff('1', 'meu'), withOff('1'), null)).toEqual([['meu'], [], []]);
    expect(rebaseEnvironments(withOff('meu'), withOff('1'), b).values['tst › old']).toEqual({ local: 'meu', remote: '1' });
  });
});

describe('secret or not', () => {
  const v = (value: string, type: string): Environment[] => [
    { id: 'e1', name: 'tst', values: [{ key: 'KEY', value, type, enabled: true }] },
  ];
  const merge = (local: Environment[], remote: Environment[], from: Environment[] | null) => {
    const result = rebaseEnvironments(local, remote, from && environmentHashes(from));
    const { value, type } = result.merged[0].values[0];
    return { value, type, incoming: result.incomingNames, outgoing: result.outgoingNames };
  };

  it('marked only on GitHub comes in; marked only here stays and is listed to send', () => {
    expect(merge(v('1', 'default'), v('1', 'secret'), v('1', 'default'))).toEqual({ value: '1', type: 'secret', incoming: ['tst › KEY'], outgoing: [] });
    expect(merge(v('1', 'secret'), v('1', 'default'), v('1', 'default'))).toEqual({ value: '1', type: 'secret', incoming: [], outgoing: ['tst › KEY'] });
    expect(merge(v('1', 'secret'), v('1', 'default'), v('1', 'secret'))).toMatchObject({ type: 'default' });
  });

  it('is decided apart from the value: each side can have changed one of them', () => {
    expect(merge(v('1', 'secret'), v('2', 'default'), v('1', 'default'))).toMatchObject({ value: '2', type: 'secret' });
    // Recebido, senão não era gravado aqui e o push seguinte desfazia o secret.
    expect(merge(v('2', 'default'), v('1', 'secret'), v('1', 'default'))).toMatchObject({ value: '2', type: 'secret', incoming: ['tst › KEY'] });
  });

  it('with a base from before the type was recorded: secret wins, and the value merge still works', () => {
    const old = Object.fromEntries(Object.entries(environmentHashes(v('1', 'secret'))).filter(([k]) => !k.includes('::type:')));
    const result = rebaseEnvironments(v('1', 'default'), v('2', 'secret'), old);
    expect(result.merged[0].values[0]).toMatchObject({ value: '2', type: 'secret' });
    expect(result.keptMine).toBe(0);
  });
});

describe('an environment deleted on one side and changed on the other', () => {
  const before = env({ a: '1' }, 'e1', 'Dev');
  const b = environmentHashes([before]);
  const off = { key: 'x', value: 'saved', type: 'default', enabled: false };

  it.each([
    ['renamed', { ...before, name: 'Dev 2' }],
    ['with a variable turned off', { ...before, values: [...before.values, off] }],
    ['with a variable made secret', { ...before, values: [{ ...before.values[0], type: 'secret' }] }],
  ])('deleted on GitHub, %s here: stays here and says so', (_what, mine) => {
    const r = rebaseEnvironments([mine], [], b);
    expect([r.merged, r.incomingNames, r.keptMineNames]).toEqual([[mine], [], [mine.name]]);
  });

  it('deleted on GitHub and untouched here: leaves, even with a base from before names were recorded', () => {
    const mine = { ...before, values: [...before.values, off] };
    const old = Object.fromEntries(Object.entries(environmentHashes([mine])).filter(([k]) => !/::(name|off:|type:)/.test(k)));
    expect(rebaseEnvironments([before], [], b).merged).toEqual([]);
    expect(rebaseEnvironments([mine], [], old).merged).toEqual([]);
  });

  it('deleted here, changed on GitHub: stays deleted, reported as changed on both sides', () => {
    const r = rebaseEnvironments([], [env({ a: 'theirs' }, 'e1', 'Dev')], b);
    expect([r.merged, r.keptMineNames, r.outgoingNames]).toEqual([[], ['Dev'], []]);
    const same = rebaseEnvironments([], [before], b);
    expect([same.keptMineNames, same.outgoingNames]).toEqual([[], ['Dev']]);
  });

  it('the same for one variable', () => {
    const r = rebaseEnvironments([env({}, 'e1', 'Dev')], [env({ a: 'theirs' }, 'e1', 'Dev')], b);
    expect([r.merged[0].values, r.keptMineNames, r.outgoingNames]).toEqual([[], ['Dev › a'], []]);
  });
});

describe('mudou aqui, saiu (ou foi desligada) lá', () => {
  it('fica a minha, e avisa', () => {
    const from = [env({ a: '1', url: '1' })];
    const mine = [env({ a: '1', url: '2' })];
    const disabled = structuredClone(from);
    disabled[0].values[1].enabled = false;
    for (const theirs of [[env({ a: '1' })], disabled]) {
      const r = rebaseEnvironments(mine, theirs, environmentHashes(from));
      expect([valuesOf(r.merged).url, r.keptMineNames]).toEqual(['2', ['tst › url']]);
    }
  });
});

describe('secret de variável desligada', () => {
  const v = (value: string, type: string): Environment[] => [{ id: 'e1', name: 'tst', values: [{ key: 'K', value, type, enabled: false }] }];
  const from = environmentHashes(v('1', 'default'));

  it('marcado lá chega aqui; marcado aqui aparece pra enviar', () => {
    const theirs = rebaseEnvironments(v('1', 'default'), v('1', 'secret'), from);
    expect([theirs.merged[0].values[0].type, theirs.incomingNames]).toEqual(['secret', ['tst › K']]);
    const mine = rebaseEnvironments(v('1', 'secret'), v('1', 'default'), from);
    expect([mine.merged[0].values[0].type, mine.outgoingNames]).toEqual(['secret', ['tst › K']]);
  });

  it('cada lado pode ter mudado um: valor de um, secret do outro', () => {
    expect(rebaseEnvironments(v('2', 'default'), v('1', 'secret'), from).merged[0].values[0]).toMatchObject({ value: '2', type: 'secret' });
    expect(rebaseEnvironments(v('1', 'secret'), v('2', 'default'), from).merged[0].values[0]).toMatchObject({ value: '2', type: 'secret' });
  });
});

describe('ordem das variáveis', () => {
  const e = (order: string) => [env(Object.fromEntries([...order].map(k => [k, '1'])))];
  const from = environmentHashes(e('abc'));
  const label = 'tst › variable order';
  const merge = (mine: string, theirs: string, b = from) => {
    const r = rebaseEnvironments(e(mine), e(theirs), b);
    return [r.merged[0].values.map(v => v.key).join(''), r.incomingNames, r.outgoingNames, r.keptMineNames];
  };

  it('a do colega chega, a minha aparece pra enviar, e dos dois fica a minha com aviso', () => {
    expect(merge('abc', 'cab')).toEqual(['cab', [label], [], []]);
    expect(merge('cab', 'abc')).toEqual(['cab', [], [label], []]);
    expect(merge('cab', 'bca')).toEqual(['cab', [], [], [label]]);
    expect(merge('cab', 'cab')).toEqual(['cab', [], [], []]);
  });

  it('variável criada pelo colega no meio entra no lugar dela, sem contar como reordenação', () => {
    expect(merge('abc', 'axbc')).toEqual(['axbc', ['tst › x'], [], []]);
  });

  it('com base de antes de a ordem ser gravada vale a do GitHub', () => {
    const old = Object.fromEntries(Object.entries(from).filter(([k]) => !k.endsWith('::order')));
    expect(merge('abc', 'cab', old)[0]).toBe('cab');
  });

  it('recebida com uma variável minha ainda não enviada, a próxima do colega também entra', () => {
    const received = rebaseEnvironments(e('abcx'), e('cab'), from).merged;
    const adopted = { ...from, ...adoptedRemoteEnvBase(received, e('cab'), from).hashes };
    const r = rebaseEnvironments(received, e('bca'), adopted);
    expect(r.merged[0].values.map(v => v.key).filter(k => k !== 'x').join('')).toBe('bca');
    expect([r.incomingNames, r.keptMineNames]).toEqual([[label], []]);
  });

  it('descartar a minha volta pra do GitHub', () => {
    expect(discardHiddenDifference(e('cab'), e('abc'), label)[0].values.map(v => v.key).join('')).toBe('abc');
  });
});
