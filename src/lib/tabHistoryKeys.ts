// Quais chaves de um update de Tab contam pro histórico de undo/redo
// (Ctrl+Z fora do Monaco) em AppLayout.tsx.
//
// requestBodyValue e scripts ficam de fora: só são editados dentro do
// Monaco (Body raw/GraphQL, Pre-request/Post-response), que já tem seu
// próprio undo/redo nativo. Contar essas duas aqui também criava dois
// históricos brigando pelo mesmo conteúdo — o onChange do Monaco dispara
// pra CADA mudança de valor, inclusive quando a mudança é o PRÓPRIO Ctrl+Z
// do Monaco desfazendo algo, então cada undo nativo empurrava um passo
// NOVO neste histórico (em vez de encolher nada) e zerava o redoStack da
// aba inteira. Resultado: um Ctrl+Z fora do editor (na URL, por exemplo)
// podia trazer de volta um texto que o Monaco tinha acabado de desfazer, e
// qualquer redo pendente de outro campo sumia só por ter digitado no body
// no meio do caminho.
export const HISTORY_IGNORED_KEYS = new Set([
  'response', 'responseTime', 'testResults', 'activeRequestTab', 'isDirty',
  'requestBodyValue', 'scripts', 'description',
  // Resultado de chamada gRPC, como a resposta HTTP: contar criava um passo
  // de undo vazio a cada chamada e apagava o redo pendente.
  'grpcResult', 'grpcStream',
]);

export function getHistoryKeys(updates: Record<string, unknown>): string[] {
  return Object.keys(updates).filter(k => !HISTORY_IGNORED_KEYS.has(k));
}

/**
 * O update troca o body junto com outros campos? Não é digitação no editor
 * (que manda só o body): é a request inteira trocada por fora, e o undo dele
 * precisa levar o body também.
 */
export function changesBody(updates: Record<string, unknown>): boolean {
  return 'requestBodyValue' in updates && getHistoryKeys(updates).length > 0;
}

// Navegação e resultado de execução: mudam a aba, mas não a request.
const NON_CONTENT_KEYS = new Set([
  'response', 'responseTime', 'testResults', 'grpcResult', 'grpcStream', 'activeRequestTab',
]);

/**
 * O update edita a request (e deixa a aba "não salva")? Trocar de sub-aba
 * contava: abrir Headers sem mexer em nada fazia o fechar perguntar se
 * queria salvar, e o sync parava de atualizar a aba.
 */
export function isContentUpdate(updates: Record<string, unknown>): boolean {
  return Object.keys(updates).some(k => !NON_CONTENT_KEYS.has(k));
}

/**
 * Nome trocado por fora da aba (renomear na árvore): vale também nos passos
 * guardados. Cada um leva a request inteira, e desfazer uma edição na URL
 * trazia o nome antigo de volta — que o próximo Save gravava na árvore.
 */
export function renameInHistory<T extends { name: string }>(
  history: Map<string, T[]>,
  tabId: string,
  name: string
): void {
  const steps = history.get(tabId);
  if (steps) history.set(tabId, steps.map(step => ({ ...step, name })));
}
