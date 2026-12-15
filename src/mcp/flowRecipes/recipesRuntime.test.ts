import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

// As receitas existem em dois lugares (o app, que o get_flow_recipe serve, e a
// skill criar-fluxo-devflow) e os scripts delas rodam no QuickJS do DevFlow.
// Este teste pega o que já escapou mais de uma vez: cópias que divergem, script
// que não compila, API que o runtime não tem, comentário dizendo que falta algo
// que o runtime tem, e produtor que quebra numa resposta de erro.

const APP_DIR = join(process.cwd(), 'src/mcp/flowRecipes');
const SKILL_DIR = join(process.cwd(), '.claude/skills/criar-fluxo-devflow');

const SKILL_COPY: Record<string, string> = {
  'auth-b2b.json': 'references/grupos/auth-b2b.json',
  'auth-msal.json': 'references/grupos/auth-msal.json',
};

const recipeFiles = readdirSync(APP_DIR).filter(f => f.endsWith('.json'));

/** Todo texto de script dentro de uma receita (pre/post de cada passo, de qualquer nível). */
function scriptsOf(value: unknown, path = ''): { path: string; code: string }[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => scriptsOf(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, v]) =>
      /^(preRequestScript|postResponseScript)$/.test(key) && typeof v === 'string'
        ? [{ path: `${path}.${key}`, code: v }]
        : scriptsOf(v, `${path}.${key}`)
    );
  }
  return [];
}

// <<route.origin>> e afins são trocados pelo app antes de gravar.
const fillMarkers = (code: string) => code.replace(/<<[^>]+>>/g, 'X');
const withoutComments = (code: string) => code.replace(/\/\/[^\n]*/g, '');

describe('receitas: app × skill × runtime', () => {
  it('a cópia da skill é igual à do app', () => {
    for (const file of recipeFiles) {
      const skillPath = join(SKILL_DIR, SKILL_COPY[file] ?? `recipes/${file}`);
      expect(JSON.parse(readFileSync(skillPath, 'utf8')), file).toEqual(JSON.parse(readFileSync(join(APP_DIR, file), 'utf8')));
    }
  });

  it('todo script compila', () => {
    for (const file of recipeFiles) {
      for (const { path, code } of scriptsOf(JSON.parse(readFileSync(join(APP_DIR, file), 'utf8')))) {
        expect(() => new Function(fillMarkers(code)), `${file} ${path}`).not.toThrow();
      }
    }
  });

  it('nenhum script usa o que o runtime não tem, nem diz que falta o que ele tem', () => {
    for (const file of recipeFiles) {
      for (const { path, code } of scriptsOf(JSON.parse(readFileSync(join(APP_DIR, file), 'utf8')))) {
        expect(withoutComments(code), `${file} ${path}`).not.toMatch(/pm\.sendRequest|setTimeout\s*\(|\bfetch\s*\(|require\(\s*["'](?!moment)/);
        expect(code, `${file} ${path}`).not.toMatch(/não tem pm\.(execution\.)?setNextRequest/);
      }
    }
  });

  it('produtor que lê a resposta confere o status antes (resposta de erro não quebra o script)', () => {
    // Vale para `pm.response.json().data` e para `var response = pm.response.json(); response.data…`:
    // um 401/5xx sem "data" (ou sem JSON) quebrava o script em todos os produtores B2B.
    for (const file of recipeFiles) {
      for (const { path, code } of scriptsOf(JSON.parse(readFileSync(join(APP_DIR, file), 'utf8')))) {
        const producer = /pm\.response\.json\(\)/.test(code) && /pm\.environment\.set/.test(code);
        if (!path.endsWith('postResponseScript') || !producer) continue;
        // `>= 400` (o padrão) ou um `if` próprio sobre o código, como o Order v3 do pós-venda.
        expect(code, `${file} ${path}`).toMatch(/pm\.response\.code >= 400|var code = pm\.response\.code;\nif \(code === 200\)/);
      }
    }
  });

  it('os scripts de janela de voo da skill são os da receita de 24h (caminhos e nomes confirmados)', () => {
    const recipe = JSON.parse(readFileSync(join(APP_DIR, 'b2b-reserva-partida-24h.json'), 'utf8'));
    const today = recipe.steps.find((s: { name: string }) => s.name === 'AirSearch v3 (hoje)');
    const skill = (file: string) => readFileSync(join(SKILL_DIR, 'scripts', file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
    expect(skill('flight-window-search-pre.js')).toBe(today.preRequestScript.trimEnd());
    expect(skill('flight-window-select-post.js')).toBe(
      today.postResponseScript.replace('<<minHours.hours>>', String(recipe.params.MIN_HOURS)).trimEnd()
    );
  });

  it('a skill não ensina o que já se provou errado no B2B', () => {
    const texts = [
      ...readdirSync(join(SKILL_DIR, 'scripts')).map(f => join(SKILL_DIR, 'scripts', f)),
      join(SKILL_DIR, 'examples/reserva-24h.md'),
      join(SKILL_DIR, 'CHECKLIST.md'),
    ];
    for (const file of texts) {
      const text = readFileSync(file, 'utf8');
      // A partida é designator.departure e a lista vem em data.airResult.offers (run de 13/11/2026).
      expect(text, file).not.toMatch(/departureDateTime|data\.journeys/);
      // O Order usa journeyKeyIda/fareKeyIda: os nomes curtos ficavam sem zerar entre execuções.
      // (No CHECKLIST eles aparecem como nomes de campo da API, o que está certo.)
      if (!file.endsWith('CHECKLIST.md')) expect(text, file).not.toMatch(/\b(journeyKey|fareKey)\b/);
      // O Checkout v1 fecha a order da sessão: não lê {{recordLocator}}, só produz (e zera antes).
      expect(text, file).not.toMatch(/Checkout v1[^\n]*consome[^\n]*recordLocator|Checkout v1 \|[^\n]*\| recordLocator \| recordLocator/);
    }
  });

  it('os scripts prontos da skill compilam e o produtor tem a guarda', () => {
    const dir = join(SKILL_DIR, 'scripts');
    for (const file of readdirSync(dir).filter(f => f.endsWith('.js'))) {
      const code = readFileSync(join(dir, file), 'utf8');
      expect(() => new Function(code), file).not.toThrow();
      expect(code, file).not.toMatch(/não tem pm\.(execution\.)?setNextRequest/);
    }
    expect(readFileSync(join(dir, 'produce-from-response.js'), 'utf8')).toMatch(/pm\.response\.code >= 400/);
  });
});
