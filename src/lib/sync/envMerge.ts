import type { Environment, EnvironmentValue } from '@/app/types/Environment';
import { hashContent } from '@/lib/contentHash';
import {
  applyEnvironmentChanges,
  diffEnvironments,
  enabledByKey,
  matchEnvironments,
  variableType,
} from '@/lib/environmentDiff';
import type { NodeHashes } from '@/lib/syncBase';
import { isSessionToken, withoutSessionTokens } from '@/lib/jwt';
import { isLikelySecretValue, maskValue, maskValueAgainst } from '@/lib/secretScan';

// ─────────────────────────────────────────────────────────────────────────
// Merge dos ENVIRONMENTS no push, variável a variável.
//
// Antes o push mandava o arquivo do environment inteiro: quem enviasse por
// último apagava as variáveis que outra pessoa tinha criado ou mudado no
// meio. Agora, com a base (hash de cada variável na última sincronização):
//
//   mudou só lá  → entra o valor do GitHub;
//   mudou só aqui → fica o seu;
//   mudou dos dois lados (ou sem base) → fica o SEU, sem perguntar.
//
// O último caso não abre revisão de propósito: variável de environment muda
// sozinha o tempo todo (pm.environment.set grava token, id de reserva…), e
// perguntar a cada push sobre o `bearerToken` seria insuportável. Ficar com
// o seu é o que o push sempre fez — só que agora vale por variável, e não
// pelo environment inteiro.
//
// As chaves na base (mesmo registro das collections, ver syncBase):
//   env:<envId>         → o environment existia;
//   env:<envId>:<key>   → hash de valor + descrição da variável;
//   env:<envId>::type:<key> → 'secret' ou 'default';
//   env:<envId>::name   → hash do nome;
//   env:<envId>::off:<key> → hash das entradas DESABILITADAS dessa key;
//   env:<envId>::offtype:<key> → os tipos delas ('secret,default');
//   env:<envId>::order  → as entradas em ordem (JSON).
// ─────────────────────────────────────────────────────────────────────────

export const ENV_BASE_PREFIX = 'env:';

const envKey = (envId: string) => `${ENV_BASE_PREFIX}${envId}`;
const varKey = (envId: string, key: string) => `${ENV_BASE_PREFIX}${envId}:${key}`;
const nameKey = (envId: string) => varKey(envId, ':name');
// À parte do hash do valor: junto, a base de antes desta chave deixaria de
// valer pras variáveis secret, e a mudança do colega nelas seria sobrescrita.
const typeKey = (envId: string, key: string) => varKey(envId, `:type:${key}`);
const offKey = (envId: string, key: string) => varKey(envId, `:off:${key}`);
const offTypeKey = (envId: string, key: string) => varKey(envId, `:offtype:${key}`);
const orderKey = (envId: string) => varKey(envId, ':order');

/**
 * Prefixo das variáveis de UM environment na base, com o `:` final. Sem ele,
 * `env:<id>#1` também pegava `env:<id>#10`…`#19` (ids gerados pela posição
 * no arquivo): regravar um apagava a base dos outros. A chave do próprio
 * environment (`env:<id>`) é regravada junto com as variáveis.
 */
export const envVarsPrefix = (envId: string) => `${ENV_BASE_PREFIX}${envId}:`;

function varHash(value: EnvironmentValue): string {
  return hashContent({ value: String(value.value ?? ''), description: value.description ?? '' });
}

/** As entradas desabilitadas (valores guardados), por key. */
function disabledByKey(values: EnvironmentValue[] | undefined): Map<string, EnvironmentValue[]> {
  const map = new Map<string, EnvironmentValue[]>();
  for (const v of values ?? []) {
    if (v.key && !v.enabled) map.set(v.key, [...(map.get(v.key) ?? []), v]);
  }
  return map;
}

const offHash = (values: EnvironmentValue[] | undefined) =>
  values?.length ? hashContent(values.map(varHash)) : undefined;

const offTypes = (values: EnvironmentValue[] | undefined) => (values?.length ? values.map(variableType).join(',') : undefined);

/** Cada entrada pela key, ligada ou não, e a repetição dela: os ids são refeitos no pull. */
function entryIds(values: EnvironmentValue[] | undefined): string[] {
  const seen = new Map<string, number>();
  return (values ?? []).map(v => {
    const id = `${v.enabled ? 'on' : 'off'}:${v.key}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${id}#${n}`;
  });
}

