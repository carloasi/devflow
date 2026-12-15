import { mergeVariableHistory, sanitizeVariableHistory, type VariableHistory } from '@/lib/variableHistory';
import { historyFile, removeLegacy } from './localHistoryFile';

// Valores anteriores de cada variável, no arquivo cifrado (ver localHistoryFile).

const LEGACY_KEY = 'devflow_variable_value_history';
const FILE_KEY = 'variables';

function readLegacy(): VariableHistory {
  try {
    return sanitizeVariableHistory(JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '{}'));
  } catch {
    return {};
  }
}

/**
 * O histórico salvo. O que ainda estiver no localStorage (versão antiga) entra
 * junto, e só sai de lá depois de gravado no arquivo.
 */
export async function loadVariableHistory(): Promise<VariableHistory> {
  const legacy = readLegacy();
  try {
    // Limpa na leitura, e não só na gravação: ver sanitizeVariableHistory.
    const saved = sanitizeVariableHistory(await historyFile.get(FILE_KEY));
    if (localStorage.getItem(LEGACY_KEY) === null) return saved;
    const merged = mergeVariableHistory(saved, legacy);
    await historyFile.set(FILE_KEY, merged);
    await historyFile.save();
    removeLegacy([LEGACY_KEY]);
    return merged;
  } catch (e) {
    console.log('Falha ao ler o histórico de variáveis:', e);
    return legacy;
  }
}

export async function saveVariableHistory(history: VariableHistory): Promise<void> {
  try {
    await historyFile.set(FILE_KEY, history);
  } catch (e) {
    console.log('Falha ao salvar o histórico de variáveis:', e);
  }
}
