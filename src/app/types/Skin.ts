// Catálogo de "skins" — diferente de tema (THEMES, em Theme.ts): tema só
// muda cor, skin muda a decoração visual (cantos chanfrados, bordas tipo
// mira, fonte, texturas) por cima dos MESMOS componentes reais. 'default'
// não carrega nenhum CSS extra, então é sempre idêntico ao app de hoje.

export interface SkinDefinition {
  id: string
  name: string
  description: string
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
    description: 'Pixel art com neon: fonte, cantos e ícones em pixel, com faixa RGB.',
  },
  {
    id: 'image',
    name: 'Imagem de fundo',
    description: 'Uma imagem sua atrás do app, com as cores e a animação do tema escolhido.',
  },
]

export const DEFAULT_SKIN_ID = 'default'