const sameOrder = (a: string[], b: string[]) => {
  const inA = new Set(a);
  const inB = new Set(b);
  return a.filter(id => inB.has(id)).join('\n') === b.filter(id => inA.has(id)).join('\n');
};

/**
 * Quem reordenou as variáveis desde a base, pelas que existem nos três lados.
 * Base de antes de a ordem ser gravada: vale a do GitHub (nenhum envio a tinha
 * registrado, e perguntar em todo environment seria só ruído).
 */
function orderSide(recorded: string | undefined, mine: string[], theirs: string[]): 'mine' | 'theirs' | 'both' {
  if (recorded === undefined) return 'theirs';
  const base = new Set<string>(JSON.parse(recorded));
  const common = [...base].filter(id => mine.includes(id) && theirs.includes(id));
  if (sameOrder(common, mine) || sameOrder(mine.filter(id => base.has(id)), theirs)) return 'theirs';
  return sameOrder(common, theirs) ? 'mine' : 'both';
}

/** `values` na sequência de `order`; o que não está nela fica no lugar. */
function sortEntries(values: EnvironmentValue[], order: string[]): EnvironmentValue[] {
  const position = new Map(order.map((id, i) => [id, i]));
  const placed = entryIds(values).map((id, i) => ({ at: position.get(id), value: values[i] }));
  const sorted = placed.filter(p => p.at !== undefined).sort((a, b) => a.at! - b.at!);
  let next = 0;
  return placed.map(p => (p.at === undefined ? p.value : sorted[next++].value));
}

/** O tipo (secret ou não) difere: vale o do GitHub? Só lá mudou; sem base pra dizer, secret ganha. */
function takesRemoteType(base: NodeHashes | null, baseId: string, key: string, mine: EnvironmentValue, theirs: EnvironmentValue): boolean {
  if (variableType(mine) === variableType(theirs)) return false;
  const recorded = base?.[typeKey(baseId, key)];
  return recorded === undefined ? variableType(theirs) === 'secret' : variableType(mine) === recorded;
}

type EnvPair = { local?: Environment; remote?: Environment };

/**
 * Id com que a base conhece este environment. Casados pelo NOME (duas
 * máquinas que criaram "Dev" cada uma), o local e o do GitHub têm ids
 * diferentes — e a base gravada num pull fica com o id de lá. Procurar só
 * pelo id daqui não achava nada: toda variável virava "sem base, fica a
 * sua", a mudança do colega nunca chegava e o push seguinte a apagava.
 */
function baseIdOf(base: NodeHashes | null, pair: EnvPair | undefined, fallback: string): string {
  const ids = [pair?.local?.id, pair?.remote?.id].filter((id): id is string => !!id);
  return ids.find(id => base?.[envKey(id)] !== undefined) ?? fallback;
}

/** Hashes dos environments pra base da sincronização. */
export function environmentHashes(environments: Environment[] | null | undefined): NodeHashes {
  const out: NodeHashes = {};
  for (const env of environments ?? []) {
    if (!env?.id) continue;
    out[envKey(env.id)] = '1';
    out[nameKey(env.id)] = hashContent(env.name ?? '');
    out[orderKey(env.id)] = JSON.stringify(entryIds(env.values));
    for (const [key, values] of disabledByKey(env.values)) {
      out[offKey(env.id, key)] = offHash(values)!;
      out[offTypeKey(env.id, key)] = offTypes(values)!;
    }
    for (const [key, value] of enabledByKey(env.values)) {
      out[varKey(env.id, key)] = varHash(value);
      out[typeKey(env.id, key)] = variableType(value);
    }
  }
  return out;
}

/**
 * A base dos environments depois de trazer pra cá, ANTES do push, o que veio
 * do GitHub (rebaseEnvironments) — mesmo motivo de adoptedRemoteBase
 * (lib/syncBase): sem isto, se o commit falhasse, a variável que veio de lá
 * ficava aqui como se fosse sua, e o push seguinte desfazia o que o colega
 * mudou ou apagou depois.
 *
 * Onde o environment mesclado ficou igual ao do GitHub (pareados pelo id
 * ou pelo nome), a variável vira base. Variável que a base tinha e que não existe mais em
 * nenhum dos dois lados sai — só nos environments presentes dos dois lados:
 * `merged` e `remote` podem ser só um environment, e a ausência dos outros
 * não diz nada. Tokens de sessão nunca entram (sobem vazios, lib/jwt).
 */
