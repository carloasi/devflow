// Catálogo de "skins" — diferente de tema (THEMES, em Theme.ts): tema só
// muda cor, skin muda a decoração visual (cantos chanfrados, bordas tipo
// mira, fonte, texturas) por cima dos MESMOS componentes reais. 'default'
// não carrega nenhum CSS extra, então é sempre idêntico ao app de hoje.

export interface SkinDefinition {
  id: string
  name: string
  description: string
  /** Altura da linha da árvore, em px. Sem ela, a padrão (TREE_ROW_HEIGHT). */
  treeRowHeight?: number
}

export const SKINS: SkinDefinition[] = [
  {
    id: 'default',
    name: 'Default',
    description: 'A interface padrão do DevFlow.',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    description: 'Cantos chanfrados, bordas neon e fonte tech — estilo cyberdeck.',
  },
  {
    id: 'gamer',
    name: 'Gamer',
    description: 'Painéis de vidro escuro, abas e menus em neon, faixa RGB, luta em pixel e um joguinho no rodapé.',
  },
  {
    id: 'lofi',
    name: 'Lo-fi',
    description: 'Luz de abajur, cantos macios e destaque no painel em uso — pra codar por horas.',
    treeRowHeight: 26,
  },
  {
    id: 'zen',
    name: 'Zen',
    description: 'Limpo e calmo: quase sem linhas, uma folha só e ondas lentas ao fundo.',
    treeRowHeight: 28,
  },
  {
    id: 'arcade',
    name: 'Arcade',
    description: 'Retrô moderno: botões, abas e menus em pixel, com cursor de jogo e conteúdo limpo.',
    treeRowHeight: 26,
  },
  {
    id: 'image',
    name: 'Imagem de fundo',
    description: 'Uma imagem sua atrás do app, com as cores e a animação do tema escolhido.',
  },
]

export const DEFAULT_SKIN_ID = 'default'
