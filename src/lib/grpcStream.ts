import type { Tab } from '@/app/types/Tab';

/**
 * Abas vindas do disco: a conexão de um stream morre com o app, mas a aba foi
 * gravada com ele aberto. Sem isto voltava como "STREAMING", com a troca de
 * método travada e o Ctrl+Enter mandando mensagem para ninguém.
 */
export function closeSavedStreams(tabs: Tab[]): Tab[] {
  return tabs.map(tab => (tab.grpcStream?.active ? { ...tab, grpcStream: { ...tab.grpcStream, active: false } } : tab));
}
