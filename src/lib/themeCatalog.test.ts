import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEMES } from '@/app/types/Theme';
import { registerDevflowMonacoThemes } from './monacoThemes';

// Cada tema vive em três lugares (catálogo, globals.css e Monaco). Faltar em um
// não dá erro nenhum: o app só mostra a cor errada.

const css = readFileSync('src/app/globals.css', 'utf8');

function cssPalette(id: string): Record<string, string> {
  const block = [...css.matchAll(new RegExp(`\\[data-theme='${id}'\\] \\{([^}]*)\\}`, 'g'))]
    .find(match => match[1].includes('--color-pm-bg:'));
  return Object.fromEntries([...(block?.[1] ?? '').matchAll(/--color-pm-([\w-]+): (#\w{6})/g)].map(m => [m[1], m[2]]));
}

type ThemeData = { base: string; colors: Record<string, string> };
const monacoThemes = new Map<string, ThemeData>();
registerDevflowMonacoThemes({
  editor: { defineTheme: (name: string, data: ThemeData) => monacoThemes.set(name, data) },
} as unknown as Parameters<typeof registerDevflowMonacoThemes>[0]);

describe('catálogo de temas', () => {
  it.each(THEMES.map(t => [t.id, t] as const))('%s tem as mesmas cores no CSS e no editor', (id, theme) => {
    const palette = cssPalette(id);
    const editor = monacoThemes.get(`devflow-${id}`);
    expect(editor?.base).toBe(theme.mode === 'light' ? 'vs' : 'vs-dark');
    expect(editor?.colors).toMatchObject({
      'editor.background': palette.bg,
      'editor.foreground': palette.text,
      'editorLineNumber.foreground': palette['text-muted'],
      'editor.lineHighlightBackground': palette.hover,
      'editorCursor.foreground': palette.accent,
      'editorWidget.background': palette.surface,
      'editorWidget.border': palette.border,
    });
  });

  it.each(THEMES.filter(t => t.motion).map(t => t.id))('%s está na lista que desenha o fundo animado', id => {
    const list = css.match(/^html:not\(\[data-skin\]\):is\((.*)\) \{$/m)?.[1];
    expect(list).toContain(`[data-theme='${id}']`);
  });
});
