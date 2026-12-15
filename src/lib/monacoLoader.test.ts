import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// A CSP (tauri.conf.json) só deixa carregar a versão fixada do Monaco. Um editor sem
// o monacoLoader pede a versão padrão do pacote e fica em "Loading..." no app.
it('todo editor usa o Monaco da versão que a CSP libera', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f));
  const missing = files.filter(f => {
    const code = readFileSync(join('src', f), 'utf8');
    const uses = /import\('@monaco-editor\/react'\)|^import (?!type)[^;]*?from '@monaco-editor\/react'/m.test(code);
    return uses && !f.endsWith('monacoLoader.ts') && !code.includes("import '@/lib/monacoLoader'");
  });
  expect(missing).toEqual([]);
  const base = /https:\/\/cdn[^']+?monaco-editor@[\d.]+\//.exec(readFileSync('src/lib/monacoLoader.ts', 'utf8'))![0];
  const { csp } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security;
  for (const directive of ['script-src', 'style-src', 'font-src']) expect(csp[directive]).toContain(base);
});
