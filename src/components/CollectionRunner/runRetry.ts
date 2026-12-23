import type { RunItemOutcome } from './runCollectionRequest';
import { outcomeFailed } from './runVerdict';

// ─────────────────────────────────────────────────────────────────────────
// Refazer um passo que falhou por INFRAESTRUTURA — e só por ela.
//
// Separa "o ambiente oscilou" de "a API está errada": um 504 do gateway ou
// um timeout num 5by5 lento não diz nada sobre a regra testada, e um run de
// 17 passos que cai no 15º por isso tem que ser refeito do zero.
//
// Deliberadamente estreito. Só conta como transitório:
// - a request não chegou a responder (rede, timeout, conexão recusada);
// - 429 — limite de requisições, com o Retry-After dizendo quanto esperar;
// - 502 / 503 / 504 — o gateway não conseguiu falar com o serviço.
// Um 500, um 400 (mesmo Navitaire.Request.Failed) ou um teste que falhou NÃO
// são refeitos: o serviço respondeu, e repetir um pagamento que talvez tenha
// sido processado criaria dado em dobro.
// ─────────────────────────────────────────────────────────────────────────

const NETWORK_ERROR = /timed?\s*out|timeout|connection|connect|dns|reset|refused|unreachable|EOF|error sending request|could not send the request|os error/i;
const GATEWAY_STATUS = new Set([429, 502, 503, 504]);
/** Teto da espera pedida por um 429 (Retry-After): mais que isso, falha. */
export const MAX_RETRY_AFTER_MS = 30_000;

/**
 * Quanto esperar antes da próxima tentativa: o Retry-After de um 429/503
 * (segundos ou data HTTP), até 30 s; sem ele, 1 s, 2 s, 3 s…
 */
export function retryDelayMs(o: RunItemOutcome, attempt: number, now = Date.now()): number {
  const header = o.responseHeaders?.['retry-after']?.trim();
  if (header && (o.httpStatus === 429 || o.httpStatus === 503)) {
    const seconds = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
    if (Number.isFinite(seconds)) return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, seconds));
  }
  return 1000 * attempt;
}

// POST e PATCH não são seguros de repetir: um timeout, uma conexão que caiu no
// meio ou um 502/503/504 do gateway podem ter chegado ao serviço e criado o
// pedido ou o pagamento sem a resposta voltar. Neles só conta como
// transitório o que comprovadamente NÃO saiu: o DNS não resolveu, a conexão
// foi recusada, o host não é alcançável.
const NOT_SENT = /dns|failed to lookup|refused|unreachable|error trying to connect|tcp connect|could not connect to the server/i;
const UNSAFE_TO_REPEAT = new Set(['POST', 'PATCH']);
// Tempo esgotado, nas mensagens do lib.rs: pode ter sido esperando a resposta.
// (A de sem limite configurado cita "DNS" só como palpite.) Também não contam
// como "não saiu", seja qual for a causa: a resposta que caiu no meio, a conexão
// já aberta que caiu no envio e a falha depois de um redirect (o primeiro
// servidor já tinha recebido).
const MAY_HAVE_ARRIVED = /^((Connection|Request) timed out|Could not (read the response body|send the request|[^\n—]* after a redirect))/i;

/**
 * A mensagem sem a URL, que o lib.rs inclui: um POST em /payments/refused ou
 * num host com "dns" parecia não ter saído, e um GET em /cancel, cancelado.
 */
function messageWithoutUrl(o: RunItemOutcome): string {
  const message = o.errorMessage ?? '';
  // A enviada primeiro: pode ter espaço ou não ter http://.
  return (o.resolvedUrl ? message.split(o.resolvedUrl).join('') : message).replace(/https?:\/\/[^\s"]+/gi, '');
}

export function isTransientFailure(o: RunItemOutcome, retryPut = true): boolean {
  // Passo de token: refazer o login pode abrir a janela da Microsoft de novo
  // a cada tentativa. A falha aparece uma vez, com o motivo.
  if (o.tokenStep) return false;
  const message = messageWithoutUrl(o);
  const method = (o.sentMethod ?? '').toUpperCase();
  // PUT só quando a pessoa deixou (Retry → "PUT too"): há API que cria com PUT.
  const unsafe = UNSAFE_TO_REPEAT.has(method) || (!retryPut && method === 'PUT');
  if (o.status === 'error') {
    // Só no começo: o Windows em português descreve a conexão derrubada (10054)
    // como "Foi forçado o cancelamento de uma conexão…", e ela não era refeita.
    if (/^(Request )?cancelled/i.test(message)) return false;
    // Erro de script é do script, não da rede — mesmo quando a mensagem tem
    // "connection", "reset" ou "timeout" ("x.reset is not a function"). Antes
    // o passo rodava de novo até 3 vezes, repetindo um pm.sendRequest do
    // Pre-request, e num POST nem a trava valia (o método não chega a ser
    // registrado antes do envio).
    if (/^(Pre-request|Post-response) script error/i.test(message)) return false;
    // "timed out" num erro de conexão (o connect estourou o tempo) também é
    // "não saiu" — mas um timeout esperando a RESPOSTA não é, e as mensagens
    // se misturam; num POST, só o que é claramente "não conectou" conta.
    return unsafe ? NOT_SENT.test(message) && !MAY_HAVE_ARRIVED.test(message) : NETWORK_ERROR.test(message);
  }
  // O status que os próprios testes esperavam (um cenário de limite de
  // requisições, ou de serviço fora) não é falha: refazer trocaria o resultado.
  return !unsafe && o.httpStatus !== undefined && GATEWAY_STATUS.has(o.httpStatus) && outcomeFailed(o);
}

/**
 * Roda o passo e, se a falha for transitória, tenta de novo até `retries`
 * vezes, esperando 1 s, 2 s, 3 s entre as tentativas. Cada tentativa começa
 * do MESMO environment (quem chama passa a função que roda o passo).
 * O resultado diz quantas tentativas levou (`attempts`, só quando > 1).
 */
export async function runWithRetry(
  run: () => Promise<RunItemOutcome>,
  retries: number,
  options: { shouldStop?: () => boolean; wait?: (ms: number) => Promise<void>; retryPut?: boolean } = {}
): Promise<RunItemOutcome> {
  const shouldStop = options.shouldStop ?? (() => false);
  const wait = options.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let attempt = 1;
  let outcome = await run();
  while (attempt <= retries && isTransientFailure(outcome, options.retryPut ?? true) && !shouldStop()) {
    await wait(retryDelayMs(outcome, attempt));
    if (shouldStop()) break;
    attempt++;
    outcome = await run();
  }
  return attempt > 1 ? { ...outcome, attempts: attempt } : outcome;
}
