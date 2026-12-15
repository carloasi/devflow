import { CollectionItem } from '@/app/types/CollectionItem';
import { describeToken, isTokenStep, tokenVariableName } from '@/lib/oauth2Token';
import { runCollectionRequest, type ApproveUrl, RunItemOutcome } from '@/components/CollectionRunner/runCollectionRequest';
import { buildFlowSteps } from './buildFlowSteps';
import { invoke } from '@tauri-apps/api/core';

// ─────────────────────────────────────────────────────────────────────────
// Passos de token (OAuth 2.0 sem URL) num teste de carga.
//
// O motor de carga só sabe mandar HTTP, e um passo de token não é um envio: é
// a configuração do login MSAL/Azure AD que enche {{msal}} pros passos
// seguintes. Antes o flow inteiro era recusado com "empty URL" — justamente os
// fluxos de Grupos, que todos começam assim.
//
// Aqui o token é obtido UMA vez, antes da carga (reaproveitando o que ainda
// vale, como o Runner faz), entra no environment do teste e o passo sai do
// flow. Todas as VUs usam o mesmo token, que é o que um login interativo
// permite de qualquer forma.
// ─────────────────────────────────────────────────────────────────────────

export interface TokenStepsResult {
  /** Requests que vão pro motor de carga, sem os passos de token. */
  requests: CollectionItem[];
  /** Environment de partida da carga, já com os tokens. */
  envMap: Record<string, string>;
  /** Um resultado por passo de token resolvido, na ordem do flow. */
  tokenSteps: { item: CollectionItem; outcome: RunItemOutcome }[];
  /** Token que vence antes do fim do teste (mesmo o novo): requests depois disso dão 401. */
  tokenWarnings: string[];
}

// Folga além da duração planejada: o token tem de valer o teste inteiro.
const TOKEN_VALIDITY_MARGIN_SECONDS = 300;

/**
 * Validade mínima do token pra um teste de carga: a duração planejada + folga.
 * Antes valia a regra do Runner (reaproveita se vale mais 5 min): num teste de
 * 30 min, um token que vencia em 10 virava 401 em massa nos 20 restantes.
 * Por iterações (sem duração prevista): undefined, a regra do Runner.
 */
export function loadTestTokenValidity(plannedSecs: number | null | undefined): number | undefined {
  return plannedSecs ? plannedSecs + TOKEN_VALIDITY_MARGIN_SECONDS : undefined;
}

/**
 * O que recusar ANTES do login dos passos de token: "só tem passo de token" e
 * URL vazia. Antes o painel fazia o login (request real) e gravava o token no
 * environment, e só então recusava. null = pode seguir.
 */
export function loadTestPrecheck(items: CollectionItem[], peakVus?: number, inUse = 0): string | null {
  const loadable = items.filter(item => !isTokenStep(item.request));
  if (loadable.length === 0) return 'This flow only has token steps — there is no request to put under load.';
  const grpc = grpcStepError(loadable);
  if (grpc) return grpc;
  const emptyUrl = loadable.find(r => !!r.request && r.protocol !== 'grpc' && !r.request.url?.trim());
  if (emptyUrl) return `"${emptyUrl.name}" has an empty URL.`;
  return peakVus === undefined ? null : flowVusError(loadable, peakVus, inUse);
}

/**
 * Passo gRPC no fluxo: o motor de carga só manda HTTP. Antes o passo saía do
 * fluxo em silêncio (buildFlowSteps) e, se gravava uma variável, os passos
 * seguintes falhavam sem explicação.
 */
export function grpcStepError(items: CollectionItem[]): string | null {
  const grpc = items.find(item => item.protocol === 'grpc');
  return grpc
    ? `"${grpc.name}" is a gRPC request — the load test only sends HTTP. Run it in a separate flow, or test it without it.`
    : null;
}

// Os outros limites do motor (load_test.rs), também conferidos ANTES do login: o
// painel deixava passar 31 requests, 21 stages, stages somando 2 h ou 0 s e 11
// thresholds — o login (request real, token gravado) acontecia e só então o
// motor recusava.
export const MAX_FLOW_STEPS = 30;
export const MAX_STAGES = 20;
export const MAX_THRESHOLDS = 10;
export const MAX_DURATION_SECS = 3600;

