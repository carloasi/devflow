'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { DEFAULT_THEME_ID, THEMES, ThemeDefinition, ThemeMode } from '@/app/types/Theme'
import { safeSetItem } from '@/lib/safeStorage'
import { loadCustomThemes, paintTheme, registerCustomTheme, storeCustomThemes, type CustomTheme } from '@/lib/customThemes'

const THEME_STORAGE_KEY = 'devflow_theme_id'
const SYNC_STORAGE_KEY = 'devflow_theme_sync_with_system'

interface ThemeContextType {
  /** Tema escolhido manualmente (ignorado quando syncWithSystem=true) */
  themeId: string
  /** Tema efetivamente aplicado agora (considera syncWithSystem) */
  effectiveThemeId: string
  syncWithSystem: boolean
  setThemeId: (id: string) => void
  setSyncWithSystem: (value: boolean) => void
  themes: ThemeDefinition[]
  /** Temas criados pelo usuário. */
  customThemes: CustomTheme[]
  /** Cria ou atualiza, e passa a usar. `false` = não foi possível gravar. */
  saveCustomTheme: (theme: CustomTheme) => boolean
  deleteCustomTheme: (id: string) => void
  /** Mostra um tema sem gravar; null volta ao escolhido. */
  previewTheme: (theme: CustomTheme | null) => void
  previewing: boolean
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined)

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

// Só dark/light têm uma paleta "system" óbvia — qualquer outro tema
// escolhido manualmente vira o efetivo mesmo com sync desligado; o sync só
// decide ENTRE dark e light, igual a maioria dos apps faz.
function resolveSystemThemeId(): string {
  return getSystemPrefersDark() ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<string>(DEFAULT_THEME_ID)
  const [syncWithSystem, setSyncWithSystemState] = useState<boolean>(false)
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>([])
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [hydrated, setHydrated] = useState(false)

  // Hidrata do localStorage no mount (client-only). O <html> já recebe o
  // data-theme certo antes disso via script inline no layout.tsx, então não
  // há flash — isto só sincroniza o estado React com o que já está na tela.
  useEffect(() => {
    try {
      const storedTheme = localStorage.getItem(THEME_STORAGE_KEY)
      const storedSync = localStorage.getItem(SYNC_STORAGE_KEY)
      const mine = loadCustomThemes()
      mine.forEach(registerCustomTheme)
      setCustomThemes(mine)
      if (storedTheme && [...THEMES, ...mine].some(t => t.id === storedTheme)) {
        setThemeIdState(storedTheme)
      }
      if (storedSync === 'true') setSyncWithSystemState(true)
    } catch {
      // localStorage indisponível — segue com os defaults
    }
    setHydrated(true)
  }, [])

  const effectiveThemeId = useMemo(() => {
    if (previewId) return previewId
    if (syncWithSystem) return resolveSystemThemeId()
    return themeId
  }, [previewId, syncWithSystem, themeId])

  // Aplica o tema no <html> sempre que o efetivo mudar. Na prévia quem pinta é
  // previewTheme, a cada cor arrastada, sem renderizar o app inteiro.
  useEffect(() => {
    if (!hydrated || previewId) return
    const custom = customThemes.find(t => t.id === effectiveThemeId)
    if (custom) registerCustomTheme(custom)
    paintTheme(effectiveThemeId, custom)
  }, [effectiveThemeId, previewId, customThemes, hydrated])

  // Enquanto syncWithSystem estiver ligado, escuta mudanças do SO em tempo
  // real (ex.: usuário troca o modo escuro do Windows/macOS com o app aberto).
  useEffect(() => {
    if (!syncWithSystem || typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      document.documentElement.setAttribute('data-theme', resolveSystemThemeId())
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [syncWithSystem])

  const choose = useCallback((id: string) => {
    setThemeIdState(id)
    // Escolher um tema manualmente desliga o "Sync with system" — igual ao
    // Postman: os dois modos (Sync with system / Manual) são mutuamente
    // exclusivos na UI.
    setSyncWithSystemState(false)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, id)
      localStorage.setItem(SYNC_STORAGE_KEY, 'false')
    } catch {
      // ignora — só perde a persistência entre sessões
    }
  }, [])

  const setThemeId = useCallback((id: string) => {
    if (THEMES.some(t => t.id === id && t.implemented) || customThemes.some(t => t.id === id)) choose(id)
  }, [choose, customThemes])

  const previewTheme = useCallback((theme: CustomTheme | null) => {
    if (theme) {
      registerCustomTheme(theme)
      paintTheme(theme.id, theme)
    }
    setPreviewId(theme?.id ?? null)
  }, [])

  const saveCustomTheme = useCallback((theme: CustomTheme) => {
    const next = customThemes.some(t => t.id === theme.id)
      ? customThemes.map(t => t.id === theme.id ? theme : t)
      : [...customThemes, theme]
    if (!storeCustomThemes(next)) return false
    registerCustomTheme(theme)
    setCustomThemes(next)
    choose(theme.id)
    return true
  }, [choose, customThemes])

  const deleteCustomTheme = useCallback((id: string) => {
    const gone = customThemes.find(t => t.id === id)
    if (!gone) return
    const next = customThemes.filter(t => t.id !== id)
    storeCustomThemes(next)
    setCustomThemes(next)
    if (themeId !== id) return
    // Sem choose(): excluir não desliga o "Sync with system".
    setThemeIdState(gone.base)
    safeSetItem(THEME_STORAGE_KEY, gone.base)
  }, [customThemes, themeId])

  const setSyncWithSystem = useCallback((value: boolean) => {
    setSyncWithSystemState(value)
    try {
      localStorage.setItem(SYNC_STORAGE_KEY, String(value))
    } catch {
      // ignora
    }
  }, [])

  const value = useMemo<ThemeContextType>(() => ({
    themeId,
    effectiveThemeId,
    syncWithSystem,
    setThemeId,
    setSyncWithSystem,
    themes: THEMES,
    customThemes,
    saveCustomTheme,
    deleteCustomTheme,
    previewTheme,
    previewing: previewId !== null,
  }), [themeId, effectiveThemeId, syncWithSystem, setThemeId, setSyncWithSystem, customThemes, saveCustomTheme, deleteCustomTheme, previewTheme, previewId])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextType {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider')
  return ctx
}

export type { ThemeMode }
