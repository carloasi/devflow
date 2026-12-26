import { THEMES, type ThemeDefinition, type ThemeMode } from '@/app/types/Theme'
import { setCustomMonacoTheme } from '@/lib/monacoThemes'
import { safeSetItem } from '@/lib/safeStorage'
import { paintAnimation, readAnimation, type ThemeAnimation } from '@/lib/themeAnimation'

// Temas criados pelo usuário. O <html> fica com o data-theme do tema de base, que
// traz o fundo animado, e as cores do usuário entram por cima como estilo inline.
// O script que roda antes do React (themeInitScript.ts) lê o mesmo formato.

export const CUSTOM_THEMES_KEY = 'devflow_custom_themes'
export const MAX_NAME = 40

/** Cada cor é a variável --color-pm-<chave> de globals.css. */
export const THEME_COLORS = {
  bg: 'Background',
  sidebar: 'Sidebar',
  surface: 'Cards and menus',
  hover: 'Hover',
  'row-active': 'Selected row',
  border: 'Borders',
  text: 'Text',
  'text-secondary': 'Secondary text',
  'text-muted': 'Muted text',
  accent: 'Accent',
  'accent-2': 'Active tab line',
} as const

export type ThemeColor = keyof typeof THEME_COLORS
export type ThemeColors = Record<ThemeColor, string>
export const COLOR_KEYS = Object.keys(THEME_COLORS) as ThemeColor[]

export interface CustomTheme {
  id: string
  name: string
  /** Id do tema do catálogo em que se baseia. */
  base: string
  colors: ThemeColors
  /** Sem ela, vale a animação do tema de base. */
  animation?: ThemeAnimation
}

const HEX = /^#[0-9a-f]{6}$/i
export const isHexColor = (value: unknown): value is string => typeof value === 'string' && HEX.test(value)
// Só valem se o tema de base não declarar a cor, como a faixa da aba em vários.
const FALLBACK: ThemeColors = {
  bg: '#1c1c1c', sidebar: '#212121', surface: '#232323', hover: '#252525', 'row-active': '#2c2c2c', border: '#303030',
  text: '#e3e3e3', 'text-secondary': '#b8b8b8', 'text-muted': '#9a9a9a', accent: '#2f67cc', 'accent-2': '#047ae7',
}

export const isCustomThemeId = (id: string) => id.startsWith('custom-')
export const newCustomThemeId = () => `custom-${crypto.randomUUID()}`

/* ── contraste (WCAG) ── */

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Texto em cima do acento (botão Send): o que se lê melhor. */
export const onAccent = (accent: string) =>
  contrast(accent, '#ffffff') >= contrast(accent, '#111111') ? '#ffffff' : '#111111'

const themeMode = (colors: ThemeColors): ThemeMode => contrast(colors.bg, '#000000') > contrast(colors.bg, '#ffffff') ? 'light' : 'dark'

/** Pares de texto e fundo difíceis de ler. */
export function hardToRead(colors: ThemeColors): string[] {
  const texts: [ThemeColor, number][] = [['text', 4.5], ['text-secondary', 4.5], ['text-muted', 3]]
  return texts.flatMap(([text, min]) => (['bg', 'sidebar', 'surface'] as const)
    .filter(back => contrast(colors[text], colors[back]) < min)
    .map(back => `${THEME_COLORS[text]} on ${THEME_COLORS[back]}`))
}

/* ── guardar e ler ── */

/** Lê a lista guardada; o que não for um tema válido fica de fora. */
export function parseCustomThemes(raw: string | null): CustomTheme[] {
  let list: unknown
  try { list = JSON.parse(raw ?? '[]') } catch { return [] }
  if (!Array.isArray(list)) return []
  return list.flatMap((item: Partial<CustomTheme> | null) => {
    if (typeof item?.id !== 'string' || !isCustomThemeId(item.id) || typeof item.name !== 'string') return []
    const { colors } = item
    if (!colors || !COLOR_KEYS.every(key => isHexColor(colors[key]))) return []
    // Animação estragada não leva o tema junto.
    let animation: ThemeAnimation | undefined
    try { animation = item.animation && readAnimation(item.animation) } catch { /* fica a da base */ }
    return [{
      id: item.id,
      name: item.name.trim().slice(0, MAX_NAME) || 'My theme',
      base: THEMES.some(t => t.id === item.base) ? item.base! : 'dark',
      colors: Object.fromEntries(COLOR_KEYS.map(key => [key, colors[key]])) as ThemeColors,
      ...(animation ? { animation } : {}),
    }]
  })
}

