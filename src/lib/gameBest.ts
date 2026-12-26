// Recorde de cada jogo do Gamer, no localStorage. 0 é "ainda não tem".
export const readBest = (key: string) => {
  try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
}

/** Guarda o resultado se for o melhor e devolve o recorde. `lower`: menos é melhor. */
export function keepBest(key: string, value: number, lower = false) {
  const old = readBest(key)
  const best = !old ? value : lower ? Math.min(old, value) : Math.max(old, value)
  try { localStorage.setItem(key, String(best)) } catch { /* sem storage, o recorde não fica */ }
  return best
}
