'use client'

import { applyEnvPatch, detectEnvLosses, type EnvLoss } from '@/lib/envWrite'
import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef
} from 'react'

import { Environment } from '@/app/types/Environment'
import { buildEnvMap } from '@/lib/envMap'
import { sameForSync } from '@/lib/jwt'
import { isBlankValue, MAX_VARIABLE_HISTORY, mergeVariableHistory } from '@/lib/variableHistory'
import { loadVariableHistory, saveVariableHistory } from '@/storage/variableHistoryStore'

interface EnvironmentContextType {
  environments: Environment[]
  selectedEnvId: string | null
  activeEnv: Environment | undefined
  envVariables: Record<string, string>
  setEnvironments: React.Dispatch< 
    React.SetStateAction<Environment[]>
  >
  setSelectedEnvId: (id: string | null) => void
  importEnvironment: (env: Environment) => void
  updateEnvironment: (env: Environment) => void
  deleteEnvironment: (id: string) => void
  cloneEnvironment: (id: string) => void
  patchEnvironmentVariables: (
    envId: string,
    previousEnvMap: Record<string, string>,
    currentEnvMap: Record<string, string>,
    // Avisado a cada valor DESTRUIDO por esta gravacao. Quem chama e quem
    // sabe o contexto (qual request, qual passo do run), e e isso que torna
    // o aviso acionavel — o contexto sozinho so sabe o nome da variavel.
    onLoss?: (loss: EnvLoss) => void
  ) => void
  /** Valor digitado pela pessoa: só esta variável muda, sobre o environment de agora. */
  setVariableValue: (envId: string, varKey: string, value: string) => void
  replaceVariables: (text: string) => string
  markEnvironmentSynced: (envId: string) => void
  // ── Histórico de valores, GLOBAL por nome de variável ───────────────────
  // Indexado só pelo nome, e não por environment: a mesma variável costuma
  // existir em vários ambientes (dev/stg/prd), e guardar por ambiente fazia o
  // histórico "sumir" ao trocar de um pro outro, justamente quando ele é mais
  // útil — comparar e recuperar o valor que estava no outro ambiente.
  getPreviousVariableValue: (varKey: string) => string | undefined
  recordPreviousVariableValue: (varKey: string, value: string) => void
  seedPreviousVariableValueIfMissing: (varKey: string, value: string) => void
  // Lista das últimas atualizações de valor de uma variável (mais recente
  // primeiro, no máximo 5) — usado pelos popovers de edição rápida pra
  // mostrar um histórico em vez de só o valor anterior.
  getVariableValueHistory: (varKey: string) => string[]
  removeVariableValueFromHistory: (varKey: string, value: string) => void
  clearVariableValueHistory: (varKey: string) => void
}

const EnvironmentContext =
  createContext<EnvironmentContextType | undefined>(undefined)