export function adoptedRemoteEnvBase(
  merged: Environment[] | null | undefined,
  remote: Environment[] | null | undefined,
  base: NodeHashes | null
): { hashes: NodeHashes; dropKeys: string[] } {
  const remoteEnvs = withoutSessionTokens(remote ?? []);
  const hashes: NodeHashes = {};
  const dropKeys: string[] = [];
  // Pareados pelo id e, sem ele, pelo NOME (matchEnvironments): o mesmo
  // environment criado em duas máquinas tem um id aqui e outro lá. Pelo id
  // só, as chaves dos dois lados nunca batiam e a base dele não mudava —
  // ficava a de antes do merge, e a variável que veio do colega passava por
  // sua no push seguinte. As chaves vão no id que a base já usa pra ele
  // (o mesmo que rebaseEnvironments lê); sem nenhum, o daqui, que é o que
  // o push grava.
  for (const pair of matchEnvironments(merged ?? [], remoteEnvs)) {
    if (!pair.local?.id || !pair.remote) continue;
    const id = baseIdOf(base, pair, pair.local.id);
    const mergedHashes = environmentHashes([{ ...pair.local, id }]);
    const remoteHashes = environmentHashes([{ ...pair.remote, id }]);
    for (const [key, value] of Object.entries(remoteHashes)) {
      if (mergedHashes[key] === value && base?.[key] !== value) hashes[key] = value;
    }
    // A ordem é uma chave só: com uma variável minha ainda não enviada as listas
    // nunca seriam iguais, e a próxima reordenação do colega parecia conflito.
    const order = orderKey(id);
    if (base?.[order] !== remoteHashes[order] && sameOrder(entryIds(pair.local.values), entryIds(pair.remote.values))) hashes[order] = remoteHashes[order];
    // Variável que a base tinha e que não existe mais em nenhum dos dois
    // lados sai — só nos environments presentes dos dois lados: `merged` e
    // `remote` podem ser só um environment, e a ausência dos outros não diz
    // nada.
    if (!base) continue;
    const prefix = `${envKey(id)}:`;
    for (const key of Object.keys(base)) {
      if (key.startsWith(prefix) && mergedHashes[key] === undefined && remoteHashes[key] === undefined) dropKeys.push(key);
    }
  }
  return { hashes, dropKeys };
}

/**
 * Ids (do diffEnvironments) que, numa REVISÃO de environments, devem
 * começar em "Mine": variável sua alterada desde a base (ou sem base pra
 * dizer), e variável/environment que você apagou aqui. Sem isto a revisão
 * — que não tinha base nenhuma — marcava tudo como "usar a do GitHub", e
 * aplicar descartava a sua variável ainda não enviada.
 */
export function envKeepMineIds(
  local: Environment[] | null | undefined,
  remote: Environment[] | null | undefined,
  base: NodeHashes | null
): Set<string> {
  const out = new Set<string>();
  const pairs = new Map<string, EnvPair>();
  for (const pair of matchEnvironments(local ?? [], remote ?? [])) pairs.set(pair.local?.id ?? pair.remote!.id, pair);

  for (const node of diffEnvironments(local ?? [], remote ?? [])) {
    const envId = node.rootId;
    const baseId = baseIdOf(base, pairs.get(envId), envId);
    if (node.kind !== 'variable') {
      // Environment só lá que a base conhece: você o apagou aqui.
      if (node.change === 'added' && base?.[envKey(baseId)] !== undefined) out.add(node.id);
      continue;
    }
    const key = node.path[node.path.length - 1];
    const recorded = base?.[varKey(baseId, key)];
    if (node.change === 'added') {
      if (recorded !== undefined) out.add(node.id); // apagada aqui
      continue;
    }
    if (node.change === 'modified') {
      const pair = pairs.get(envId);
      const localValue = pair?.local ? enabledByKey(pair.local.values).get(key) : undefined;
      const remoteValue = pair?.remote ? enabledByKey(pair.remote.values).get(key) : undefined;
      // Só o tipo mudou: a base do valor não diz de quem foi.
      if (localValue && remoteValue && varHash(localValue) === varHash(remoteValue)) {
        if (!takesRemoteType(base, baseId, key, localValue, remoteValue)) out.add(node.id);
      } else if (recorded === undefined || !localValue || varHash(localValue) !== recorded) out.add(node.id);
    }
  }
  return out;
}

