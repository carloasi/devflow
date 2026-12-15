import type { RunEntry } from './runCollectionRequest';
import { isSecretVariable } from '@/mcp/redactSecrets';

// ─────────────────────────────────────────────────────────────────────────
// As variáveis de um run: quem gravou cada uma, quem usou, e o valor (com
// segredo mascarado). O caso que motivou: um {{creditRecordLocator}} que
// NENHUM passo grava — vem fixo do environment — e por isso podia ser de
// uma reserva antiga. Aqui ele aparece marcado "from environment".
// ─────────────────────────────────────────────────────────────────────────

export interface RunVariable {
  key: string;
  /** Último passo que gravou (nome), ou null se veio do environment. */
  setBy: string | null;
  /** Quantas vezes foi gravada no run. */
  setCount: number;
  usedBy: string[];
  /** Valor visível; segredo vira •••. undefined = não gravado no run. */
  value?: string;
  removed?: boolean;
  /** Coluna da tabela de dados lida no run: não vem do environment (e não é
   *  suspeita de valor velho) — vem da linha de cada caso. */
  fromData?: boolean;
}

const MASK = '•••';

/** `dataColumns`: as colunas da tabela de dados do run, quando houver. */
export function collectRunVariables(entries: RunEntry[], dataColumns: string[] = []): RunVariable[] {
  const columns = new Set(dataColumns);
  const byKey = new Map<string, RunVariable>();
  const get = (key: string) => {
    let v = byKey.get(key);
    if (!v) {
      v = { key, setBy: null, setCount: 0, usedBy: [] };
      byKey.set(key, v);
    }
    return v;
  };
  for (const e of entries) {
    const o = e.outcome;
    if (!o) continue;
    const fromRow = e.rowIndex !== undefined || !!e.rowLabel;
    for (const key of o.usedVariables ?? []) {
      const v = get(key);
      if (!v.usedBy.includes(e.name)) v.usedBy.push(e.name);
      if (fromRow && columns.has(key)) v.fromData = true;
    }
    for (const change of o.variablesSet ?? []) {
      const v = get(change.key);
      v.setBy = e.name;
      v.setCount++;
      v.removed = !!change.removed;
      v.value = change.removed ? undefined : isSecretVariable(change.key, change.value) ? MASK : change.value;
    }
  }
  // Os que vêm do environment primeiro: são os suspeitos de valor velho (a
  // coluna da tabela não é: vem da linha).
  const rank = (v: RunVariable) => (v.setBy ? 2 : v.fromData ? 1 : 0);
  return [...byKey.values()].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
}
