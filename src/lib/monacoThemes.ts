// Registro de temas do Monaco Editor espelhando a paleta real do app (ver
// [data-theme='...'] em globals.css). Antes disto, todos os editores só
// trocavam entre os dois temas embutidos do Monaco ('vs' claro / 'vs-dark'
// escuro), então os temas da tela Themes viravam só 2 dentro do editor
// (ex.: Dracula, Monokai, Ayu Dark e Night Owl Dark todos ficavam idênticos,
// com o cinza padrão do vs-dark, em vez da cor de fundo real de cada um).
//
// Aqui definimos um tema Monaco de verdade por id (base 'vs'/'vs-dark' pra
// herdar a coloração de sintaxe, mais as cores de UI do editor — fundo,
// linha ativa, cursor, seleção, guias, scrollbar etc. — usando os MESMOS
// hex das variáveis --color-pm-* de cada bloco [data-theme] em globals.css,
// pra o editor combinar visualmente com o resto do app).
import type { Monaco } from '@monaco-editor/react';
import type { editor as MonacoEditorNS } from 'monaco-editor';

interface MonacoThemePalette {
  mode: 'light' | 'dark';
  bg: string;
  sidebar: string;
  border: string;
  accent: string;
  text: string;
  textMuted: string;
  hover: string;
  surface: string;
}

