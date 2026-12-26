import { THEMES } from '@/app/types/Theme'
import {
  catalogColors, COLOR_KEYS, hardToRead, isHexColor, loadCustomThemes, MAX_NAME, newCustomThemeId, saveCustomTheme, THEME_COLORS,
  type CustomTheme, type ThemeColors,
} from '@/lib/customThemes'
import {
  ANIMATION_LIMITS, ANIMATION_MOTIONS, ANIMATION_PRESETS, ANIMATION_SHAPES, MAX_ANIMATION_COLORS, MAX_PATH, readAnimation,
} from '@/lib/themeAnimation'
import type { McpToolDefinition } from './mcpTools'

// Temas do usuário pelo MCP. Textos curtos: o guia de cores e animação vai na resposta
// do list_themes, e não na lista de ferramentas, que tem teto de tamanho.

export const THEME_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_themes',
    description: 'DevFlow visual themes: built-in, the user\'s own, the one in use, and the guide to colors and animation. Call before save_theme.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'save_theme',
    description:
      'Create a user theme (colors and background animation), or change one with themeId. Omitted fields keep their value (new theme: from base). Example: {"name": "Ocean", "base": "dark", "colors": {"bg": "#062b2b"}}',
    inputSchema: {
      type: 'object',
      properties: {
        themeId: { type: 'string', description: 'User theme to change.' },
        name: { type: 'string' },
        base: { type: 'string', description: 'Built-in theme id.' },
        colors: { type: 'object' },
        animation: { type: ['object', 'null'], description: 'null = from base.' },
        apply: { type: 'boolean', description: 'Use it now (default true).' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
]

export const THEME_WRITE_TOOLS = new Set(['save_theme'])
const MAX_THEMES = 50

function listThemes() {
  return {
    current: { id: localStorage.getItem('devflow_theme_id') ?? 'dark', syncWithSystem: localStorage.getItem('devflow_theme_sync_with_system') === 'true' },
    userThemes: loadCustomThemes(),
    builtIn: THEMES.map(({ id, name, mode, motion }) => ({ id, name, mode, animated: !!motion })),
    guide: {
      colors: THEME_COLORS,
      colorFormat: '#rrggbb. Send only the ones you want to change.',
      base: 'Gives the starting colors and the background art. A custom animation replaces only its moving layer. For a plain background use a base with animated: false.',
      animation: {
        shape: ANIMATION_SHAPES,
        path: `Only with shape "custom": your own drawing as SVG path data (the d attribute, filled), in a box from -12 to 12, up to ${MAX_PATH} characters.`,
        motion: ANIMATION_MOTIONS,
        colors: `1 to ${MAX_ANIMATION_COLORS} colors`,
        ...Object.fromEntries(Object.entries(ANIMATION_LIMITS).map(([key, [min, max]]) => [key, `${min} to ${max}`])),
        examples: ANIMATION_PRESETS,
      },
    },
  }
}

/** Um modelo mais fraco manda o objeto como texto JSON. */
function objectArg(name: string, value: unknown): Record<string, unknown> {
  let parsed = value
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) } catch { parsed = null }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${name} must be an object. Nothing was changed.`)
  return parsed as Record<string, unknown>
}

function saveTheme(args: Record<string, unknown>) {
  const mine = loadCustomThemes()
  const old = args.themeId === undefined ? undefined : mine.find(t => t.id === args.themeId)
  if (args.themeId !== undefined && !old) {
    throw new Error(`User theme "${args.themeId}" not found. Built-in themes cannot be changed: create one with base. User themes: ${mine.map(t => `${t.id} (${t.name})`).join(', ') || 'none'}.`)
  }
  if (!old && mine.length >= MAX_THEMES) throw new Error(`There are already ${MAX_THEMES} user themes. Change one with themeId, or ask the user to delete some.`)

  const name = args.name === undefined && old ? old.name : String(args.name ?? '').trim()
  if (!name || name.length > MAX_NAME) throw new Error(`name is required, up to ${MAX_NAME} characters.`)
  const twin = mine.find(t => t !== old && t.name.toLowerCase() === name.toLowerCase())
  if (twin) throw new Error(`The user already has a theme named "${twin.name}". To change it, send themeId "${twin.id}". Nothing was changed.`)

  const base = args.base === undefined ? old?.base ?? 'dark' : String(args.base)
  if (!THEMES.some(t => t.id === base)) throw new Error(`base "${base}" is not a built-in theme id. See builtIn in list_themes.`)

  const colors: ThemeColors = { ...(old?.colors ?? catalogColors(base)) }
  for (const [key, value] of Object.entries(args.colors === undefined ? {} : objectArg('colors', args.colors))) {
    if (!(key in THEME_COLORS)) throw new Error(`Unknown color "${key}". Valid: ${COLOR_KEYS.join(', ')}. Nothing was changed.`)
    if (!isHexColor(value)) throw new Error(`colors.${key} must be like "#aabbcc". Nothing was changed.`)
    colors[key as keyof ThemeColors] = value.toLowerCase()
  }

  const animation = args.animation === undefined ? old?.animation
    : args.animation === null || args.animation === 'null' ? undefined
      : readAnimation(objectArg('animation', args.animation))

  const theme: CustomTheme = { id: old?.id ?? newCustomThemeId(), name, base, colors, ...(animation ? { animation } : {}) }
  const apply = args.apply !== false
  if (!saveCustomTheme(theme, apply)) throw new Error('Could not save the theme: the app storage is full. Nothing was changed.')
  const warnings = hardToRead(colors)
  return {
    ok: true,
    created: !old,
    applied: apply,
    theme,
    ...(warnings.length ? { hardToRead: warnings, hint: 'Low contrast: adjust these colors with themeId.' } : {}),
    ...(localStorage.getItem('devflow_background_animation') === 'off'
      ? { animationNote: 'The user turned off "Background animation" in Settings > Appearance, so it does not show.' } : {}),
  }
}

/** undefined = a ferramenta não é daqui. */
export function runThemeTool(name: string, args: Record<string, unknown>): unknown {
  if (name === 'list_themes') return listThemes()
  if (name === 'save_theme') return saveTheme(args)
  return undefined
}
