import { getLocalStore, saveLocalStore, clearLocalStorePrefix } from '@/lib/localStore';
import { LoadTestFlowStep, LoadTestRunRecord, LoadTestSnapshot } from './types';
import { scrubText } from '@/mcp/mcpCallLog';

// Persistência via o mesmo key/value store usado pras settings do app
// (backend Rust: save_local_store/get_local_store, gravado em settings.json).
// Uma chave por item testado, pra listar/comparar runs de UMA request/pasta
// sem carregar o histórico de todas as outras de uma vez.
const HISTORY_KEY_PREFIX = 'load_test_history:';
const MAX_HISTORY_PER_ITEM = 20;

function historyKey(itemId: string): string {
  return `${HISTORY_KEY_PREFIX}${itemId}`;
}

/**
 * O registro sem os VALORES do environment do teste — só os nomes. O config
 * guardava o environment inteiro (token, senhas, client secret) em texto puro no
 * settings.json e no JSON exportado, que o usuário costuma compartilhar.
 */
export function withoutEnvironmentValues(record: LoadTestRunRecord): LoadTestRunRecord {
  const environment = Object.fromEntries(Object.keys(record.config?.environment ?? {}).map(key => [key, '']));
  return {
    ...record,
    config: {
      ...record.config,
      environment,
      ...(Array.isArray(record.config?.flow) ? { flow: record.config.flow.map(withoutStepSecrets) } : {}),
    },
    ...(record.summary ? { summary: scrubSummaryTexts(record.summary) } : {}),
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Credencial escrita direto na request (token colado, senha de basic auth, chave
// num header, "password" no body): o fluxo ia inteiro pro settings.json e pro
// JSON exportado — só os valores do environment eram tirados. Agora vira •••; um
// {{nome}} fica, porque é só a referência.
// ─────────────────────────────────────────────────────────────────────────
const MASK = '•••';
const SECRET_HEADER = /auth|token|key|secret|password|senha|cookie|session|signature/i;
const isVariable = (value: string) => /^\s*\{\{[^{}]+\}\}\s*$/.test(value);
const maskLiteral = (value: string | undefined) => (value && !isVariable(value) ? MASK : value);
const scrubOptional = (value: string | undefined) => (value === undefined ? value : scrubText(value));

function withoutStepSecrets(step: LoadTestFlowStep): LoadTestFlowStep {
  return {
    ...step,
    url: scrubText(step.url ?? ''),
    headers: (step.headers ?? []).map(h => ({ ...h, value: SECRET_HEADER.test(h.key) ? maskLiteral(h.value) ?? '' : scrubText(h.value ?? '') })),
    ...(step.body !== undefined ? { body: scrubOptional(step.body) } : {}),
    ...(step.auth
      ? { auth: { ...step.auth, token: maskLiteral(step.auth.token), password: maskLiteral(step.auth.password), value: maskLiteral(step.auth.value) } }
      : {}),
    ...(step.preRequestScript !== undefined ? { preRequestScript: scrubOptional(step.preRequestScript) } : {}),
    ...(step.postResponseScript !== undefined ? { postResponseScript: scrubOptional(step.postResponseScript) } : {}),
  };
}

/**
 * As mensagens das amostras de erro de script e de pm.test sem segredo (JWT,
 * Bearer, api_key=, campo de senha em JSON). O motor já mascara na origem; isto
 * cobre os registros gravados antes disso e o que vier por outro caminho — elas
 * vão pro settings.json, pro JSON/PDF exportado e pelo MCP.
 */
export function scrubSummaryTexts(summary: LoadTestSnapshot, redact: (text: string) => string = scrubText): LoadTestSnapshot {
  return {
    ...summary,
    ...(summary.scriptErrorSamples ? { scriptErrorSamples: summary.scriptErrorSamples.map(s => ({ ...s, message: redact(s.message) })) } : {}),
    ...(summary.checkFailureSamples
      ? { checkFailureSamples: summary.checkFailureSamples.map(s => ({ ...s, name: redact(s.name), message: redact(s.message) })) }
      : {}),
  };
}

export async function loadLoadTestHistory(itemId: string): Promise<LoadTestRunRecord[]> {
  try {
    const raw = await getLocalStore(historyKey(itemId));
    return Array.isArray(raw) ? (raw as LoadTestRunRecord[]) : [];
  } catch {
    return [];
  }
}

// Adiciona um registro no topo da lista (mais recente primeiro) e recorta
// pro limite máximo, pra não deixar o settings.json crescer sem limite.
export async function appendLoadTestHistory(
  record: LoadTestRunRecord
): Promise<LoadTestRunRecord[]> {
  const existing = await loadLoadTestHistory(record.itemId);
  // Sem os valores do environment, inclusive os registros antigos que os tinham.
  const updated = [record, ...existing].slice(0, MAX_HISTORY_PER_ITEM).map(withoutEnvironmentValues);
  await saveLocalStore(historyKey(record.itemId), updated);
  return updated;
}

export async function deleteLoadTestHistoryRecord(
  itemId: string,
  recordId: string
): Promise<LoadTestRunRecord[]> {
  const existing = await loadLoadTestHistory(itemId);
  const updated = existing.filter(r => r.id !== recordId).map(withoutEnvironmentValues);
  await saveLocalStore(historyKey(itemId), updated);
  return updated;
}

export async function clearLoadTestHistory(itemId: string): Promise<void> {
  await saveLocalStore(historyKey(itemId), []);
}

// Limpa o histórico de load test de TODOS os itens de uma vez (usado pelo
// "Clear all history" das settings) — diferente de clearLoadTestHistory,
// que só zera um item específico.
export async function clearAllLoadTestHistory(): Promise<void> {
  await clearLocalStorePrefix(HISTORY_KEY_PREFIX);
}

// Exporta um registro (ou o resumo de uma run ao vivo ainda não salva) como
// JSON num arquivo escolhido pelo usuário — mesmo padrão do "Export
// Collection" (save() + writeTextFile()).
export async function exportLoadTestRecord(record: LoadTestRunRecord): Promise<void> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeTextFile } = await import('@tauri-apps/plugin-fs');

  const safeName = record.itemName.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60) || 'load-test';
  const dateStamp = record.startedAt.slice(0, 19).replace(/[:T]/g, '-');

  const filePath = await save({
    defaultPath: `${safeName}_${dateStamp}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!filePath) return;

  await writeTextFile(filePath, JSON.stringify(withoutEnvironmentValues(record), null, 2));
}
