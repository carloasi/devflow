import { Tab } from '@/app/types/Tab'
import { secureLocal } from './secureLocal'

// Rascunhos de abas com alteração não salva, deixados por versões antigas: a
// edição volta (ainda marcada como dirty) na próxima vez que a mesma request
// for aberta. Nada grava rascunho novo — as abas abertas, com as edições, já
// ficam no tabsStore. Cifrado (ver secureLocal): pode ter token num header.
const STORAGE_KEY = 'devflow_tab_drafts'

function readAll(): Record<string, Tab> {
  try {
    const raw = secureLocal.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (e) {
    console.error('Erro ao ler rascunhos de abas:', e)
    return {}
  }
}

function writeAll(drafts: Record<string, Tab>): void {
  try {
    secureLocal.setItem(STORAGE_KEY, JSON.stringify(drafts))
  } catch (e) {
    console.error('Erro ao salvar rascunhos de abas:', e)
  }
}

export function getTabDraft(id: string): Tab | null {
  const drafts = readAll()
  return drafts[id] ?? null
}

export function removeTabDraft(id: string): void {
  const drafts = readAll()
  if (!(id in drafts)) return
  delete drafts[id]
  writeAll(drafts)
}

export function removeTabDrafts(ids: string[]): void {
  const drafts = readAll()
  let changed = false
  ids.forEach((id) => {
    if (id in drafts) {
      delete drafts[id]
      changed = true
    }
  })
  if (changed) writeAll(drafts)
}
