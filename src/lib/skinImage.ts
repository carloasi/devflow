import { useEffect, useSyncExternalStore } from 'react';
import { safeSetItem } from '@/lib/safeStorage';

// Imagem de fundo do app, em qualquer skin. Fica no IndexedDB, e não no localStorage:
// a cota de lá (~5 MiB) é do app inteiro e uma foto a consumiria sozinha.

const DB_NAME = 'devflow-skin';
const STORE = 'image';
const KEY = 'background';
const VISIBILITY_KEY = 'devflow_skin_image_visibility';

export const ACCEPTED_SKIN_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_SKIN_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_SIDE = 2560;

export const MIN_VISIBILITY = 5;
export const MAX_VISIBILITY = 80;
const DEFAULT_VISIBILITY = 20;

interface SkinImageSnapshot {
  url: string | null;
  /** Opacidade da imagem sobre a cor do tema, em %. */
  visibility: number;
}

const INITIAL: SkinImageSnapshot = { url: null, visibility: DEFAULT_VISIBILITY };
let snapshot = INITIAL;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function update(patch: Partial<SkinImageSnapshot>) {
  if (patch.url !== undefined && snapshot.url) URL.revokeObjectURL(snapshot.url);
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

/** Tamanho final: cabe em `max` no lado maior, sem ampliar nem deformar. */
export function fitWithin(width: number, height: number, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function clampVisibility(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VISIBILITY;
  return Math.min(MAX_VISIBILITY, Math.max(MIN_VISIBILITY, Math.round(value)));
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      // Só no complete: a cota pode estourar no commit, depois do success.
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

function load(): Promise<void> {
  loading ??= (async () => {
    try {
      const stored = localStorage.getItem(VISIBILITY_KEY);
      if (stored) update({ visibility: clampVisibility(Number(stored)) });
      const blob = await withStore<Blob | undefined>('readonly', store => store.get(KEY));
      if (blob) update({ url: URL.createObjectURL(blob) });
    } catch (err) {
      console.error('Erro ao carregar a imagem de fundo:', err);
    }
  })();
  return loading;
}

/** Devolve a mensagem de erro, ou null se deu certo. */
export async function setSkinImage(file: File): Promise<string | null> {
  if (!ACCEPTED_SKIN_IMAGE_TYPES.includes(file.type)) return 'Choose a PNG, JPEG or WebP image.';
  if (file.size > MAX_SKIN_IMAGE_BYTES) return 'Image is too large — pick one under 30 MB.';
  await load();

  let blob: Blob;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, fitWithin(bitmap.width, bitmap.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const encoded = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.88));
    if (!encoded) throw new Error('Could not encode the image.');
    blob = encoded;
  } catch (err) {
    console.error('Erro ao processar a imagem de fundo:', err);
    return 'Could not read that image.';
  }

  update({ url: URL.createObjectURL(blob) });
  try {
    await withStore('readwrite', store => store.put(blob, KEY));
    return null;
  } catch (err) {
    console.error('Erro ao salvar a imagem de fundo:', err);
    return 'The image is showing, but it could not be saved for next time.';
  }
}

export async function removeSkinImage(): Promise<void> {
  await load();
  await withStore('readwrite', store => store.delete(KEY));
  update({ url: null });
}

export function setSkinImageVisibility(value: number): void {
  const visibility = clampVisibility(value);
  update({ visibility });
  safeSetItem(VISIBILITY_KEY, String(visibility));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSkinImage(): SkinImageSnapshot {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(subscribe, () => snapshot, () => INITIAL);
}