export function loadTestLimitsError(options: {
  items: CollectionItem[];
  stages?: { targetVus: number; durationSecs: number }[];
  thresholds?: unknown[];
}): string | null {
  const steps = buildFlowSteps(options.items.filter(item => !isTokenStep(item.request))).length;
  if (steps > MAX_FLOW_STEPS) return `Flow limited to ${MAX_FLOW_STEPS} requests (got ${steps}).`;
  if (options.stages) {
    if (options.stages.length === 0) return 'Add at least one stage.';
    if (options.stages.length > MAX_STAGES) return `Limited to ${MAX_STAGES} stages (got ${options.stages.length}).`;
    const total = options.stages.reduce((acc, s) => acc + (Number(s.durationSecs) || 0), 0);
    if (total === 0) return 'Stages must add up to more than zero seconds.';
    if (total > MAX_DURATION_SECS) return `Total stages duration limited to ${MAX_DURATION_SECS} seconds (got ${total}).`;
    // Todos com 0 VUs: o teste rodava a duração inteira sem enviar nada.
    if (options.stages.every(s => !Number(s.targetVus))) {
      return 'Every stage has 0 VUs — nothing would be sent. Set a target above 0 in at least one stage.';
    }
  }
  if ((options.thresholds?.length ?? 0) > MAX_THRESHOLDS) {
    return `Limited to ${MAX_THRESHOLDS} thresholds (got ${options.thresholds!.length}).`;
  }
  return null;
}

// Mesmo limite do motor (MAX_FLOW_VUS em load_test.rs): com scripts ou mais de
// uma request, cada VU é uma thread com o runtime de scripts. O motor já recusava,
// mas só depois do login dos passos de token (uma request real, e o token gravado).
export const MAX_FLOW_VUS = 500;
export const MAX_VUS = 2000;

/** Recusa do limite de VUs do motor de fluxo, ou null. `items` sem os passos de token. */
export function flowVusError(items: CollectionItem[], peakVus: number, inUse = 0): string | null {
  const flow = buildFlowSteps(items.filter(item => !isTokenStep(item.request)));
  const usesFlowEngine = flow.length > 1 || flow.some(step => !!step.preRequestScript || !!step.postResponseScript);
  if (!usesFlowEngine) return null;
  if (peakVus > MAX_FLOW_VUS) {
    return `With scripts or a multi-request flow, at most ${MAX_FLOW_VUS} VUs run at the same time (got ${peakVus}). Use fewer VUs, or a single request without scripts (up to ${MAX_VUS}).`;
  }
  // Somados aos de outro teste em andamento (o motor reserva no start; antes a
  // recusa só vinha lá, depois do login e do token gravado).
  if (inUse + peakVus > MAX_FLOW_VUS) {
    return `Another load test with scripts or a multi-request flow is running with ${inUse} VUs: at most ${MAX_FLOW_VUS} such VUs run at the same time in the app (this one needs ${peakVus}). Wait for it to finish, stop it, or use fewer VUs.`;
  }
  return null;
}

/** VUs com script em uso no app (outros testes em andamento). 0 se não der pra saber. */
export async function flowVusInUse(): Promise<number> {
  try {
    const n = await invoke<number>('load_test_flow_vus_in_use');
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export async function resolveTokenSteps(
  items: CollectionItem[],
  envMap: Record<string, string>,
  // Cancelamento: para o login e não segue. minTokenValiditySeconds: ver
  // loadTestTokenValidity (o token velho só é reaproveitado se cobre o teste).
  options: { signal?: AbortSignal; minTokenValiditySeconds?: number; approveUrl?: ApproveUrl } = {}
): Promise<TokenStepsResult> {
  let env = envMap;
  const tokenSteps: TokenStepsResult['tokenSteps'] = [];
  const tokenWarnings: string[] = [];
  const requests: CollectionItem[] = [];

  for (const item of items) {
    if (!isTokenStep(item.request)) {
      requests.push(item);
      continue;
    }
    if (options.signal?.aborted) throw new Error('Cancelled by the client before the load started: nothing was sent.');
    const outcome = await runCollectionRequest(item, env, {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.approveUrl ? { approveUrl: options.approveUrl } : {}),
      ...(options.minTokenValiditySeconds ? { minTokenValiditySeconds: options.minTokenValiditySeconds } : {}),
    });
    if (options.signal?.aborted) throw new Error('Cancelled by the client before the load started: nothing was sent.');
    if (outcome.status === 'error') {
      throw new Error(`Could not get the token of "${item.name}": ${outcome.errorMessage ?? 'unknown error'}`);
    }
    env = outcome.envAfter;
    tokenSteps.push({ item, outcome });
    // Nem o token (novo ou reaproveitado) cobre o teste: avisa antes de começar.
    const variable = tokenVariableName(item.request);
    const left = variable && env[variable] ? describeToken(env[variable]).expiresInSeconds : undefined;
    const needed = options.minTokenValiditySeconds;
    if (needed && left !== undefined && left < needed - TOKEN_VALIDITY_MARGIN_SECONDS) {
      tokenWarnings.push(
        `The token in {{${variable}}} ("${item.name}") expires in ${Math.max(0, Math.round(left / 60))} min, before this test ends (${Math.round((needed - TOKEN_VALIDITY_MARGIN_SECONDS) / 60)} min): requests after that will get 401.`
      );
    }
  }

  return { requests, envMap: env, tokenSteps, tokenWarnings };
}