export function EnvironmentProvider({
  children
}: {
  children: React.ReactNode
}) {
  const [environments, setEnvironments] = useState<Environment[]>([])
  // Espelho do estado pra ler FORA do updater — ver patchEnvironmentVariables.
  // Um render atrás no pior caso, o que basta pra dizer qual valor se perdeu.
  const environmentsRef = useRef(environments)
  useEffect(() => {
    environmentsRef.current = environments
  })
  const [selectedEnvId, setSelectedEnvIdState] = useState<string | null>(null)
  // varKey -> lista de valores anteriores, mais recente primeiro (no máximo
  // MAX_VARIABLE_HISTORY entradas). Sem separação por ambiente: ver o
  // comentário do tipo do contexto.
  const [variableHistory, setVariableHistory] = useState<Record<string, string[]>>({})
  // Só depois de ler o que estava salvo é que faz sentido gravar — sem esse
  // controle, o primeiro render (com o estado ainda vazio) sobrescreveria o
  // histórico no disco antes de a leitura terminar.
  const historyLoadedRef = useRef(false)

  // O histórico é conveniência de edição, não dado sincronizado: fica local
  // (cifrado, ver variableHistoryStore) e nunca sobe pro GitHub.
  useEffect(() => {
    let alive = true
    void loadVariableHistory().then(saved => {
      if (!alive) return
      historyLoadedRef.current = true
      // O que foi editado enquanto o arquivo abria fica na frente.
      setVariableHistory(prev => mergeVariableHistory(prev, saved))
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (historyLoadedRef.current) void saveVariableHistory(variableHistory)
  }, [variableHistory])
  const activeEnv = useMemo(() => {
    if (!selectedEnvId) return undefined
    return environments.find(env => env.id === selectedEnvId)
  }, [environments, selectedEnvId])

  // Mesma regra do resto do app (Send, Runner, Load Test, MCP…): key
  // duplicada entre habilitadas, vence a PRIMEIRA — ver o comentário de
  // lib/envMap.ts. Esta era a única cópia que ainda ficava com a ÚLTIMA
  // (Object.entries sobrescrevendo em ordem), o mesmo bug que buildEnvMap
  // foi criado pra eliminar em todo o resto do código.
  const envVariables = useMemo(() => {
    if (!activeEnv) return {}
    return buildEnvMap(activeEnv.values)
  }, [activeEnv?.values])

  const setSelectedEnv = useCallback((id: string | null) => {
    setSelectedEnvIdState(id)
    // A gravação em localStorage que existia aqui era morta: nada lia a chave.
    // Quem persiste a environment ativa é o activeEnvironmentStore, por
    // workspace e em arquivo próprio — e é ele que o AppLayout consulta ao
    // trocar de workspace.
  }, [])

  const deleteEnvironment = useCallback((id: string) => {
    setEnvironments(prev => prev.filter(env => env.id !== id))

    if (selectedEnvId === id) {
      setSelectedEnv(null)
    }
  }, [selectedEnvId, setSelectedEnv])

const updateEnvironment = useCallback((updatedEnv: Environment) => {
  setEnvironments(prev =>
    prev.map(env =>
      env.id === updatedEnv.id
        ? {
            ...updatedEnv,
            values: [...updatedEnv.values],
            // Só o que sobe pro GitHub acende o "não sincronizado": um token
            // de sessão colado à mão não sobe, e o aviso ficava aceso sem
            // nada a enviar (lib/jwt.sameForSync).
            isDirty: env.isDirty || !sameForSync(env, updatedEnv),
          }
        : env
    )
  )
}, [])

// Mesmo bug que o syncEnvToGlobal do AppLayout (ver comentário lá):
// reconstruir `values` do zero a partir de Object.entries(envMap) perdia
// duplicatas desabilitadas, id, description e type em toda execução de
// script no Collection Runner. Agora só a entrada habilitada de cada key é
// alterada/removida, preservando o resto do array intocado.
const patchEnvironmentVariables = useCallback(
  (
    envId: string,
    previousEnvMap: Record<string, string>,
    currentEnvMap: Record<string, string>,
    onLoss?: (loss: EnvLoss) => void
  ) => {
    // Os avisos saem ANTES e FORA do updater. O updater do setState tem que
    // ser puro: o React pode chamá-lo duas vezes, e pode chamá-lo durante o
    // render de outro componente — avisar lá dentro era um setState no meio
    // do render ("Cannot update a component while rendering a different one"),
    // e saía em dobro.
    const alvo = environmentsRef.current.find(env => env.id === envId)
    if (alvo) {
      for (const loss of detectEnvLosses(alvo.values, previousEnvMap, currentEnvMap)) {
        // O console do navegador é o piso: vale mesmo quando quem chamou não
        // passou reporter, e leva os dois mapas inteiros pra inspeção.
        console.warn(
          `[env] "${loss.key}" ${loss.kind === 'removed' ? 'REMOVIDA de' : loss.kind === 'blanked' ? 'ESVAZIADA em' : 'SOBRESCRITA (reativada) em'} ` +
            `"${alvo.name}" — valor perdido: ${JSON.stringify(loss.previous)}. ` +
            `Mapa antes: ${Object.keys(previousEnvMap).length} keys, depois: ${Object.keys(currentEnvMap).length}.`,
          { antes: previousEnvMap, depois: currentEnvMap }
        )
        onLoss?.(loss)
      }
    }

    setEnvironments(prev =>
      prev.map(env =>
        env.id === envId
          ? {
              ...env,
              values: applyEnvPatch(env.values, previousEnvMap, currentEnvMap),
              // sem isDirty aqui de propósito
            }
          : env
      )
    )
  },
  []
)

// O popover do body grava 250ms depois da tecla: mandar o environment inteiro
// daquele momento (updateEnvironment) desfazia o que um script gravasse no meio.
// Diferente do patch acima, é edição da pessoa: acende o "não sincronizado".
const setVariableValue = useCallback((envId: string, varKey: string, value: string) => {
  setEnvironments(prev =>
    prev.map(env => {
      if (env.id !== envId) return env
      const next = { ...env, values: applyEnvPatch(env.values, {}, { [varKey]: value }) }
      return { ...next, isDirty: env.isDirty || !sameForSync(env, next) }
    })
  )
}, [])

const markEnvironmentSynced = useCallback((envId: string) => {
  setEnvironments(prev =>
    prev.map(env => env.id === envId ? { ...env, isDirty: false } : env)
  )
}, [])

  const replaceVariables = useCallback(
    (text: string): string => {
      if (!text) return text

      let result = text

      Object.entries(envVariables).forEach(([key, value]) => {
        const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`{{\\s*${escapedKey}\\s*}}`, 'g')

        result = result.replace(regex, String(value))
      })

      return result
    },
    [envVariables]
  )

  const importEnvironment = useCallback((env: Environment) => {
    setEnvironments(prev => [...prev, env])
    setSelectedEnv(env.id)
  }, [setSelectedEnv])

  // Duplica um ambiente inteiro (valores + cor), gerando novos ids pra tudo.
  // O clone nasce isDirty:true, porque ainda não existe no GitHub.
  const cloneEnvironment = useCallback((id: string) => {
    setEnvironments(prev => {
      const source = prev.find(env => env.id === id)
      if (!source) return prev

      const clone: Environment = {
        ...source,
        id: crypto.randomUUID(),
        name: `${source.name} (copy)`,
        values: source.values.map(v => ({ ...v, id: crypto.randomUUID() })),
        isDirty: true,
      }

      return [...prev, clone]
    })
  }, [])

  // ── Histórico compartilhado ────────────────────────────────────────────

  // Valor anterior mais recente — mantido pra compatibilidade com quem só
  // precisa de um único valor (ex: comparar "mudou ou não").
  const getPreviousVariableValue = useCallback((varKey: string): string | undefined => {
    return variableHistory[varKey]?.[0]
  }, [variableHistory])

  const getVariableValueHistory = useCallback((varKey: string): string[] => {
    return variableHistory[varKey] ?? []
  }, [variableHistory])

  const recordPreviousVariableValue = useCallback((varKey: string, value: string) => {
    if (!varKey || isBlankValue(value)) return
    setVariableHistory(prev => {
      const existing = prev[varKey] ?? []
      // Se o valor já está em algum lugar da lista, não salva de novo — do
      // contrário ele entraria duplicado na frente e empurraria pra fora um
      // valor distinto que ainda não tinha aparecido (pedido do usuário: não
      // sobrescrever os outros registros por causa de um valor repetido).
      if (existing.includes(value)) return prev

      // Novo valor entra na frente (mais recente primeiro); corta em 5.
      return { ...prev, [varKey]: [value, ...existing].slice(0, MAX_VARIABLE_HISTORY) }
    })
  }, [])

  // Remove um valor específico do histórico da variável.
  const removeVariableValueFromHistory = useCallback((varKey: string, value: string) => {
    setVariableHistory(prev => {
      const existing = prev[varKey]
      if (!existing) return prev
      const nextList = existing.filter(v => v !== value)
      if (nextList.length === existing.length) return prev
      return { ...prev, [varKey]: nextList }
    })
  }, [])

  // Zera o histórico inteiro daquela variável (não mexe no valor atual dela).
  const clearVariableValueHistory = useCallback((varKey: string) => {
    setVariableHistory(prev => {
      if (!prev[varKey]) return prev
      return { ...prev, [varKey]: [] }
    })
  }, [])

  const seedPreviousVariableValueIfMissing = useCallback((varKey: string, value: string) => {
    if (!varKey || isBlankValue(value)) return
    setVariableHistory(prev => {
      if (prev[varKey] !== undefined) return prev
      return { ...prev, [varKey]: [value] }
    })
  }, [])

  useEffect(() => {
  setEnvironments(prev => {
    let changed = false
    const next = prev.map(env => {
      const values = env.values.map(v => {
        if (v.id) return v
        changed = true
        return { ...v, id: crypto.randomUUID() }
      })
      return changed ? { ...env, values } : env
    })
    return changed ? next : prev
  })
}, [environments])

  return (
    <EnvironmentContext.Provider
      value={{
      environments,
        selectedEnvId,
        activeEnv,
        envVariables,
        setEnvironments,
        setSelectedEnvId: setSelectedEnv,
        importEnvironment,
        updateEnvironment,
        deleteEnvironment,
        cloneEnvironment,
        patchEnvironmentVariables,
        setVariableValue,
        replaceVariables,
        markEnvironmentSynced,
        getPreviousVariableValue,
        recordPreviousVariableValue,
        seedPreviousVariableValueIfMissing,
        getVariableValueHistory,
        removeVariableValueFromHistory,
        clearVariableValueHistory,
      }}
    >
      {children}
    </EnvironmentContext.Provider>
  )
}

/** O environment, quando há um provider — fora dele (ex. testes), undefined em vez de erro. */
export function useOptionalEnvironment() {
  return useContext(EnvironmentContext)
}

export function useEnvironment() {
  const context = useContext(EnvironmentContext)

  if (!context) {
    throw new Error('useEnvironment deve ser usado dentro de EnvironmentProvider')
  }

  return context
}

