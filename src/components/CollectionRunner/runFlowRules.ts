// ─────────────────────────────────────────────────────────────────────────
// Regras do laço de um run que a tela do Runner e o run_collection do MCP
// seguem juntos — antes o MCP tinha um laço próprio que ignorava o
// pm.execution.setNextRequest e, com vários flows, rodava a limpeza dos
// flows que nem tinham começado.
//
// "Unidade" é o que um passo encerra ou em que ele salta: a iteração e, com
// vários flows (subpastas), o flow dele — os outros são independentes.
// ─────────────────────────────────────────────────────────────────────────

/** pm.execution.setNextRequest: um laço sem fim de saltos vira falha. */
export const MAX_NEXT_REQUEST_JUMPS = 200;

/**
 * Onde o setNextRequest do passo `idx` manda o run: `null` vai pro fim da
 * unidade (o primeiro índice fora dela); um nome, pro passo com esse nome
 * EXATO na mesma unidade (pra frente ou pra trás). -1 = nenhum com o nome.
 */
export function nextRequestTarget<T>(
  items: T[],
  idx: number,
  next: string | null,
  sameUnit: (a: T, b: T) => boolean,
  nameOf: (item: T) => string
): number {
  const at = items[idx];
  if (next === null) {
    let target = idx + 1;
    while (target < items.length && sameUnit(items[target], at)) target++;
    return target;
  }
  return items.findIndex(item => sameUnit(item, at) && nameOf(item) === next);
}

/** O primeiro índice depois de `idx` que já é de outra unidade. */
export function endOfUnit<T>(items: T[], idx: number, sameUnit: (a: T, b: T) => boolean): number {
  let j = idx + 1;
  while (j < items.length && sameUnit(items[j], items[idx])) j++;
  return j;
}

/**
 * A unidade de um passo num run com vários flows: o flow dele. Um passo SOLTO
 * NA RAIZ (fora de qualquer subpasta — o "Token" compartilhado antes dos
 * cenários) não é um flow à parte: é do run inteiro. Antes ele contava como
 * mais um flow independente, e a falha dele parava só a raiz — os cenários
 * seguiam com o token velho e criavam reserva de verdade.
 * `flowOf` devolve '' pro passo da raiz.
 */
export function makeSameUnit<T>(
  flowOf: (item: T) => string,
  multiFlow: boolean,
  sameIteration: (a: T, b: T) => boolean = () => true
): (item: T, of: T) => boolean {
  return (item, of) => sameIteration(item, of) && (!multiFlow || flowOf(of) === '' || flowOf(item) === flowOf(of));
}

/**
 * Limpeza ("Always run") quando a unidade para: só os passos do MESMO flow —
 * a falha de um passo da raiz não roda a limpeza dos cenários que nem
 * começaram (ela usaria o {{bookingId}} de outro cenário ou de um run velho).
 */
export function cleanupBelongs<T>(flowOf: (item: T) => string, multiFlow: boolean, item: T, of: T): boolean {
  return !multiFlow || flowOf(item) === flowOf(of);
}

/**
 * Um salto que não dá pra cumprir (nome que não existe, laço sem fim) é falha
 * do passo que o pediu. Antes o run só parava ali, sem falha nenhuma: o aviso
 * dizia "all passed" e o JUnit saía verde com metade do flow sem rodar.
 */
export function withJumpError<O extends { scriptError?: string }>(outcome: O, message: string): O {
  return { ...outcome, scriptError: outcome.scriptError ? `${outcome.scriptError}\n${message}` : message };
}

export const jumpLoopError = `setNextRequest loop — more than ${MAX_NEXT_REQUEST_JUMPS} jumps`;
export const jumpTargetError = (next: string | null) => `setNextRequest("${next}") — no step with that exact name`;
