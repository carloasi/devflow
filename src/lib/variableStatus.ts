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

export function variableStatus(
  key: string,
  values: EnvironmentValue[] | undefined | null,
  envName?: string
): VariableStatus {
  const env = buildEnvMap(values);
  if (key in env) {
    const value = env[key];
    if (!value.trim()) return { ok: false, text: 'Empty value' };
    const resolved = resolveForDisplay(value, env);
    if (resolved.missing.length > 0) {
      const names = (keys: string[]) => [...new Set(keys)].map(n => `{{${n}}}`).join(', ');
      // O que sobrou e existe no environment só sobrou por ciclo (a = {{b}},
      // b = {{a}}): "not defined" mandava procurar uma variável que existe.
      const circular = resolved.missing.filter(n => n in env);
      if (circular.length > 0) {
        return { ok: false, text: `Circular reference: ${names(circular)} never resolves` };
      }
      return { ok: false, text: `${resolved.text} — ${names(resolved.missing)} not defined` };
    }
    return { ok: true, text: resolved.text };
  }
  if (DYNAMIC_VARIABLES.has(key)) {
    return { ok: true, text: 'Dynamic variable — a new value on each send' };
  }
  if ((values ?? []).some(v => v.key === key)) {
    return { ok: false, text: envName ? `Disabled in ${envName}` : 'Disabled' };
  }
  return { ok: false, text: 'Not defined' };
}
