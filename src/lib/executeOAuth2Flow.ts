// src/lib/executeOAuth2Flow.ts
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

interface OAuthCallbackPayload {
  code?: string;
  error?: string;
  error_description?: string;
}

interface OAuthResult {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateCodeVerifier(): string {
  const array = new Uint8Array(64);
  crypto.getRandomValues(array);
  return base64UrlEncode(array.buffer);
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(digest);
}

// Sem Callback URL na request: a registrada no Azure AD do Portal de Grupos.
const DEFAULT_REDIRECT_URI = 'https://portalgrupos-tst.azul.corp/api/auth/callback/azure-ad';

// Erro usado quando o próprio usuário desiste. Tem tipo próprio pra quem
// chama conseguir distinguir "falhou" de "cancelei", e não mostrar um toast de
// erro por uma ação deliberada.
export class OAuth2CancelledError extends Error {
  constructor() {
    super('OAuth flow cancelled');
    this.name = 'OAuth2CancelledError';
  }
}

export function isOAuth2Cancelled(err: unknown): boolean {
  return err instanceof OAuth2CancelledError;
}

export async function executeOAuth2Flow(
  config: { authUrl: string; clientId: string; scope: string; callbackUrl?: string },
  signal?: AbortSignal
): Promise<OAuthResult> {
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);

  // O provedor só aceita a callback registrada no client: a da request.
  const redirectUri = config.callbackUrl?.trim() || DEFAULT_REDIRECT_URI;

  // Sobre a URL como veio: a do Azure B2C já tem "?p=politica".
  let address: URL;
  try {
    address = new URL(config.authUrl);
  } catch {
    throw new Error('The Auth URL is not a valid address.');
  }
  const params: Record<string, string> = {
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: config.scope,
    response_mode: 'query',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  };
  for (const [key, value] of Object.entries(params)) if (value) address.searchParams.set(key, value);
  const authUrl = address.toString();

  return new Promise(async (resolve, reject) => {
    let unlisten: (() => void) | null = null;
    let onAbort: (() => void) | null = null;

    // Esta promise só se resolve quando o callback chega. Sem uma saída, fechar
    // a janela de login (ou simplesmente não concluir) deixava ela pendurada
    // pra sempre, e o botão preso em "Fetching Token...".
    const cleanup = () => {
      unlisten?.();
      unlisten = null;
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      onAbort = null;
    };

    if (signal?.aborted) {
      reject(new OAuth2CancelledError());
      return;
    }

    try {
      unlisten = await listen<OAuthCallbackPayload>('oauth-callback', (event) => {
        cleanup();

        if (event.payload.error) {
          reject(new Error(event.payload.error_description || event.payload.error));
          return;
        }
        if (event.payload.code) {
          resolve({ code: event.payload.code, codeVerifier, redirectUri });
        } else {
          reject(new Error('Callback received without a code.'));
        }
      });

      onAbort = () => {
        cleanup();
        // Fecha a janela de login junto: desistir no app e deixar a janela
        // aberta só confundiria, e um login concluído depois do cancelamento
        // dispararia um callback que ninguém mais espera.
        invoke('cancel_login_window').catch(() => {});
        reject(new OAuth2CancelledError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      // Cancelar enquanto o listener era registrado: o abort acima já não
      // dispararia, então checa de novo antes de abrir a janela.
      if (signal?.aborted) {
        onAbort();
        return;
      }

      await invoke('start_login_window', { authUrl, redirectUri });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