export interface EnvRebaseResult {
  merged: Environment[];
  /** Variáveis (ou environments inteiros) que vieram do GitHub. */
  incoming: number;
  /** Mudados dos dois lados: ficou o valor daqui. */
  keptMine: number;
  /** Quais foram, "environment › variável" — pra dizer na mensagem do push. */
  keptMineNames: string[];
  /** O que veio do GitHub ("environment › variável"). */
  incomingNames: string[];
  /** O que é seu e segue no push. */
  outgoingNames: string[];
  /**
   * Tokens de sessão ("environment › variável") que diferem do GitHub e
   * ficam de fora: são de cada pessoa e sobem vazios (lib/jwt). Só pra Central
   * dizer por que não aparecem em "Para enviar".
   */
  sessionTokenNames: string[];
  /**
   * O valor de cada lado, por nome ("environment › variável") — o que a
   * Central mostra no diff de cada linha. Environment inteiro (só de um lado)
   * vem como "chave = valor", uma variável por linha. Sem tokens de sessão.
   */
  values: Record<string, { local?: string; remote?: string }>;
}

/**
 * Os dois valores de uma variável como a Central os mostra: variável secret, ou
 * com nome e valor de credencial, sai mascarada.
 */
function shownValues(mine: EnvironmentValue | undefined, theirs: EnvironmentValue | undefined) {
  const secret = [mine, theirs].some(v => v && (variableType(v) === 'secret' || isLikelySecretValue(v.key, v.value)));
  if (!secret) return { local: mine?.value, remote: theirs?.value };
  return {
    local: mine && maskValue(mine.value ?? ''),
    remote: theirs && maskValueAgainst(theirs.value ?? '', mine ? [mine.value ?? ''] : []),
  };
}

/** O conteúdo de um environment nos dois lados como texto, pro diff de um environment inteiro. */
function envsAsText(mine: Environment | undefined, theirs: Environment | undefined) {
  const here = enabledByKey(mine?.values);
  const there = enabledByKey(theirs?.values);
  const text = (values: Map<string, EnvironmentValue>, side: 'local' | 'remote') =>
    [...values.keys()].map(key => `${key} = ${shownValues(here.get(key), there.get(key))[side] ?? ''}`).join('\n');
  return { local: mine && text(here, 'local'), remote: theirs && text(there, 'remote') };
}

/**
 * O nome do environment, a ordem e as variáveis desabilitadas, que o diff não compara:
 * o que o colega renomeou, criou ou apagou ali nunca chegava, e o push
 * seguinte (que leva o arquivo inteiro) desfazia no GitHub.
 *
 * Mesma regra das variáveis: mudou só lá, entra; mudou aqui, fica o seu.
 * `merged` é `local` com as variáveis já decididas (pela mescla ou pela
 * revisão, que também não mostra nada disto).
 */
export function withNamesAndDisabled(
  merged: Environment[],
  local: Environment[],
  remote: Environment[],
  base: NodeHashes | null,
  came: (label: string, before: string | undefined, after: string | undefined) => void = () => undefined
): Environment[] {
  if (!base) return merged;
  const mergedById = new Map(merged.map(env => [env.id, env]));
  const changed = new Map<string, Environment>();

  for (const pair of matchEnvironments(local, withoutSessionTokens(remote))) {
    if (!pair.local || !pair.remote) continue;
    const { local: mine, remote: theirs } = pair;
    const current = mergedById.get(mine.id);
    const baseId = baseIdOf(base, pair, mine.id);
    if (!current || base[envKey(baseId)] === undefined) continue;
    let next = current;

    if (theirs.name && theirs.name !== mine.name && base[nameKey(baseId)] === hashContent(mine.name ?? '')) {
      next = { ...next, name: theirs.name };
      came(mine.name, mine.name, theirs.name);
    }

    const mineOff = disabledByKey(mine.values);
    const theirsOff = disabledByKey(theirs.values);
    const theirsOn = enabledByKey(theirs.values);
    for (const key of new Set([...mineOff.keys(), ...theirsOff.keys()])) {
      const mineList = mineOff.get(key);
      const theirsList = theirsOff.get(key);
      const here = offHash(mineList);
      const takeValues = here !== offHash(theirsList) && here === base[offKey(baseId, key)];
      // O tipo à parte do valor, como nas ligadas (takesRemoteType).
      const types = base[offTypeKey(baseId, key)];
      const sameCount = !!mineList && mineList.length === theirsList?.length;
      const takeTypes =
        sameCount && offTypes(mineList) !== offTypes(theirsList) &&
        (types === undefined ? theirsList!.some(v => variableType(v) === 'secret') : types === offTypes(mineList));
      if (!takeValues && !takeTypes) continue;
      // Desligada lá e mudada aqui: ficou a sua, ligada — sem uma segunda
      // entrada com a de lá.
      if (enabledByKey(next.values).has(key) && !theirsOn.has(key)) continue;
      const typed = sameCount ? (takeTypes ? theirsList! : mineList) : null;
      const list = (takeValues ? theirsList : mineList)?.map((v, i) => (typed ? { ...v, type: typed[i].type } : v));
      next = { ...next, values: withDisabled(next.values, key, list) };
      const shown = shownValues(mineList?.[0], theirsList?.[0]);
      came(`${mine.name} › ${key}`, shown.local, shown.remote);
    }

    const mineOrder = entryIds(mine.values);
    const theirsOrder = entryIds(theirs.values);
    if (orderSide(base[orderKey(baseId)], mineOrder, theirsOrder) === 'theirs') {
      const values = sortEntries(next.values, theirsOrder);
      if (values.some((v, i) => v !== next.values[i])) {
        next = { ...next, values };
        // Só uma variável nova entrando no lugar dela: já está na lista.
        if (!sameOrder(mineOrder, entryIds(values))) came(`${mine.name} › ${ORDER_LABEL}`, orderText(mine), orderText(theirs));
      }
    }
    if (next !== current) changed.set(mine.id, next);
  }
  return changed.size > 0 ? merged.map(env => changed.get(env.id) ?? env) : merged;
}