// Espelha 1:1 os valores de src/app/globals.css — se um tema mudar lá,
// atualize aqui também.
const PALETTES: Record<string, MonacoThemePalette> = {
  dark: {
    mode: 'dark', bg: '#1c1c1c', sidebar: '#212121', border: '#303030',
    accent: '#2f67cc', text: '#e3e3e3', textMuted: '#9a9a9a', hover: '#252525', surface: '#232323',
  },
  light: {
    mode: 'light', bg: '#ffffff', sidebar: '#f4f4f5', border: '#e4e4e7',
    accent: '#ff6c37', text: '#18181b', textMuted: '#71717a', hover: '#ececed', surface: '#f4f4f5',
  },
  'high-contrast-light': {
    mode: 'light', bg: '#ffffff', sidebar: '#f0f0f0', border: '#000000',
    accent: '#d32f2f', text: '#000000', textMuted: '#292929', hover: '#e0e0e0', surface: '#ffffff',
  },
  'high-contrast-dark': {
    mode: 'dark', bg: '#000000', sidebar: '#000000', border: '#ffffff',
    accent: '#ff6c37', text: '#ffffff', textMuted: '#cccccc', hover: '#1a1a1a', surface: '#000000',
  },
  'ayu-light': {
    mode: 'light', bg: '#fafafa', sidebar: '#f3f3f3', border: '#e6e6e6',
    accent: '#ff9940', text: '#5c6166', textMuted: '#8a9199', hover: '#efefef', surface: '#f3f3f3',
  },
  'ayu-dark': {
    mode: 'dark', bg: '#0d1017', sidebar: '#131721', border: '#2a2f3a',
    accent: '#ffb454', text: '#bfbdb6', textMuted: '#6c7380', hover: '#1a1f2b', surface: '#131721',
  },
  dracula: {
    mode: 'dark', bg: '#282a36', sidebar: '#21222c', border: '#44475a',
    accent: '#bd93f9', text: '#f8f8f2', textMuted: '#6272a4', hover: '#343746', surface: '#21222c',
  },
  monokai: {
    mode: 'dark', bg: '#272822', sidebar: '#1e1f1a', border: '#49483e',
    accent: '#66d9ef', text: '#f8f8f2', textMuted: '#75715e', hover: '#3e3d32', surface: '#1e1f1a',
  },
  'night-owl-light': {
    mode: 'light', bg: '#ffffff', sidebar: '#f0f0f0', border: '#e0e6ea',
    accent: '#2aa298', text: '#403f53', textMuted: '#90a7b2', hover: '#f5f5f5', surface: '#f0f0f0',
  },
  'night-owl-dark': {
    mode: 'dark', bg: '#011627', sidebar: '#01111d', border: '#1d3b53',
    accent: '#7fdbca', text: '#d6deeb', textMuted: '#5f7e97', hover: '#0b2942', surface: '#01111d',
  },
  'solarized-light': {
    mode: 'light', bg: '#fdf6e3', sidebar: '#eee8d5', border: '#dcd3b5',
    accent: '#b58900', text: '#657b83', textMuted: '#93a1a1', hover: '#f5efdc', surface: '#eee8d5',
  },
  'solarized-dark': {
    mode: 'dark', bg: '#002b36', sidebar: '#00212b', border: '#0a4b5c',
    accent: '#2aa198', text: '#839496', textMuted: '#586e75', hover: '#073642', surface: '#00212b',
  },
  nord: {
    mode: 'dark', bg: '#2e3440', sidebar: '#2b303b', border: '#3b4252',
    accent: '#88c0d0', text: '#d8dee9', textMuted: '#616e88', hover: '#353c4a', surface: '#2b303b',
  },
  'gruvbox-dark': {
    mode: 'dark', bg: '#282828', sidebar: '#1d2021', border: '#3c3836',
    accent: '#fe8019', text: '#ebdbb2', textMuted: '#928374', hover: '#32302f', surface: '#1d2021',
  },
  'tokyo-night': {
    mode: 'dark', bg: '#1a1b26', sidebar: '#16161e', border: '#292e42',
    accent: '#7aa2f7', text: '#c0caf5', textMuted: '#565f89', hover: '#1f2335', surface: '#16161e',
  },
  'catppuccin-mocha': {
    mode: 'dark', bg: '#1e1e2e', sidebar: '#181825', border: '#313244',
    accent: '#cba6f7', text: '#cdd6f4', textMuted: '#6c7086', hover: '#262638', surface: '#181825',
  },
  'one-dark': {
    mode: 'dark', bg: '#282c34', sidebar: '#21252b', border: '#3e4451',
    accent: '#61afef', text: '#abb2bf', textMuted: '#5c6370', hover: '#2c313a', surface: '#21252b',
  },
  'github-dark': {
    mode: 'dark', bg: '#0d1117', sidebar: '#010409', border: '#30363d',
    accent: '#58a6ff', text: '#e6edf3', textMuted: '#7d8590', hover: '#161b22', surface: '#161b22',
  },
  futuristic: {
    mode: 'dark', bg: '#05070d', sidebar: '#070a12', border: '#1b2f4d',
    accent: '#00f0ff', text: '#e6faff', textMuted: '#6d8fab', hover: '#0d1522', surface: '#080b14',
  },
  circuit: {
    mode: 'dark', bg: '#060a08', sidebar: '#081009', border: '#1c4a30',
    accent: '#00ff9d', text: '#d9ffe9', textMuted: '#739a84', hover: '#0d1a12', surface: '#0a120d',
  },
  pulse: {
    mode: 'dark', bg: '#0e0818', sidebar: '#120a1f', border: '#35234f',
    accent: '#9b6dff', text: '#ece6fa', textMuted: '#9186b0', hover: '#1a1029', surface: '#150d24',
  },
  cyberpunk: {
    mode: 'dark', bg: '#07111a', sidebar: '#0a1823', border: '#1c5064',
    accent: '#fcee09', text: '#eaf8fb', textMuted: '#83a3b0', hover: '#0f2230', surface: '#0c1c28',
  },
  arasaka: {
    mode: 'dark', bg: '#11080a', sidebar: '#14090b', border: '#7a2e31',
    accent: '#f05a5a', text: '#ffdcd7', textMuted: '#b87676', hover: '#1f0d10', surface: '#180b0d',
  },
  'rose-pine': {
    mode: 'dark', bg: '#191724', sidebar: '#1f1d2e', border: '#403d52',
    accent: '#c4a7e7', text: '#e0def4', textMuted: '#908caa', hover: '#21202e', surface: '#1f1d2e',
  },
  kanagawa: {
    mode: 'dark', bg: '#1f1f28', sidebar: '#16161d', border: '#363646',
    accent: '#7e9cd8', text: '#dcd7ba', textMuted: '#95928a', hover: '#2a2a37', surface: '#1a1a22',
  },
  graphite: {
    mode: 'dark', bg: '#101010', sidebar: '#0b0b0b', border: '#2a2a2a',
    accent: '#ffc799', text: '#f2f2f2', textMuted: '#8f8f8f', hover: '#1a1a1a', surface: '#161616',
  },
  latte: {
    mode: 'light', bg: '#eff1f5', sidebar: '#e6e9ef', border: '#ccd0da',
    accent: '#8839ef', text: '#4c4f69', textMuted: '#5f6278', hover: '#e2e5ec', surface: '#e6e9ef',
  },
  aurora: {
    mode: 'dark', bg: '#07111a', sidebar: '#0a1621', border: '#1d3b4a',
    accent: '#5eead4', text: '#e4f4f4', textMuted: '#7b98a6', hover: '#0f1f2c', surface: '#0c1a26',
  },
  nebula: {
    mode: 'dark', bg: '#0a0a1c', sidebar: '#0d0d24', border: '#2c2a58',
    accent: '#8ab4ff', text: '#eaebff', textMuted: '#8a8cb8', hover: '#141433', surface: '#101029',
  },
  synthwave: {
    mode: 'dark', bg: '#1a1030', sidebar: '#1f1338', border: '#4a2a6e',
    accent: '#ff7edb', text: '#f7eaff', textMuted: '#a593c4', hover: '#281a45', surface: '#231640',
  },
  matrix: {
    mode: 'dark', bg: '#030805', sidebar: '#050c07', border: '#14401f',
    accent: '#39ff6a', text: '#d3f9da', textMuted: '#6b9c76', hover: '#0a1810', surface: '#07110a',
  },
  hologram: {
    mode: 'dark', bg: '#0b0d18', sidebar: '#0e111e', border: '#3a3560',
    accent: '#ff9ff3', text: '#f3f0ff', textMuted: '#8b8fb0', hover: '#151829', surface: '#10131f',
  },
  orbital: {
    mode: 'light', bg: '#f6f7f9', sidebar: '#eceef2', border: '#cdd2db',
    accent: '#c9400a', text: '#1b2230', textMuted: '#5c6577', hover: '#e9ecf0', surface: '#eef0f4',
  },
  warp: {
    mode: 'dark', bg: '#04050a', sidebar: '#070910', border: '#23283d',
    accent: '#c9d8ff', text: '#f0f3ff', textMuted: '#8289a3', hover: '#0f121d', surface: '#0a0c15',
  },
  radar: {
    mode: 'dark', bg: '#0d0a04', sidebar: '#120e06', border: '#4a3812',
    accent: '#ffb02e', text: '#ffeccc', textMuted: '#a68f63', hover: '#1c160a', surface: '#151007',
  },
  'neon-rain': {
    mode: 'dark', bg: '#08111a', sidebar: '#0b1620', border: '#24465a',
    accent: '#ff8a3d', text: '#f3ece4', textMuted: '#8499a5', hover: '#11202c', surface: '#0d1a25',
  },
  reactor: {
    mode: 'dark', bg: '#040b14', sidebar: '#061019', border: '#173a5e',
    accent: '#38b6ff', text: '#e6f4ff', textMuted: '#7494b0', hover: '#0a1a2b', surface: '#07131f',
  },
  snowfall: {
    mode: 'dark', bg: '#0a121d', sidebar: '#0d1724', border: '#2a4058',
    accent: '#9bd8ff', text: '#eef6fc', textMuted: '#8398ac', hover: '#122031', surface: '#0f1b2a',
  },
  sakura: {
    mode: 'light', bg: '#fff8fa', sidebar: '#fbeef2', border: '#ecccd6',
    accent: '#b8326a', text: '#3a2029', textMuted: '#80616c', hover: '#f8e6ec', surface: '#fdf1f5',
  },
  autumn: {
    mode: 'dark', bg: '#150e0a', sidebar: '#1a120d', border: '#4d3222',
    accent: '#f2a14a', text: '#fbeee0', textMuted: '#a58c78', hover: '#21170f', surface: '#1b130d',
  },
  fireflies: {
    mode: 'dark', bg: '#07110d', sidebar: '#0a1611', border: '#1f4234',
    accent: '#d6f26a', text: '#ecf7ec', textMuted: '#7f9a8b', hover: '#0f1f18', surface: '#0b1913',
  },
  megacity: {
    mode: 'dark', bg: '#160b0b', sidebar: '#1c0f0e', border: '#5e2c22',
    accent: '#ff8a4c', text: '#fdeee6', textMuted: '#b18f84', hover: '#27140f', surface: '#1e100e',
  },
  gamer: {
    mode: 'dark', bg: '#0b0a13', sidebar: '#100e1b', border: '#362c5c',
    accent: '#ab7bff', text: '#f2effc', textMuted: '#928bb0', hover: '#17142a', surface: '#131022',
  },
  lofi: {
    mode: 'dark', bg: '#1d1721', sidebar: '#221b27', border: '#4d3b4b',
    accent: '#f2a765', text: '#f7eade', textMuted: '#a7949c', hover: '#2b2230', surface: '#261e2b',
  },
  zen: {
    mode: 'dark', bg: '#111715', sidebar: '#151c19', border: '#33433c',
    accent: '#9cc5a5', text: '#e9efe9', textMuted: '#8a9b92', hover: '#1a2320', surface: '#18201d',
  },
  hanami: {
    mode: 'dark', bg: '#17121f', sidebar: '#1c1627', border: '#463850',
    accent: '#f3a6bf', text: '#f9eef2', textMuted: '#a596ad', hover: '#231c2f', surface: '#1e182a',
  },
  dragon: {
    mode: 'dark', bg: '#0f1222', sidebar: '#131729', border: '#363d5e',
    accent: '#f2b75c', text: '#f4f0e6', textMuted: '#949bb8', hover: '#1a1f36', surface: '#161a2e',
  },
};

