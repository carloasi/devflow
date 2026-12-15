import type { LoadTestConfig, LoadTestSnapshot } from './types';

// Inicia um teste de carga com a escuta JÁ registrada. Antes o painel mandava
// iniciar e só depois escutava: um teste curto (1 VU, 1 iteração, ou URL que
// recusa a conexão na hora) mandava o "load-test-done" antes da escuta existir —
// a tela ficava em "rodando" pra sempre, sem resumo e sem ir pro histórico.
// O run_load_test do MCP já fazia assim.

type Listen = <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void>;
type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export async function startLoadTestListening(
  api: { invoke: Invoke; listen: Listen },
  config: LoadTestConfig,
  onProgress: (snapshot: LoadTestSnapshot) => void,
  onDone: (snapshot: LoadTestSnapshot) => void
): Promise<{ testId: string; unlisten: () => void }> {
  // Até o start devolver o id, guarda o que chegar; depois, só o deste teste
  // (o MCP pode estar rodando outro ao mesmo tempo).
  let testId: string | null = null;
  const early: { kind: 'progress' | 'done'; snapshot: LoadTestSnapshot }[] = [];
  let finished = false;
  const deliver = (kind: 'progress' | 'done', snapshot: LoadTestSnapshot) => {
    if (testId === null) {
      early.push({ kind, snapshot });
      return;
    }
    if (snapshot.testId !== testId || finished) return;
    if (kind === 'done') {
      finished = true;
      onDone(snapshot);
    } else onProgress(snapshot);
  };

  const unlistenProgress = await api.listen<LoadTestSnapshot>('load-test-progress', e => deliver('progress', e.payload));
  const unlistenDone = await api.listen<LoadTestSnapshot>('load-test-done', e => deliver('done', e.payload));
  const unlisten = () => {
    unlistenProgress();
    unlistenDone();
  };

  try {
    testId = await api.invoke<string>('start_load_test', { config });
  } catch (e) {
    unlisten();
    throw e;
  }
  for (const { kind, snapshot } of early.splice(0)) deliver(kind, snapshot);
  return { testId, unlisten };
}
