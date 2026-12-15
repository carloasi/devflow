import type { CollectionItem } from '@/app/types/CollectionItem'

// Rótulo e cor do método, um lugar só: a linha da árvore, os Favoritos e o
// cartão do arraste. Eram tabelas separadas, e só a linha conhecia gRPC — nos
// Favoritos ela aparecia como "GET", e arrastada, sem método nenhum.

const METHOD_META: Record<string, { label: string; color: string }> = {
  GET: { label: 'GET', color: '#6BCB77' },
  POST: { label: 'POST', color: '#F0883E' },
  PUT: { label: 'PUT', color: '#5BA4CF' },
  DELETE: { label: 'DEL', color: '#E06C75' },
  PATCH: { label: 'PATCH', color: '#E5C07B' },
  HEAD: { label: 'HEAD', color: '#C678DD' },
  OPTIONS: { label: 'OPT', color: '#888' },
}

const GRPC_META = { label: 'gRPC', color: '#4FB3BF' }

export function methodMeta(item: CollectionItem): { label: string; color: string } {
  if (item.protocol === 'grpc') return GRPC_META
  return METHOD_META[item.method ?? 'GET'] ?? { label: item.method ?? 'GET', color: '#888' }
}