const DEFAULT_PALETTE_ID = 'dark';

/** Nome do tema registrado no Monaco pra um dado id de tema do app. */
export function getMonacoThemeName(themeId: string): string {
  return `devflow-${PALETTES[themeId] ? themeId : DEFAULT_PALETTE_ID}`;
}

function buildThemeData(palette: MonacoThemePalette): MonacoEditorNS.IStandaloneThemeData {
  return {
    base: palette.mode === 'light' ? 'vs' : 'vs-dark',
    inherit: true,
    // Sem overrides de token — herda a coloração de sintaxe do base
    // vs/vs-dark (aproximação razoável pra todos os temas; refinar por
    // linguagem/tema exigiria uma grammar completa por tema).
    rules: palette.mode === 'dark'
      ? [{ token: 'comment', foreground: palette.textMuted.replace('#', '') }]
      : [],
    colors: {
      'editor.background': palette.bg,
      'editor.foreground': palette.text,
      'editorLineNumber.foreground': palette.textMuted,
      'editorLineNumber.activeForeground': palette.text,
      'editor.lineHighlightBackground': palette.hover,
      'editor.lineHighlightBorder': palette.hover,
      'editorCursor.foreground': palette.accent,
      'editor.selectionBackground': `${palette.accent}40`,
      'editor.inactiveSelectionBackground': `${palette.accent}25`,
      'editor.wordHighlightBackground': `${palette.accent}20`,
      'editorIndentGuide.background1': palette.border,
      'editorIndentGuide.activeBackground1': `${palette.accent}90`,
      'editorWidget.background': palette.surface,
      'editorWidget.border': palette.border,
      'editorSuggestWidget.background': palette.surface,
      'editorSuggestWidget.border': palette.border,
      'editorSuggestWidget.selectedBackground': palette.hover,
      'editorHoverWidget.background': palette.surface,
      'editorHoverWidget.border': palette.border,
      'editorBracketMatch.background': `${palette.accent}30`,
      'editorBracketMatch.border': palette.accent,
      'scrollbarSlider.background': `${palette.border}90`,
      'scrollbarSlider.hoverBackground': `${palette.border}c0`,
      'scrollbarSlider.activeBackground': `${palette.accent}80`,
      'editorGutter.background': palette.bg,
      'diffEditor.insertedTextBackground': '#4ff09d20',
      'diffEditor.removedTextBackground': '#ff7b7b20',
    },
  };
}

let registered: Monaco | null = null;

/** Cria ou atualiza o tema de um tema do usuário. */
export function setCustomMonacoTheme(id: string, palette: MonacoThemePalette): void {
  PALETTES[id] = palette;
  registered?.editor.defineTheme(`devflow-${id}`, buildThemeData(palette));
}

/** Registra todos os temas Monaco de uma vez (idempotente — chame no
 * beforeMount de cada Editor/DiffEditor, é seguro chamar mais de uma vez). */
export function registerDevflowMonacoThemes(monaco: Monaco): void {
  if (registered) return;
  Object.entries(PALETTES).forEach(([id, palette]) => {
    monaco.editor.defineTheme(`devflow-${id}`, buildThemeData(palette));
  });
  registered = monaco;
}
