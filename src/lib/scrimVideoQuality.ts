import { LazyStore } from '@tauri-apps/plugin-store';

// Qualidade (bitrate) da gravação de tela (Settings → Shortcuts) — mesmos
// valores que o backend conhece em CaptureMode::bitrate (screen_recorder.rs).
export type VideoQuality = 'low' | 'medium' | 'high';
export const DEFAULT_VIDEO_QUALITY: VideoQuality = 'high';

const store = new LazyStore('scrim-video-quality.devflow', { autoSave: 300 });
const KEY = 'quality';

export async function loadVideoQuality(): Promise<VideoQuality> {
  return (await store.get<VideoQuality>(KEY)) ?? DEFAULT_VIDEO_QUALITY;
}

export async function saveVideoQuality(quality: VideoQuality): Promise<void> {
  await store.set(KEY, quality);
}
