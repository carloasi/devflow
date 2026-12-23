'use client'

const MOVES = 6 // linhas de public/themes/gamer-fight.svg
const CLIPS_PER_PLACE = 3
const WIDTH = 288
const HEIGHT = 138

// Luta em pixel do Gamer: a cada volta da tira (2 s) sorteia outro golpe e, a
// cada três, outro ponto da tela. Só aparece, e só dispara o evento, com o tema
// ou o skin Gamer e a animação ligada (skins/gamer.css).
export function GamerFight() {
  return (
    <div
      id="gamer-fight"
      aria-hidden="true"
      onAnimationIteration={({ currentTarget: el }) => {
        el.style.setProperty('--move', String(Math.floor(Math.random() * MOVES)))
        const clip = (Number(el.dataset.clip ?? 0) + 1) % CLIPS_PER_PLACE
        el.dataset.clip = String(clip)
        if (clip) return
        // Entre a barra de título e o rodapé.
        el.style.left = `${Math.random() * Math.max(0, window.innerWidth - WIDTH)}px`
        el.style.top = `${44 + Math.random() * Math.max(0, window.innerHeight - HEIGHT - 80)}px`
        el.animate?.({ opacity: [0, 1] }, { duration: 400, easing: 'steps(4)' })
      }}
    />
  )
}