/** As entradas desabilitadas de `key` passam a ser estas. */
function withDisabled(values: EnvironmentValue[], key: string, theirs: EnvironmentValue[] | undefined): EnvironmentValue[] {
  const isOld = (v: EnvironmentValue) => v.key === key && !v.enabled;
  const at = values.findIndex(isOld);
  const out = values.filter(v => !isOld(v));
  out.splice(at < 0 ? out.length : at, 0, ...(theirs ?? []).map(v => ({ ...v, id: crypto.randomUUID() })));
  return out;
}

const ORDER_LABEL = 'variable order';
const orderText = (env: Environment) => env.values.map(v => v.key).join('\n');

/** Uma diferença que o diff de environments não mostra: o nome (sem `key`), uma variável desligada ou a ordem. */
interface HiddenDifference {
  local: Environment;
  remote: Environment;
  key?: string;
  order?: true;
}

export function hiddenDifferences(local: Environment[], remote: Environment[]): HiddenDifference[] {
  const out: HiddenDifference[] = [];
  for (const pair of matchEnvironments(withoutSessionTokens(local), withoutSessionTokens(remote))) {
    if (!pair.local || !pair.remote) continue;
    const { local: mine, remote: theirs } = pair;
    if ((mine.name ?? '') !== (theirs.name ?? '')) out.push({ local: mine, remote: theirs });
    const mineOff = disabledByKey(mine.values);
    const theirsOff = disabledByKey(theirs.values);
    for (const key of new Set([...mineOff.keys(), ...theirsOff.keys()])) {
      if (
        offHash(mineOff.get(key)) !== offHash(theirsOff.get(key)) ||
        offTypes(mineOff.get(key)) !== offTypes(theirsOff.get(key))
      ) out.push({ local: mine, remote: theirs, key });
    }
    if (!sameOrder(entryIds(mine.values), entryIds(theirs.values))) out.push({ local: mine, remote: theirs, order: true });
  }
  return out;
}

const hiddenLabel = (name: string, { key, order }: HiddenDifference) => {
  const what = order ? ORDER_LABEL : key;
  return what === undefined ? name : `${name} › ${what}`;
};

/** Descartar uma dessas: `local` com o nome, a variável desligada ou a ordem do GitHub. */
export function discardHiddenDifference(local: Environment[], remote: Environment[], label: string): Environment[] {
  const found = hiddenDifferences(local, remote).find(d => hiddenLabel(d.local.name, d) === label);
  if (!found) return local;
  const { key, order, remote: theirs } = found;
  return local.map(env => {
    if (env.id !== found.local.id) return env;
    if (order) return { ...env, values: sortEntries(env.values, entryIds(theirs.values)) };
    return key === undefined
      ? { ...env, name: theirs.name }
      : { ...env, values: withDisabled(env.values, key, disabledByKey(theirs.values).get(key)) };
  });
}

/**
 * Põe em `result` o que ainda difere depois da mescla e só o push resolve: sem
 * isto, renomear um environment ou mudar uma variável desligada deixava a
 * Central dizendo "tudo sincronizado", sem botão pra enviar.
 */
