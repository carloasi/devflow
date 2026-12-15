'use client';

import { Plus } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────
// "Create variable" na lista de variáveis que abre ao digitar "{{" (editor
// de body e barra de URL). Antes, buscar um nome que não existia acabava em
// "No variables found." e o caminho era: fechar, abrir o environment, criar
// a variável, voltar e digitar de novo. Agora o nome buscado vira a última
// opção da lista: cria no environment ativo, insere {{nome}} e abre o campo
// do valor.
// ─────────────────────────────────────────────────────────────────────────

/** Nome de variável aceitável: sem espaço e sem chaves (que fechariam o {{ }}). */
const VALID_NAME = /^[^\s{}]+$/;

/**
 * O nome que dá pra criar a partir da busca, ou null: sem environment, busca
 * vazia, nome inválido ou já existe uma variável com exatamente esse nome
 * (habilitada ou não — criar outra seria uma duplicata).
 */
export function creatableVariableName(query: string, values: { key: string }[], hasEnvironment: boolean): string | null {
  const name = query.trim();
  if (!hasEnvironment || !name || !VALID_NAME.test(name)) return null;
  return values.some(v => v.key === name) ? null : name;
}

export function newVariable(name: string) {
  return { id: crypto.randomUUID(), key: name, value: '', type: 'default' as const, enabled: true };
}

/** A linha "+ Create "nome" in <env>" da lista. */
export function CreateVariableOption({
  name,
  environmentName,
  index,
  active,
  onSelect,
  onHover,
}: {
  name: string;
  environmentName: string;
  index: number;
  active: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  return (
    <button
      type="button"
      data-suggestion-index={index}
      onClick={onSelect}
      onPointerMove={onHover}
      title={`Adds "${name}" to ${environmentName} (empty) and inserts {{${name}}} here`}
      className={`flex w-full cursor-pointer items-center gap-[10px] border-none px-3 py-[9px] text-left transition-colors ${
        active ? 'bg-[rgba(60,137,224,0.10)]' : 'bg-transparent'
      }`}
    >
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border border-[#3c89e0]/40 bg-[#3c89e0]/15 text-[#3c89e0]">
        <Plus size={12} strokeWidth={2.5} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-pm-text">
        Create <span className="font-mono font-semibold">&ldquo;{name}&rdquo;</span>
      </span>
      <span className="max-w-[130px] shrink-0 truncate text-[11px] text-pm-text-muted">in {environmentName}</span>
      {active && (
        <kbd className="shrink-0 rounded border border-pm-border bg-pm-hover px-1 font-sans text-[10px] text-pm-text-muted">↵</kbd>
      )}
    </button>
  );
}
