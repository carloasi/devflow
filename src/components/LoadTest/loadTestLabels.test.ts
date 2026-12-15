import { describe, expect, it } from 'vitest';
import { chartSeries, stoppedLabel } from './loadTestLabels';
import type { LoadTestConfig, LoadTestSnapshot } from './types';

const snap = (i: number, rps = 10): LoadTestSnapshot =>
  ({ testId: 'T', elapsedMs: (i + 1) * 500, rpsCurrent: rps, requestsTotal: (i + 1) * 5, vusActive: i, done: false }) as LoadTestSnapshot;

describe('run parada', () => {
  const config = { flow: [], environment: {}, vus: 2, durationSecs: 30 } as LoadTestConfig;
  it('diz onde parou e o que estava previsto (antes: igual a uma completa)', () => {
    const summary = { ...snap(0), elapsedMs: 300, stopped: true, done: true };
    expect(stoppedLabel({ mode: 'duration', config, summary })).toBe('Stopped at 0.3 s of 30 s');
    expect(stoppedLabel({ mode: 'iterations', config, summary })).toBe('Stopped at 0.3 s, before all iterations ran');
    const ramp = { ...config, stages: [{ targetVus: 5, durationSecs: 10 }, { targetVus: 0, durationSecs: 5 }] };
    expect(stoppedLabel({ mode: 'ramp', config: ramp, summary })).toBe('Stopped at 0.3 s of 15 s');
    expect(stoppedLabel({ mode: 'duration', config, summary: { ...summary, stopped: undefined } })).toBeNull();
  });
});

describe('gráfico do teste inteiro', () => {
  it('teste de 5 min começa no início (antes: só os 60 s finais)', () => {
    const all = Array.from({ length: 600 }, (_, i) => snap(i));
    expect(chartSeries(all)).toBe(all);
    // 1 h de teste: 7200 snapshots viram no máximo 600 pontos, do começo ao fim.
    const hour = Array.from({ length: 7200 }, (_, i) => snap(i, i % 2 ? 20 : 0));
    const series = chartSeries(hour);
    expect(series.length).toBeLessThanOrEqual(600);
    expect(series[0].elapsedMs).toBe(6000); // fim da 1ª janela de 12 snapshots
    expect(series[series.length - 1].elapsedMs).toBe(3_600_000);
    // rps é a média da janela (0 e 20 alternados → 10), não o último valor.
    expect(series[0].rpsCurrent).toBe(10);
    // Acumulados vêm do último snapshot da janela.
    expect(series[0].requestsTotal).toBe(60);
  });
});

describe('cor dos códigos de status', () => {
  it('4xx, 5xx e erros sem resposta são falha (antes: só "error" ficava vermelho no painel)', async () => {
    const { statusCodeIsFailure } = await import('./loadTestLabels');
    for (const code of ['500', '404', '429', 'error', 'timeout', 'connection failed', 'invalid header']) {
      expect(statusCodeIsFailure(code)).toBe(true);
    }
    for (const code of ['200', '201', '204', '302']) expect(statusCodeIsFailure(code)).toBe(false);
  });
});

describe('checks (pm.test) no resumo', () => {
  it('% de pm.test que passou; null sem nenhum (ou histórico antigo)', async () => {
    const { checksSummary } = await import('./loadTestLabels');
    expect(checksSummary({ ...snap(0), checksPassed: 6, checksFailed: 3 })).toEqual({ passed: 6, failed: 3, total: 9, pct: (6 / 9) * 100 });
    expect(checksSummary(snap(0))).toBeNull();
    expect(checksSummary({ ...snap(0), checksPassed: 0, checksFailed: 0 })).toBeNull();
  });
});

describe('quebra de linha dos avisos no PDF', () => {
  it('linhas de até N caracteres, sem cortar palavras', async () => {
    const { wrapText } = await import('./loadTestPdfReport');
    const text = 'The token in {{msal}} ("Gerar token MSAL") expires in 50 min, before this test ends (60 min): requests after that will get 401.';
    const lines = wrapText(text, 40);
    expect(lines.every(l => l.length <= 40)).toBe(true);
    expect(lines.join(' ')).toBe(text);
    expect(wrapText('curto', 40)).toEqual(['curto']);
  });
});