function listHidden(result: EnvRebaseResult, local: Environment[], remote: Environment[], base: NodeHashes | null): void {
  const listed = new Set([...result.incomingNames, ...result.outgoingNames, ...result.keptMineNames]);
  // O nome DAQUI, como nas outras linhas: o de lá pode ter acabado de entrar.
  const names = new Map(local.map(env => [env.id, env.name]));
  for (const difference of hiddenDifferences(result.merged, remote)) {
    const { local: mine, remote: theirs, key, order } = difference;
    const label = hiddenLabel(names.get(mine.id) ?? mine.name, difference);
    if (listed.has(label)) continue;
    const baseId = baseIdOf(base, { local: mine, remote: theirs }, mine.id);
    if (order) {
      const both = !!base && orderSide(base[orderKey(baseId)], entryIds(mine.values), entryIds(theirs.values)) === 'both';
      if (both) result.keptMine++;
      (both ? result.keptMineNames : result.outgoingNames).push(label);
      result.values[label] = { local: orderText(mine), remote: orderText(theirs) };
      continue;
    }
    const mineOff = key === undefined ? undefined : disabledByKey(mine.values).get(key);
    const theirsOff = key === undefined ? undefined : disabledByKey(theirs.values).get(key);
    const onlyType = key !== undefined && offHash(mineOff) === offHash(theirsOff);
    const recorded = base?.[key === undefined ? nameKey(baseId) : onlyType ? offTypeKey(baseId, key) : offKey(baseId, key)];
    const there = key === undefined ? hashContent(theirs.name ?? '') : onlyType ? offTypes(theirsOff) : offHash(theirsOff);
    if (base?.[envKey(baseId)] !== undefined && recorded !== there && !(onlyType && recorded === undefined)) {
      result.keptMine++;
      result.keptMineNames.push(label);
    } else result.outgoingNames.push(label);
    result.values[label] = key === undefined ? { local: mine.name, remote: theirs.name } : shownValues(mineOff?.[0], theirsOff?.[0]);
  }
}

export function rebaseEnvironments(
  local: Environment[] | null | undefined,
  remote: Environment[] | null | undefined,
  base: NodeHashes | null
): EnvRebaseResult {
  const result = mergeVariables(local, remote, base);
  // Conta como recebido: sem isto só o GitHub ficava com o tipo de lá, e o
  // push seguinte o desfazia com o daqui.
  result.merged = withTypes(result.merged, local ?? [], remote ?? [], base, label => {
    if (result.incomingNames.includes(label)) return;
    result.incoming++;
    result.incomingNames.push(label);
  });
  result.merged = withNamesAndDisabled(result.merged, local ?? [], remote ?? [], base, (label, before, after) => {
    if (result.incomingNames.includes(label)) return;
    result.incoming++;
    result.incomingNames.push(label);
    result.values[label] = { local: before, remote: after };
  });
  listHidden(result, local ?? [], remote ?? [], base);
  return result;
}

/** O tipo é decidido à parte do valor: cada um pode ter mudado de um lado. */
function withTypes(
  merged: Environment[],
  local: Environment[],
  remote: Environment[],
  base: NodeHashes | null,
  came: (label: string) => void
): Environment[] {
  const pairs = new Map(matchEnvironments(local, remote).flatMap(p => (p.local && p.remote ? [[p.local.id, p] as const] : [])));
  return merged.map(env => {
    const pair = pairs.get(env.id);
    if (!pair) return env;
    const mine = enabledByKey(pair.local!.values);
    const theirs = enabledByKey(pair.remote!.values);
    let changed = false;
    const values = env.values.map(v => {
      const here = v.enabled ? mine.get(v.key) : undefined;
      const there = theirs.get(v.key);
      if (!here || !there) return v;
      const theirsWins = takesRemoteType(base, baseIdOf(base, pair, env.id), v.key, here, there);
      if (theirsWins) came(`${pair.local!.name} › ${v.key}`);
      const type = theirsWins ? variableType(there) : here.type;
      if (type === v.type) return v;
      changed = true;
      return { ...v, type };
    });
    return changed ? { ...env, values } : env;
  });
}

