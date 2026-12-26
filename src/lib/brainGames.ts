// Regras dos jogos de memória e concentração do Gamer (components/skins/BrainGames.tsx).
// Funções puras: recebem o estado e devolvem o próximo.

type Random = () => number

export function shuffle<T>(list: T[], random: Random = Math.random): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/* ── Rune Echo: repetir a sequência, que cresce uma runa por rodada ── */
export const RUNES = 6
const FIRST_LENGTH = 3

export interface Echo { sequence: number[]; at: number; over: boolean }

const rune = (random: Random) => Math.floor(random() * RUNES)

export const newEcho = (random: Random = Math.random): Echo => ({
  sequence: Array.from({ length: FIRST_LENGTH }, () => rune(random)), at: 0, over: false,
})

export function answerEcho(echo: Echo, pick: number, random: Random = Math.random): Echo {
  if (echo.over) return echo
  if (pick !== echo.sequence[echo.at]) return { ...echo, over: true }
  if (echo.at + 1 < echo.sequence.length) return { ...echo, at: echo.at + 1 }
  return { sequence: [...echo.sequence, rune(random)], at: 0, over: false }
}

/** Tamanho da maior sequência repetida até o fim. */
export const echoScore = (echo: Echo) => echo.sequence.length > FIRST_LENGTH ? echo.sequence.length - 1 : 0

/* ── Twin Relics: achar os pares em poucas jogadas ── */
export const RELICS = 8

export interface Pairs { cards: number[]; open: number[]; found: number[]; moves: number }

export const newPairs = (random: Random = Math.random): Pairs => ({
  cards: shuffle(Array.from({ length: RELICS * 2 }, (_, i) => i % RELICS), random), open: [], found: [], moves: 0,
})

export function flip(pairs: Pairs, card: number): Pairs {
  if (pairs.found.includes(card) || (pairs.open.length === 1 && pairs.open[0] === card)) return pairs
  // Com um par errado ainda à mostra, a próxima carta já começa outra jogada.
  if (pairs.open.length !== 1) return { ...pairs, open: [card] }
  const [first] = pairs.open
  const moves = pairs.moves + 1
  return pairs.cards[first] === pairs.cards[card]
    ? { ...pairs, open: [], found: [...pairs.found, first, card], moves }
    : { ...pairs, open: [first, card], moves }
}

/* ── Star Trail: tocar os números em ordem ── */
export const STARS = 25

export interface Trail { cells: number[]; next: number }

export const newTrail = (random: Random = Math.random): Trail => ({
  cells: shuffle(Array.from({ length: STARS }, (_, i) => i + 1), random), next: 1,
})

export const follow = (trail: Trail, cell: number): Trail =>
  trail.cells[cell] === trail.next ? { ...trail, next: trail.next + 1 } : trail
