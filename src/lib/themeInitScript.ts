// Roda ANTES do primeiro paint (script bloqueante no <head>) pra já aplicar
// o data-theme certo no <html> — sem isso, a tela nasceria sempre no tema
// default e só trocaria pro tema salvo depois que o React hidratasse
// (flash visível de tema errado a cada abertura do app).
// Tema do usuário: mesmo efeito de paintTheme (customThemes.ts), escrito à mão
// porque aqui ainda não há módulos.
export const themeInitScript = `
(function() {
  try {
    var sync = localStorage.getItem('devflow_theme_sync_with_system') === 'true';
    var stored = localStorage.getItem('devflow_theme_id');
    var root = document.documentElement;
    var theme = 'dark';
    if (sync) {
      theme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    } else if (stored && stored.indexOf('custom-') === 0) {
      var mine = JSON.parse(localStorage.getItem('devflow_custom_themes') || '[]').filter(function(t) { return t.id === stored; })[0];
      if (mine) {
        theme = mine.base;
        var set = function(key, color) {
          if (/^#[0-9a-f]{6}$/i.test(color)) root.style.setProperty('--color-pm-' + key, color);
        };
        for (var key in mine.colors) set(key, mine.colors[key]);
        set('on-accent', mine.onAccent);
        if (mine.animation) {
          // Quem desenha é paintAnimation; até lá, a da base não aparece.
          root.setAttribute('data-own-fx', '');
          root.style.setProperty('--theme-fx', 'none');
        }
      }
    } else if (stored) {
      // Id do catálogo: ThemeContext.tsx valida na hidratação; aqui, se o valor
      // for inválido/antigo, o [data-theme='...'] simplesmente não casa com
      // nenhum bloco do CSS e cai no fallback (paleta dark do @theme), sem quebrar nada.
      theme = stored;
    }
    root.setAttribute('data-theme', theme);
  } catch (e) {}
})();
`;
