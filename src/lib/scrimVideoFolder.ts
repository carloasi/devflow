import { LazyStore } from '@tauri-apps/plugin-store';

// Pasta padrão pra salvar as gravações de tela (Settings → Shortcuts). Vazia
// = pergunta onde salvar a cada gravação (e aí grava a pasta escolhida como
// padrão pras próximas); definida = salva direto ali, sem perguntar.
const store = new LazyStore('scrim-video-folder.devflow', { autoSave: 300 });
const KEY = 'defaultFolder';

export async function loadDefaultVideoFolder(): Promise<string | null> {
  return (await store.get<string>(KEY)) ?? null;
}

export async function saveDefaultVideoFolder(folder: string | null): Promise<void> {
  if (folder) await store.set(KEY, folder);
  else await store.delete(KEY);
}