function mergeVariables(
  local: Environment[] | null | undefined,
  remote: Environment[] | null | undefined,
  base: NodeHashes | null
): EnvRebaseResult {
  const localEnvs = local ?? [];
  // O lado do GitHub sem token de sessão: um arquivo de antes de eles subirem
  // vazios ainda pode ter o token de alguém. Assim a variável que só existe
  // lá chega aqui (vazia) em vez de ser ignorada inteira — e nunca com o
  // token de outra pessoa.
  const remoteEnvs = withoutSessionTokens(remote ?? []);

  // Os dois lados de cada environment, pelo id que o diff usa (o local).
  const pairs = new Map<string, EnvPair>();
  for (const pair of matchEnvironments(localEnvs, remoteEnvs)) {
    pairs.set(pair.local?.id ?? pair.remote!.id, pair);
  }

  // Token de sessão não entra no merge: o push o sobe VAZIO (lib/jwt), então
  // "aqui tem o token, no GitHub está vazio" é o estado normal depois de todo
  // envio. Comparado, ele aparecia pra sempre em "Para enviar" (e como
  // "mantive a sua" a cada push), por mais que se enviasse.
  const sessionTokenNames: string[] = [];
  const nodes = diffEnvironments(localEnvs, remoteEnvs).filter(node => {
    if (node.kind !== 'variable') return true;
    const pair = pairs.get(node.rootId);
    const key = node.path[node.path.length - 1];
    const localValue = pair?.local ? enabledByKey(pair.local.values).get(key)?.value : undefined;
    const remoteValue = pair?.remote ? enabledByKey(pair.remote.values).get(key)?.value : undefined;
    if (!isSessionToken(key, localValue) && !isSessionToken(key, remoteValue)) return true;
    sessionTokenNames.push(node.path.join(' › '));
    return false;
  });
  if (nodes.length === 0) {
    return { merged: localEnvs, incoming: 0, keptMine: 0, keptMineNames: [], incomingNames: [], outgoingNames: [], sessionTokenNames, values: {} };
  }
  // O que é seu: o mesmo critério da revisão (envKeepMineIds), menos o que
  // mudou dos dois lados (esse vai em keptMineNames).
  const mineIds = envKeepMineIds(localEnvs, remoteEnvs, base);

  // Algo deste lado do environment (variáveis, tipo, nome, desligadas) mudou desde a base?
  const changedSinceBase = (env: Environment, baseId: string) => {
    const differs = (key: string, now: string | undefined) => base?.[key] !== undefined && base[key] !== now;
    const off = disabledByKey(withoutSessionTokens([env])[0].values);
    return (
      // Token de sessão não conta: na base ele está vazio (não sobe), e com ele o
      // environment que o colega apagou nunca saía daqui e voltava pro GitHub.
      [...enabledByKey(env.values)].some(
        ([key, value]) =>
          !isSessionToken(key, value.value) &&
          (base?.[varKey(baseId, key)] !== varHash(value) || differs(typeKey(baseId, key), variableType(value)))
      ) ||
      differs(nameKey(baseId), hashContent(env.name ?? '')) ||
      // Base sem o nome é de antes de as desligadas entrarem nela: não diz nada.
      (base?.[nameKey(baseId)] !== undefined && [...off].some(([key, values]) => base[offKey(baseId, key)] !== offHash(values) || differs(offTypeKey(baseId, key), offTypes(values))))
    );
  };

  const accepted = new Set<string>();
  let incoming = 0;
  let keptMine = 0;
  const keptMineNames: string[] = [];
  const keep = (node: { path: string[] }) => {
    keptMine++;
    keptMineNames.push(node.path.join(' › '));
  };

  for (const node of nodes) {
    const envId = node.rootId;
    const pair = pairs.get(envId);
    const baseId = baseIdOf(base, pair, envId);
    const known = (key: string) => base?.[key] !== undefined;

    if (node.kind !== 'variable') {
      if (node.change === 'added') {
        // Só no GitHub: novo lá → entra; já existiu aqui → você apagou, fica apagado.
        if (!known(envKey(baseId))) {
          accepted.add(node.id);
          incoming++;
        } else if (pair?.remote && changedSinceBase(pair.remote, baseId)) {
          // Continua apagado, mas quem envia fica sabendo que lá mudou.
          keep(node);
        }
      } else if (node.change === 'removed') {
        // Só aqui: novo aqui → fica; apagado lá → sai, a não ser que você o tenha mudado.
        if (known(envKey(baseId)) && pair?.local && !changedSinceBase(pair.local, baseId)) {
          accepted.add(node.id);
          incoming++;
        } else if (known(envKey(baseId))) {
          keep(node);
        }
      }
      continue;
    }

    const key = node.path[node.path.length - 1];
    const recorded = base?.[varKey(baseId, key)];
    const localValue = pair?.local ? enabledByKey(pair.local.values).get(key) : undefined;
    const remoteValue = pair?.remote ? enabledByKey(pair.remote.values).get(key) : undefined;

    if (node.change === 'added') {
      // Só no GitHub: criada lá → entra; já existia → você apagou, fica apagada.
      if (recorded === undefined) {
        accepted.add(node.id);
        incoming++;
      } else if (remoteValue && varHash(remoteValue) !== recorded) keep(node);
      continue;
    }
    if (node.change === 'removed') {
      // Só aqui: apagada lá e intocada aqui → sai; senão fica.
      if (recorded !== undefined && localValue && varHash(localValue) === recorded) {
        accepted.add(node.id);
        incoming++;
      } else if (recorded !== undefined) keep(node); // mudou aqui, saiu (ou foi desligada) lá
      continue;
    }

    // Só o tipo (secret ou não) mudou.
    if (localValue && remoteValue && varHash(localValue) === varHash(remoteValue)) {
      if (takesRemoteType(base, baseId, key, localValue, remoteValue)) {
        accepted.add(node.id);
        incoming++;
      }
      continue;
    }

    // Alterada: vale quem mexeu; os dois (ou sem base) → fica a sua.
    if (recorded === undefined || !localValue || !remoteValue) {
      keep(node);
      continue;
    }
    const here = varHash(localValue) !== recorded;
    const there = varHash(remoteValue) !== recorded;
    if (there && !here) {
      accepted.add(node.id);
      incoming++;
    } else if (there && here) {
      keep(node);
    }
  }

  const label = (node: { path: string[] }) => node.path.join(' › ');
  const incomingNames = nodes.filter(n => accepted.has(n.id)).map(label);
  const keptSet = new Set(keptMineNames);
  const outgoingNames = nodes
    .filter(n => !accepted.has(n.id) && (mineIds.has(n.id) || n.change === 'removed') && !keptSet.has(label(n)))
    .map(label);
  // Os dois lados de cada linha listada, pro diff da Central. Os tokens de
  // sessão já saíram (dos dois lados) lá em cima.
  const values: EnvRebaseResult['values'] = {};
  for (const node of nodes) {
    const pair = pairs.get(node.rootId);
    if (node.kind === 'variable') {
      const key = node.path[node.path.length - 1];
      values[label(node)] = shownValues(
        pair?.local && enabledByKey(withoutSessionTokens([pair.local])[0].values).get(key),
        pair?.remote && enabledByKey(pair.remote.values).get(key)
      );
    } else {
      values[label(node)] = envsAsText(pair?.local && withoutSessionTokens([pair.local])[0], pair?.remote);
    }
  }
  return {
    merged: applyEnvironmentChanges(localEnvs, remoteEnvs, accepted),
    incoming, keptMine, keptMineNames, incomingNames, outgoingNames, sessionTokenNames, values,
  };
}

