'use client'

import { useEffect, useRef } from 'react'
import { Move } from 'lucide-react'

// Dano de cada golpe em [Kaito, Raposa], na ordem das linhas de
// public/themes/gamer-fight.png (scripts/gamer-fight.mjs). As duas linhas
// seguintes são os K.O.: primeiro vence o Kaito, depois a Raposa.
const DAMAGE = [[0, 0], [0, 0.3], [0, 0.25], [0.1, 0.25], [0.15, 0], [0.3, 0], [0.35, 0]]
const ROUNDS_PER_FIGHT = 4
const WIDTH = 300
const HEIGHT = 176
// Folgas da barra de título e do rodapé; as mesmas contas estão em gamer.css.
const TOP = 44
const BOTTOM = 30
const SPOT_KEY = 'devflow_gamer_fight_spot'
const HOME = [0.5, 1]

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// Luta em pixel do Gamer: a cada volta da tira sorteia um golpe; a última da
// luta é o K.O. de quem tem menos vida. Só aparece, e só dispara o evento, com o
// tema ou o skin Gamer e a animação ligada (skins/gamer.css).
//
// O lugar é uma fração (0 a 1) do espaço livre da janela, e não pixels: assim a
// luta continua na tela quando a janela muda de tamanho. A alça é separada
// porque a luta fica atrás dos painéis e não recebe o mouse.
export function GamerFight() {
  const fight = useRef({ round: 0, life: [1, 1] })
  const box = useRef<HTMLDivElement>(null)
  const spot = useRef(HOME)
  const grab = useRef<{ x: number; y: number; from: number[] } | null>(null)

  const place = (next: number[]) => {
    spot.current = next.map(clamp)
    box.current?.style.setProperty('--x', String(spot.current[0]))
    box.current?.style.setProperty('--y', String(spot.current[1]))
  }
  const moveBy = (from: number[], dx: number, dy: number) => place([
    from[0] + dx / Math.max(1, window.innerWidth - WIDTH),
    from[1] + dy / Math.max(1, window.innerHeight - HEIGHT - TOP - BOTTOM),
  ])
  const save = () => {
    try { localStorage.setItem(SPOT_KEY, JSON.stringify(spot.current)) } catch { /* sem storage, vale até fechar */ }
  }
  const drop = () => {
    if (!grab.current) return
    grab.current = null
    box.current?.removeAttribute('data-dragging')
    save()
  }

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(SPOT_KEY) ?? 'null')
      if (Array.isArray(saved) && saved.length === 2 && saved.every(Number.isFinite)) place(saved)
    } catch { /* valor inválido: fica no lugar padrão */ }
  }, [])

  return (
    <div id="gamer-fight-spot" ref={box}>
      <div
        id="gamer-fight"
        aria-hidden="true"
        onAnimationIteration={({ currentTarget: el }) => {
          const f = fight.current
          f.round = (f.round + 1) % ROUNDS_PER_FIGHT
          if (!f.round) {
            f.life = [1, 1]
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
      <button
        type="button"
        id="gamer-fight-grip"
        title="Drag to move the fight (double-click resets it)"
        aria-label="Move the fight (arrow keys)"
        onPointerDown={e => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture?.(e.pointerId)
          grab.current = { x: e.clientX, y: e.clientY, from: spot.current }
          box.current?.setAttribute('data-dragging', '')
        }}
        onPointerMove={e => {
          const g = grab.current
          if (g) moveBy(g.from, e.clientX - g.x, e.clientY - g.y)
        }}
        onPointerUp={drop}
        onLostPointerCapture={drop}
        onDoubleClick={() => { place(HOME); save() }}
        onKeyDown={e => {
          const step = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key]
          if (!step) return
          e.preventDefault()
          moveBy(spot.current, step[0], step[1])
          save()
        }}
      >
        <Move size={12} />
      </button>
    </div>
  )
}
