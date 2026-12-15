import type { LoadTestConfig, LoadTestMode, LoadTestSnapshot } from './types';

/** Duração planejada em segundos (null por iterações: não há tempo previsto). */
export function plannedSecs(mode: LoadTestMode, config: LoadTestConfig): number | null {
  if (mode === 'ramp') return (config.stages ?? []).reduce((acc, s) => acc + (s.durationSecs || 0), 0);
  if (mode === 'duration') return config.durationSecs ?? null;
  return null;
}

/**
 * "Stopped at 0.3 s of 30 s" pra uma run parada antes do fim; null se terminou
 * normalmente. Antes a run parada aparecia igual a uma completa (e aprovada).
 */
export function stoppedLabel(run: { mode: LoadTestMode; config: LoadTestConfig; summary: LoadTestSnapshot }): string | null {
  if (!run.summary.stopped) return null;
  const at = `${(run.summary.elapsedMs / 1000).toFixed(1)} s`;
  const planned = plannedSecs(run.mode, run.config);
  return planned != null ? `Stopped at ${at} of ${planned} s` : `Stopped at ${at}, before all iterations ran`;
}

// O gráfico ao vivo guardava só os 120 últimos snapshots (60 s): num teste de
// 5 min ele começava em ~4:00, e a rampa de VUs e o início sumiam. Agora o
// painel guarda a série toda e o gráfico recebe no máximo `max` pontos,
// juntando snapshots vizinhos.
export const MAX_CHART_POINTS = 600;

/**
 * A série inteira em até `max` pontos: cada ponto é o último snapshot da sua
 * janela (os acumulados e o tempo ficam certos), com o rps da janela em média
 * (senão um pico ou um vale de 0,5 s viraria o valor da janela toda).
 */
export function chartSeries(snapshots: LoadTestSnapshot[], max = MAX_CHART_POINTS): LoadTestSnapshot[] {
  if (snapshots.length <= max) return snapshots;
  const size = Math.ceil(snapshots.length / max);
  const out: LoadTestSnapshot[] = [];
  for (let i = 0; i < snapshots.length; i += size) {
    const window = snapshots.slice(i, i + size);
    const rps = window.reduce((acc, s) => acc + s.rpsCurrent, 0) / window.length;
    out.push({ ...window[window.length - 1], rpsCurrent: rps });
  }
  return out;
}

/**
 * O código de status conta como falha? Mesma regra do motor (counts_as_failure):
 * 4xx, 5xx e os códigos sem resposta ("error", "timeout", "connection failed",
 * "invalid header"). Antes o painel só pintava "error" de vermelho: um "500: 3200"
 * aparecia neutro, embora contasse na taxa de erro (o PDF já pintava).
 */
export function statusCodeIsFailure(code: string): boolean {
  return !/^\d+$/.test(code) || Number(code) >= 400;
}

/**
 * Os pm.test da run ("checks"): total e % que passou; null se nenhum rodou (ou
 * registro antigo, de antes de serem contados). Antes eram descartados sob carga.
 */
export function checksSummary(s: LoadTestSnapshot): { passed: number; failed: number; total: number; pct: number } | null {
  const passed = s.checksPassed ?? 0;
  const failed = s.checksFailed ?? 0;
  const total = passed + failed;
  return total > 0 ? { passed, failed, total, pct: (passed / total) * 100 } : null;
}
