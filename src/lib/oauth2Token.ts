import { invoke } from '@tauri-apps/api/core';
import { AuthorizationDetails } from '@/app/types/AuthorizationDetails';
import type { RequestDetails } from '@/app/types/CollectionItem';
import { hashText } from './contentHash';
import { executeOAuth2Flow, OAuth2CancelledError } from './executeOAuth2Flow';

// ─────────────────────────────────────────────────────────────────────────
// Token OAuth 2.0 (MSAL / Azure AD) fora da aba Authorization — usado pelo
// MCP (get_oauth2_token) e pelo Collection Runner. Mesmo fluxo do botão
// "Get New Access Token":
// janela de login + troca do código pelo token no Rust.
// ─────────────────────────────────────────────────────────────────────────

export interface OAuth2Config {
  authUrl: string;
  accessTokenUrl: string;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  scope: string;
  /** Vazio = authorization_code. */
  grantType: string;
}

const CLIENT_CREDENTIALS = 'client_credentials';

/** Os tipos que o app faz; o "with PKCE" do Postman é o login de sempre daqui. */
export function isSupportedGrantType(grantType: string): boolean {
  return ['', 'authorization_code', 'authorization_code_with_pkce', CLIENT_CREDENTIALS].includes(grantType);
}

// Lê a configuração OAuth 2.0 de uma request (auth.oauth2 é uma lista
// chave/valor, igual o Postman). `accessTokenField` é o campo Access Token
// cru — onde o token vai parar (normalmente "{{variavel}}").
/**
 * "Passo de token": auth OAuth 2.0 e URL vazia.
 *
 * Não é uma request quebrada — é como o app guarda uma configuração OAuth2. O
 * token vem do fluxo de autorização, nunca de um envio, e por isso não há URL.
 * Mora aqui porque três lugares precisam da mesma definição (o Runner, o
 * get_request e o run_request do MCP), e cada um com a sua acabaria
 * divergindo.
 */
export function isTokenStep(request: RequestDetails | undefined): boolean {
  return request?.auth?.type === 'oauth2' && !request?.url?.trim();
}

/**
 * Nome da variável onde o token é guardado, lido do campo Access Token.
 *
 * Só aceita `{{variavel}}`: o token gravado direto no campo iria para a
 * collection e, no push, para o GitHub.
 */
export function tokenVariableName(request: RequestDetails | undefined): string | null {
  const field = request?.auth?.oauth2?.find(e => e.key === 'accessToken' && e.enabled !== false)?.value ?? '';
  return field.trim().match(/^\{\{\s*([\w.-]+)\s*\}\}$/)?.[1] ?? null;
}

export function readOAuth2Config(
  auth: AuthorizationDetails | undefined,
  resolve: (text: string) => string
): { config: OAuth2Config; accessTokenField: string; missing: string[] } {
  const value = (key: string) =>
    String(auth?.oauth2?.find(entry => entry.key === key && entry.enabled !== false)?.value ?? '').trim();

  const grantType = value('grantType');
  // Client Credentials não tem login: nem Auth URL nem Callback URL.
  const signIn = grantType !== CLIENT_CREDENTIALS;

  const config: OAuth2Config = {
    authUrl: signIn ? resolve(value('authUrl')) : '',
    accessTokenUrl: resolve(value('accessTokenUrl')),
    clientId: resolve(value('clientId')),
    clientSecret: resolve(value('clientSecret')),
    callbackUrl: resolve(value('callbackUrl')),
    scope: resolve(value('scope')),
    grantType,
  };

  const missing = [
    signIn && !config.authUrl && 'Auth URL',
    !config.accessTokenUrl && 'Access Token URL',
    !config.clientId && 'Client ID',
    !config.clientSecret && 'Client Secret',
    signIn && !config.callbackUrl && 'Callback URL',
  ].filter(Boolean) as string[];

  return { config, accessTokenField: value('accessToken'), missing };
}

type TokenAnswer = { access_token?: string; expires_in?: number | null; error?: string; error_description?: string };