/**
 * Environments daqui casados com os do GitHub SÓ pelo nome (o mesmo "Dev"
 * criado em duas máquinas tem um id em cada uma): daqui → id de lá. Quem
 * chama troca o id daqui pelo de lá, e o caso especial de "id diferente"
 * some de todo o resto (base, pendência, merge). Só quando o id de lá não é
 * de outro environment daqui.
 */
export function remoteEnvIdAdoption(
  local: Environment[] | null | undefined,
  remote: Environment[] | null | undefined
): Map<string, string> {
  const out = new Map<string, string>();
  const localIds = new Set((local ?? []).map(e => e?.id).filter(Boolean));
  for (const pair of matchEnvironments(local ?? [], remote ?? [])) {
    const mine = pair.local?.id;
    const theirs = pair.remote?.id;
    if (!mine || !theirs || mine === theirs || localIds.has(theirs)) continue;
    out.set(mine, theirs);
  }
  return out;
}


/** O que muda na base quando environments daqui adotam o id de lá (remoteEnvIdAdoption). */
export function envBaseWithNewIds(
  base: NodeHashes | null,
  adopted: ReadonlyMap<string, string>
): { hashes: NodeHashes; dropKeys: string[] } {
  const hashes: NodeHashes = {};
  const dropKeys: string[] = [];
  for (const [from, to] of adopted) {
    // A base que já fala do id de lá (gravada num pull) é a que vale.
    if (!base || base[envKey(to)] !== undefined) continue;
    for (const [key, value] of Object.entries(base)) {
      if (key !== envKey(from) && !key.startsWith(`${envKey(from)}:`)) continue;
      hashes[envKey(to) + key.slice(envKey(from).length)] = value;
      dropKeys.push(key);
    }
  }
  return { hashes, dropKeys };
}
