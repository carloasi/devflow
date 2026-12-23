import type { RunEntry, RunItemOutcome } from './runCollectionRequest';

// ─────────────────────────────────────────────────────────────────────────
// Decide se uma linha do Runner conta como falha, e monta o texto do motivo.
//
// A regra tem uma sutileza que vale explicar: **status HTTP de erro nem
// sempre é falha**. Um fluxo de teste negativo — "pagamento sem CPF tem que
// ser bloqueado" — espera 400. Tratar todo 4xx/5xx como falha deixava esse
// caso permanentemente vermelho, e um relatório que sempre acusa erro não
// informa mais nada.
//
// Quem decide, então, é a asserção. Quando a request tem pm.test(...), ela
// declarou o que se esperava, e o veredito é o das asserções. Sem nenhuma
// asserção não há declaração nenhuma, e aí 4xx/5xx volta a ser falha — senão
// um 500 de verdade passaria batido em silêncio.
//
// É a mesma semântica do Newman: o resultado vem das asserções, não do
// código de status.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Os testes que olharam a RESPOSTA — os do Post-response. Um pm.test do
 * Pre-request ("o localizador existe") roda antes do envio e não sabe nada do
 * status; deixar ele "declarar" um 500 como esperado escondia erro de verdade.
 */
export function responseTests(o: RunItemOutcome) {
  return o.tests.filter(t => t.phase !== 'pre-request');
}

/**
 * A regra, num lugar só — a tela do Runner, o run_collection, o get_last_run
 * e o explain_failure do MCP usam esta. Antes eram quatro cópias.
 */
export function outcomeFailed(o: RunItemOutcome): boolean {
  // Nem chegou a responder, ou o script quebrou: não há asserção que torne
  // isso intencional.
  if (o.status === 'error' || o.scriptError) return true;

  // Qualquer teste que falhou, de qualquer script, reprova.
  if (o.tests.some(t => !t.passed)) return true;

  // Tem asserção sobre a resposta: ela manda, inclusive pra transformar um
  // 400 em sucesso.
  if (responseTests(o).length > 0) return false;

  return o.httpStatus !== undefined && o.httpStatus >= 400;
}

/**
 * A falha que é da REQUEST, e não de uma asserção: não respondeu, o script
 * quebrou, ou um status de erro sem asserção que o declare esperado. O JUnit
 * usa isto pro caso "request" — antes ele entrava também quando só um
 * pm.test falhava, e a mesma falha contava duas vezes.
 */
export function requestFailed(o: RunItemOutcome): boolean {
  if (o.status === 'error' || o.scriptError) return true;
  return responseTests(o).length === 0 && o.httpStatus !== undefined && o.httpStatus >= 400;
}

export function hasFailureReason(entry: RunEntry): boolean {
  return !!entry.outcome && outcomeFailed(entry.outcome);
}

/**
 * As voltas que o passo já deu antes desta (setNextRequest em laço). Cada volta
 * substitui a anterior na lista: sem a conta, uma falha no meio do polling sumia.
 */
export function earlierPasses(previous: RunEntry | undefined): Pick<RunEntry, 'earlier'> {
  // Reenviada à mão (Send) com o run pausado: não é uma volta do laço.
  if (!previous?.outcome || previous.resent) return {};
  // Pulado não foi enviado: não é uma volta.
  if (previous.outcome.skipped) return previous.earlier ? { earlier: previous.earlier } : {};
  return {
    earlier: {
      passes: (previous.earlier?.passes ?? 0) + 1,
      failed: (previous.earlier?.failed ?? 0) + (hasFailureReason(previous) ? 1 : 0),
    },
  };
}

/** "×3 · 2 failed", contando a volta atual; vazio quando o passo rodou uma vez só. */
export function passesLabel(entry: RunEntry): string {
  if (!entry.earlier) return '';
  const passes = entry.earlier.passes + (entry.state === 'running' || (entry.outcome && !entry.outcome.skipped) ? 1 : 0);
  // Rodando, o resultado na linha ainda é o da volta anterior, já contada.
  const failed = entry.earlier.failed + (entry.state !== 'running' && hasFailureReason(entry) ? 1 : 0);
  return `×${passes}${failed > 0 ? ` · ${failed} failed` : ''}`;
}

/**
 * Texto completo (multi-linha) do motivo da falha.
 *
 * `includeBody` existe porque os dois usos querem coisas diferentes: o
 * relatório copiado e o JUnit precisam ser autossuficientes (quem lê não tem
 * a tela à mão), enquanto na linha expandida o corpo já aparece na seção
 * Response logo abaixo — repeti-lo empurraria o motivo pra fora da vista.
 */
export function failureReason(entry: RunEntry, includeBody = true): string {
  const o = entry.outcome;
  if (!o) return '';
  const lines: string[] = [];

  const failedTests = o.tests.filter(t => !t.passed);

  // Com teste de resposta, quem decide são os testes — o 400 de um cenário
  // negativo é o esperado. Antes o motivo abria com "HTTP 400" e quem lia
  // culpava o status, não o teste que falhou: agora os testes vêm primeiro e
  // a resposta depois, só como contexto.
  if (o.status !== 'error' && !o.scriptError && failedTests.length > 0 && responseTests(o).length > 0) {
    for (const t of failedTests) lines.push(`✗ ${t.name}${t.message ? `: ${t.message}` : ''}`);
    if (o.httpStatus !== undefined) {
      lines.push('');
      lines.push(`Response: HTTP ${o.httpStatus}`);
      if (includeBody && o.responseBodySnippet?.trim()) lines.push(o.responseBodySnippet.trim());
    }
    if (o.resolvedUrl) {
      lines.push('');
      lines.push(`URL: ${o.resolvedUrl}`);
    }
    return lines.join('\n');
  }

  if (o.status === 'error' && o.errorMessage) {
    lines.push(`Request failed: ${o.errorMessage}`);
  } else if (o.httpStatus !== undefined && o.httpStatus >= 400) {
    lines.push(`HTTP ${o.httpStatus}`);
    if (includeBody && o.responseBodySnippet?.trim()) {
      lines.push(o.responseBodySnippet.trim());
    }
  }

  // Sem isto, uma request que respondeu 200 e quebrou só numa asserção
  // produzia um motivo com a URL e mais nada — inútil no relatório copiado e
  // no JUnit, onde a lista de testes da tela não existe.
  if (failedTests.length > 0) {
    if (lines.length > 0) lines.push('');
    for (const t of failedTests) {
      lines.push(`✗ ${t.name}${t.message ? `: ${t.message}` : ''}`);
    }
  }

  if (o.scriptError) {
    if (lines.length > 0) lines.push('');
    lines.push(o.scriptError);
  }

  if (o.resolvedUrl) {
    lines.push('');
    lines.push(`URL: ${o.resolvedUrl}`);
  }

  return lines.join('\n');
}

/**
 * Status de erro que as asserções declararam esperado. A linha usa isto pra
 * mostrar "400 esperado" em vez de pintar de vermelho — sem isso um fluxo
 * negativo que passou fica visualmente idêntico a um que não rodou direito.
 */
export function isExpectedErrorStatus(entry: RunEntry): boolean {
  const o = entry.outcome;
  if (!o || o.scriptError || o.status === 'error') return false;
  if (responseTests(o).length === 0) return false;
  if (o.tests.some(t => !t.passed)) return false;
  return o.httpStatus !== undefined && o.httpStatus >= 400;
}
