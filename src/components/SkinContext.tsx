'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { DEFAULT_SKIN_ID, SKINS, SkinDefinition } from '@/app/types/Skin'

const SKIN_STORAGE_KEY = 'devflow_skin_id'
const ANIMATED_STORAGE_KEY = 'devflow_background_animation'
const FIGHT_STORAGE_KEY = 'devflow_gamer_fight'

interface SkinContextType {
  skinId: string
  setSkinId: (id: string) => void
  skins: SkinDefinition[]
  /** Fundo animado do tema ou do skin. */
  animated: boolean
  setAnimated: (animated: boolean) => void
  /** Luta em pixel do tema e do skin Gamer. */
  fight: boolean
  setFight: (fight: boolean) => void
}

const SkinContext = createContext<SkinContextType | undefined>(undefined)

export function SkinProvider({ children }: { children: React.ReactNode }) {
  const [skinId, setSkinIdState] = useState<string>(DEFAULT_SKIN_ID)
  const [animated, setAnimatedState] = useState(true)
  const [fight, setFightState] = useState(true)
  const [hydrated, setHydrated] = useState(false)

  // Hidrata do localStorage no mount. O <html> já recebe o data-skin certo
  // antes disso via script inline no layout.tsx (mesmo padrão do tema) —
  // isto só sincroniza o estado React com o que já está na tela.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(SKIN_STORAGE_KEY)
      if (stored && SKINS.some(s => s.id === stored)) {
        setSkinIdState(stored)
      }
      setAnimatedState(localStorage.getItem(ANIMATED_STORAGE_KEY) !== 'off')
      setFightState(localStorage.getItem(FIGHT_STORAGE_KEY) !== 'off')
    } catch {
      // localStorage indisponível — segue com o default
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated) return
    // 'default' remove o atributo em vez de setar 'default': assim nenhuma
    // regra [data-skin='...'] casa, e a UI volta ao estado de hoje sem
    // precisar de CSS nenhum que "desfaça" o skin anterior.
    if (skinId === DEFAULT_SKIN_ID) {
      document.documentElement.removeAttribute('data-skin')
    } else {
      document.documentElement.setAttribute('data-skin', skinId)
    }
  }, [skinId, hydrated])

  useEffect(() => {
    if (hydrated) document.documentElement.toggleAttribute('data-still', !animated)
  }, [animated, hydrated])

  useEffect(() => {
    if (hydrated) document.documentElement.toggleAttribute('data-no-fight', !fight)
  }, [fight, hydrated])

  const setSkinId = useCallback((id: string) => {
    if (!SKINS.some(s => s.id === id)) return
    setSkinIdState(id)
    try {
      localStorage.setItem(SKIN_STORAGE_KEY, id)
    } catch {
      // ignora — só perde a persistência entre sessões
    }
  }, [])

  const setAnimated = useCallback((next: boolean) => {
    setAnimatedState(next)
    try {
      localStorage.setItem(ANIMATED_STORAGE_KEY, next ? 'on' : 'off')
    } catch {
      // ignora — só perde a persistência entre sessões
    }
  }, [])

  const setFight = useCallback((next: boolean) => {
    setFightState(next)
    try {
      localStorage.setItem(FIGHT_STORAGE_KEY, next ? 'on' : 'off')
    } catch {
      // ignora — só perde a persistência entre sessões
    }
  }, [])

  const value = useMemo<SkinContextType>(() => ({
    skinId,
    setSkinId,
    skins: SKINS,
    animated,
    setAnimated,
    fight,
    setFight,
  }), [skinId, setSkinId, animated, setAnimated, fight, setFight])

  return <SkinContext.Provider value={value}>{children}</SkinContext.Provider>
}

export function useSkin(): SkinContextType {
  const ctx = useContext(SkinContext)
  if (!ctx) throw new Error('useSkin must be used within a SkinProvider')
  return ctx
}
