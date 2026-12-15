import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { makeRunRedactor } from './runRedaction';

// ─────────────────────────────────────────────────────────────────────────
// Export de uma execução do runner com o fluxo inteiro: cada passo com o que
// foi enviado, o que voltou, testes, variáveis gravadas, console e QUANDO
// rodou.
//
// Complementa o JUnit, que é pra CI e só carrega nome, duração e asserções.
// Este é pra gente: anexar num card, mandar pra quem mantém a API ou
// comparar dois runs — e pra isso o horário de cada passo importa (logs do
// servidor são procurados por horário, não por nome de request).
//
// Módulo puro, sem React nem Tauri, pra ser testável.
//
// Sem segredo: o arquivo é feito pra sair do app (card, outra equipe), e
// levava o token e a chave de assinatura de verdade — headers resolvidos,
// variáveis gravadas, a resposta do passo de token. Tudo passa pela mesma
// limpeza do relatório HTML (ver runRedaction).
// ─────────────────────────────────────────────────────────────────────────

export interface RunReportInput {
  collectionName: string;
  environmentName?: string;
  /** ISO. */
  startedAt?: string;
  /** ISO. */
  finishedAt?: string;
  entries: RunEntry[];
  /** Diz se o passo falhou — injetado pra usar o mesmo veredito da tela. */
  isFailure: (entry: RunEntry) => boolean;
  failureReason: (entry: RunEntry) => string;
  /** Flow (subpasta) do passo, quando o run tem vários — "Login" existe em cada um. */
  groupOf?: (entry: RunEntry) => string | undefined;
}

export function buildRunReport(input: RunReportInput) {
  const { entries, isFailure } = input;
  const ran = entries.filter(e => e.outcome);
  const failed = ran.filter(isFailure).length;
  // Pulado que falhou (skipRequest() depois de um pm.test que não passou) é
  // falha, como na tela e no JUnit — antes contava nos dois, e o "passed"
  // perdia um passo que tinha passado.
  const skipped = ran.filter(e => e.outcome!.skipped && !isFailure(e)).length;
  const tests = ran.flatMap(e => e.outcome!.tests);
  const r = makeRunRedactor(entries);

  // Sem os dois horários do run (gravado antes desta versão), a duração vem
  // dos passos — melhor um número aproximado que nenhum.
  // (Um passo reenviado depois do run não conta: o horário dele não é do run.)
  const startedAt = input.startedAt ?? ran.find(e => e.startedAt && !e.resent)?.startedAt;
  const finishedAt = input.finishedAt ?? [...ran].reverse().find(e => e.finishedAt && !e.resent)?.finishedAt;
  const durationMs =
    startedAt && finishedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : undefined;

  return {
    collection: input.collectionName,
    environment: input.environmentName ?? null,
    exportedAt: new Date().toISOString(),
    startedAt: startedAt ?? null,
    finishedAt: finishedAt ?? null,
    durationMs: durationMs ?? null,
    summary: {
      steps: entries.length,
      executed: ran.length,
      // 'pending' que sobrou = Stop no meio; sem isto um run interrompido
      // pareceria completo no arquivo.
      notExecuted: entries.length - ran.length,
      // Pulado pelo script (pm.execution): não foi enviado, não é "passou".
      skipped,
      passed: ran.length - failed - skipped,
      failed,
      tests: { total: tests.length, passed: tests.filter(t => t.passed).length },
    },
    steps: entries.map((e, index) => {
      const o = e.outcome;
      return {
        order: index + 1,
        iteration: e.iteration,
        rowLabel: e.rowLabel !== undefined ? r.text(e.rowLabel) : null,
        flow: input.groupOf?.(e) ?? null,
        name: e.name,
        method: o?.sentMethod ?? e.method ?? null,
        result: !o ? 'not-executed' : isFailure(e) ? 'failed' : o.skipped ? 'skipped' : 'passed',
        ...(o?.skipped ? { skipReason: o.skipReason ?? 'skipRequest' } : {}),
        startedAt: e.startedAt ?? null,
        finishedAt: e.finishedAt ?? null,
        responseTimeMs: o?.responseTime ?? null,
        failure: o && isFailure(e) ? r.text(input.failureReason(e)) : null,
        request: o && !o.skipped
          ? {
              url: o.resolvedUrl != null ? r.text(o.resolvedUrl) : null,
              headers: r.headers(o.sentHeaders),
              body: o.sentBody != null ? r.text(o.sentBody) : null,
            }
          : null,
        response: o && !o.skipped
          ? {
              status: o.httpStatus ?? null,
              error: o.errorMessage != null ? r.text(o.errorMessage) : null,
              sizeBytes: o.responseSize ?? null,
              body: o.fullResponseBody || o.responseBodySnippet ? r.text(o.fullResponseBody || o.responseBodySnippet) : null,
            }
          : null,
        tests: (o?.tests ?? []).map(t => ({ ...t, name: r.text(t.name), message: r.text(t.message) })),
        variablesSet: (o?.variablesSet ?? []).map(v => ({ ...v, value: r.variable(v.key, v.value) })),
        scriptError: o?.scriptError != null ? r.text(o.scriptError) : null,
        console: (o?.logs ?? []).map(l => ({ ...l, message: r.text(l.message) })),
      };
    }),
  };
}

export type RunReport = ReturnType<typeof buildRunReport>;
