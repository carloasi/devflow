/** Só pros testes: os comandos runner_history_* do Rust (storage_crypto.rs) num Map. */
export function fakeRunHistory(data: Map<string, unknown>, command: string, args?: unknown): unknown {
  const { kind, id, run } = (args ?? {}) as { kind: string; id: string; run: unknown };
  const key = `${kind}:${id}`;
  if (command === 'runner_history_save') data.set(key, run);
  if (command === 'runner_history_load') return data.get(key) ?? null;
  if (command === 'runner_history_delete') data.delete(key);
  if (command === 'runner_history_latest') {
    const runs = [...data].filter(([k]) => k.startsWith('lastRun:')).map(([, v]) => v as { finishedAt: string });
    return runs.sort((a, b) => (a.finishedAt < b.finishedAt ? 1 : -1))[0] ?? null;
  }
  return undefined;
}