export const loadCustomThemes = (): CustomTheme[] => {
  try { return parseCustomThemes(localStorage.getItem(CUSTOM_THEMES_KEY)) } catch { return [] }
}

/** `false` = não coube no armazenamento. onAccent vai junto para o script inicial. */
export const storeCustomThemes = (themes: CustomTheme[]): boolean =>
  safeSetItem(CUSTOM_THEMES_KEY, JSON.stringify(themes.map(t => ({ ...t, onAccent: onAccent(t.colors.accent) }))))

// A tela e o MCP gravam: cada um parte do que está guardado, e o ThemeProvider é avisado.
const listeners = new Set<(themes: CustomTheme[], use?: string) => void>()

/** `use`: id do tema que passa a valer. */
export function onCustomThemesChange(listener: (themes: CustomTheme[], use?: string) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function change(themes: CustomTheme[], use?: string): boolean {
  if (!storeCustomThemes(themes)) return false
  listeners.forEach(listener => listener(themes, use))
  return true
}

/** Cria ou atualiza. `false` = não foi possível gravar. */
export function saveCustomTheme(theme: CustomTheme, use = true): boolean {
  const mine = loadCustomThemes()
  const next = mine.some(t => t.id === theme.id) ? mine.map(t => t.id === theme.id ? theme : t) : [...mine, theme]
  return change(next, use ? theme.id : undefined)
}

export const removeCustomTheme = (id: string): boolean => change(loadCustomThemes().filter(t => t.id !== id))

/* ── aplicar ── */

/** Pinta o app com um tema do catálogo ou, com `custom`, com o do usuário. */
export function paintTheme(id: string, custom?: CustomTheme): void {
  const root = document.documentElement
  root.setAttribute('data-theme', custom?.base ?? id)
  for (const key of COLOR_KEYS) {
    if (custom) root.style.setProperty(`--color-pm-${key}`, custom.colors[key])
    else root.style.removeProperty(`--color-pm-${key}`)
  }
  if (custom) root.style.setProperty('--color-pm-on-accent', onAccent(custom.colors.accent))
  else root.style.removeProperty('--color-pm-on-accent')
  paintAnimation(custom?.animation)
}

/** O editor de código precisa conhecer o tema antes de alguém pedir por ele. */
export function registerCustomTheme({ id, colors }: CustomTheme): void {
  setCustomMonacoTheme(id, {
    mode: themeMode(colors),
    bg: colors.bg, sidebar: colors.sidebar, border: colors.border, accent: colors.accent,
    text: colors.text, textMuted: colors['text-muted'], hover: colors.hover, surface: colors.surface,
  })
}

/** #rrggbb a partir de #rgb ou rgb(r, g, b). */
export function toHex(color: string): string | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color)
  if (short) return `#${short.slice(1).map(c => c + c).join('')}`.toLowerCase()
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
  if (rgb) return `#${rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('')}`
  return HEX.test(color) ? color.toLowerCase() : null
}

/** Cores de um tema do catálogo, direto do CSS: [data-theme] vale em qualquer elemento. */
export function catalogColors(id: string): ThemeColors {
  const holder = document.createElement('div')
  // Sem isto, a cor que a base não declara viria do tema que está na tela.
  holder.style.setProperty('--color-pm-accent-2', 'initial')
  const probe = holder.appendChild(document.createElement('div'))
  probe.setAttribute('data-theme', id)
  document.body.appendChild(holder)
  const colors = Object.fromEntries(COLOR_KEYS.map(key => {
    // Lida como cor, e não como texto: o CSS do app instalado vem encurtado (#fff, red).
    probe.style.color = `var(--color-pm-${key}, ${FALLBACK[key]})`
    return [key, toHex(getComputedStyle(probe).color) ?? FALLBACK[key]]
  })) as ThemeColors
  holder.remove()
  return colors
}

/** O tema do usuário no formato dos cards da tela de aparência. */
export function customThemeCard({ id, name, colors }: CustomTheme): ThemeDefinition {
  return {
    id, name, mode: themeMode(colors), implemented: true,
    preview: {
      windowBg: colors.bg, titleBarBg: colors.sidebar, contentBg: colors.bg, textBar: colors['text-muted'],
      inputBorder: colors.border, accent: colors.accent, accentSecondary: colors['accent-2'],
    },
  }
}
