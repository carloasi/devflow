'use client'

import { useRef } from 'react'

// Dano de cada golpe em [Kaito, Raposa], na ordem das linhas de
// public/themes/gamer-fight.png (scripts/gamer-fight.mjs). As duas linhas
// seguintes são os K.O.: primeiro vence o Kaito, depois a Raposa.
const DAMAGE = [[0, 0], [0, 0.3], [0, 0.25], [0.1, 0.25], [0.15, 0], [0.3, 0], [0.35, 0]]
const ROUNDS_PER_FIGHT = 4
const WIDTH = 300
const HEIGHT = 176

// Luta em pixel do Gamer: a cada volta da tira sorteia um golpe; a última da
// luta é o K.O. de quem tem menos vida, e a próxima luta começa em outro ponto
// da tela. Só aparece, e só dispara o evento, com o tema ou o skin Gamer e a
// animação ligada (skins/gamer.css).
export function GamerFight() {
  const fight = useRef({ round: 0, life: [1, 1] })
  return (
    <div
      id="gamer-fight"
      aria-hidden="true"
      onAnimationIteration={({ currentTarget: el }) => {
        const f = fight.current
        f.round = (f.round + 1) % ROUNDS_PER_FIGHT
        if (!f.round) {
          f.life = [1, 1]
          // Entre a barra de título e o rodapé.
          el.style.left = `${Math.random() * Math.max(0, window.innerWidth - WIDTH)}px`
          el.style.top = `${44 + Math.random() * Math.max(0, window.innerHeight - HEIGHT - 80)}px`
          el.animate?.({ opacity: [0, 1] }, { duration: 400, easing: 'steps(4)' })
        }
        const before = f.life
        let move = Math.floor(Math.random() * DAMAGE.length)
        if (f.round === ROUNDS_PER_FIGHT - 1) {
          const raposaWins = before[0] === before[1] ? Math.random() < 0.5 : before[0] < before[1]
          move = DAMAGE.length + Number(raposaWins)
          f.life = raposaWins ? [0, before[1]] : [before[0], 0]
        } else {
          f.life = before.map((life, i) => Math.max(0.1, life - DAMAGE[move][i]))
        }
        el.style.setProperty('--move', String(move))
        // A vida cai no quadro em que o golpe acerta.
        Array.from(el.children, (bar, i) => bar.animate?.(
          { transform: [`scaleX(${before[i]})`, `scaleX(${f.life[i]})`] },
          { duration: 250, delay: 1100, fill: 'both', easing: 'steps(5)' },
        ))
      }}
    >
      <i />
      <i />
    </div>
  )
}