// Validade dos tokens obtidos pelo app: um token opaco (não JWT) não diz a dele,
// e sem isto cada run e cada linha de dados abria o login de novo. Guarda só um
// hash de 32 bits e o tamanho, nunca o token.
const EXPIRY_KEY = 'devflow_token_expiry';
const tokenKey = (token: string) => `${hashText(token)}:${token.length}`;

function issuedExpiries(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(EXPIRY_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function rememberExpiry(token: string, expiresAt: number) {
  try {
    const valid = Object.entries(issuedExpiries()).filter(([, at]) => at > Date.now());
    localStorage.setItem(EXPIRY_KEY, JSON.stringify({ ...Object.fromEntries(valid), [tokenKey(token)]: expiresAt }));
  } catch {
    // Sem storage: o próximo uso faz login de novo.
  }
}

/** O Cancel: a chamada no Rust não para, mas ninguém mais espera por ela. */
function orCancelled<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new OAuth2CancelledError());
    if (signal.aborted) cancel();
    signal.addEventListener('abort', cancel, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

// O token pelo grant type da request: login + troca do código, ou direto
// (Client Credentials). Lança em caso de erro/cancelamento.
export async function requestOAuth2AccessToken(config: OAuth2Config, signal?: AbortSignal): Promise<string> {
  if (!isSupportedGrantType(config.grantType)) {
    throw new Error(`Grant type "${config.grantType}" is not supported. Use Authorization Code or Client Credentials.`);
  }
  const { accessTokenUrl, clientId, clientSecret, scope } = config;
  const client = { accessTokenUrl, clientId, clientSecret, scope };

  let pending: Promise<TokenAnswer>;
  if (config.grantType === CLIENT_CREDENTIALS) {
    pending = invoke<TokenAnswer>('request_client_credentials_token', client);
  } else {
    const { code, codeVerifier, redirectUri } = await executeOAuth2Flow(config, signal);
    pending = invoke<TokenAnswer>('exchange_code_for_token', { ...client, code, redirectUri, codeVerifier });
  }
  const tokenData = await orCancelled(pending, signal);
  if (!tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'The provider refused the authorization.');
  }
  if (tokenData.expires_in) rememberExpiry(tokenData.access_token, Date.now() + tokenData.expires_in * 1000);
  return tokenData.access_token;
}

export interface TokenInfo {
  // false: não é JWT legível (opaco) — só dá pra dizer que existe e, se foi
  // obtido pelo app, até quando vale.
  readable: boolean;
  expiresAt?: string;
  expiresInSeconds?: number;
  user?: string;
  name?: string;
  audience?: string;
  scopes?: string[];
  roles?: string[];
  tenantId?: string;
  appId?: string;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// Dados do token que ajudam a entender a autenticação (quem, pra qual API,
// até quando) SEM o token em si — é isso que o MCP devolve ao agente.
export function describeToken(token: string, now = Date.now()): TokenInfo {
  const claims = decodeJwtPayload(token);
  const expiry = (at: number | undefined) =>
    at ? { expiresAt: new Date(at).toISOString(), expiresInSeconds: Math.round((at - now) / 1000) } : {};
  if (!claims) return { readable: false, ...expiry(issuedExpiries()[tokenKey(token)]) };

  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const exp = typeof claims.exp === 'number' ? claims.exp * 1000 : issuedExpiries()[tokenKey(token)];
  const scp = str(claims.scp);

  return {
    readable: true,
    ...expiry(exp),
    user: str(claims.upn) ?? str(claims.preferred_username) ?? str(claims.unique_name) ?? str(claims.email),
    name: str(claims.name),
    audience: Array.isArray(claims.aud) ? claims.aud.join(', ') : str(claims.aud),
    scopes: scp ? scp.split(' ') : undefined,
    roles: Array.isArray(claims.roles) ? claims.roles.map(String) : undefined,
    tenantId: str(claims.tid),
    appId: str(claims.azp) ?? str(claims.appid),
  };
}
