// ─────────────────────────────────────────────────────────────────────────
// O que a barra de URL mostra de uma {{variável}}: a cor do destaque e o texto
// do tooltip. Segue a mesma regra do envio (buildEnvMap + resolveVariables):
//
//   - {{$guid}} e as outras dinâmicas resolvem no envio — não são "Not defined";
//   - variável cujo valor traz outra ({{protocol}}://api) só está ok se a de
//     dentro também resolver; o tooltip mostra o valor já resolvido;
//   - desabilitada e vazia existem: o tooltip diz isso, e não "Not defined".
// ─────────────────────────────────────────────────────────────────────────

import type { EnvironmentValue } from '@/app/types/Environment';
import { buildEnvMap } from '@/lib/envMap';
import { DYNAMIC_VARIABLES } from '@/lib/resolveVariables';

const VAR = /\{\{(.*?)\}\}/g;
const MAX_PASSES = 10;

export interface VariableStatus {
  /** Azul (resolve) ou vermelho (não resolve ou sai vazia). */
  ok: boolean;
  /** Texto do tooltip. */
  text: string;
  /**
   * A entrada usada (a que buildEnvMap elegeria) é do tipo "secret" — quem
   * mostra `text` num hover/tooltip deve trocar por algo como "••••••••" em
   * vez do valor de verdade. Sem isto, marcar uma variável como secret no
   * painel de Variables não protegia nada: passar o mouse em cima do
   * {{token}} na URL bar ou no body já mostrava o valor cru no tooltip, sem
   * precisar nem clicar. Não tenta rastrear referência aninhada (uma
   * variável pública cujo valor inclui {{outra_secreta}}) — mesma limitação
   * do mascaramento no próprio painel de Variables.
   */
  masked: boolean;
}

/**
 * Resolve só pelo environment, como o envio (várias passadas), sem gerar
 * valor para as dinâmicas: elas ficam como "{{$guid}}" no texto mostrado.
 * `missing` = nomes que sobraram e o envio também não resolveria.
 */
export function resolveForDisplay(text: string, env: Record<string, string>): { text: string; missing: string[] } {
  let result = text;
  for (let i = 0; i < MAX_PASSES; i++) {
    let changed = false;
    result = result.replace(VAR, (match, raw: string) => {
      const key = raw.trim();
      if (!(key in env)) return match;
      changed = true;
      return env[key];
    });
    if (!changed) break;
  }
  const missing = [...result.matchAll(VAR)]
    .map(m => m[1].trim())
    .filter(key => !DYNAMIC_VARIABLES.has(key));
  return { text: result, missing };
}

/** A entrada que buildEnvMap elegeria pra essa key (primeira habilitada). */
function winningEntry(values: EnvironmentValue[] | undefined | null, key: string): EnvironmentValue | undefined {
  return (values ?? []).find(v => v.enabled && v.key === key);
}

export function variableStatus(
  key: string,
  values: EnvironmentValue[] | undefined | null,
  envName?: string
): VariableStatus {
  const env = buildEnvMap(values);
  const masked = winningEntry(values, key)?.type === 'secret';
  if (key in env) {
    const value = env[key];
    if (!value.trim()) return { ok: false, text: 'Empty value', masked };
    const resolved = resolveForDisplay(value, env);
    if (resolved.missing.length > 0) {
      const names = (keys: string[]) => [...new Set(keys)].map(n => `{{${n}}}`).join(', ');
      // O que sobrou e existe no environment só sobrou por ciclo (a = {{b}},
      // b = {{a}}): "not defined" mandava procurar uma variável que existe.
      const circular = resolved.missing.filter(n => n in env);
      if (circular.length > 0) {
        return { ok: false, text: `Circular reference: ${names(circular)} never resolves`, masked };
      }
      return { ok: false, text: `${resolved.text} — ${names(resolved.missing)} not defined`, masked };
    }
    return { ok: true, text: resolved.text, masked };
  }
  if (DYNAMIC_VARIABLES.has(key)) {
    return { ok: true, text: 'Dynamic variable — a new value on each send', masked: false };
  }
  if ((values ?? []).some(v => v.key === key)) {
    return { ok: false, text: envName ? `Disabled in ${envName}` : 'Disabled', masked };
  }
  return { ok: false, text: 'Not defined', masked: false };
}
