'use client';

import { useEffect, useState } from 'react';
import { FolderOpen, RotateCcw, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  comboFromEvent,
  DEFAULT_SCRIM_SHORTCUTS,
  loadScrimShortcuts,
  saveScrimShortcuts,
  type ScrimShortcuts,
} from '@/lib/scrimShortcuts';
import { loadDefaultVideoFolder, saveDefaultVideoFolder } from '@/lib/scrimVideoFolder';
import { DEFAULT_VIDEO_QUALITY, loadVideoQuality, saveVideoQuality, type VideoQuality } from '@/lib/scrimVideoQuality';

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string }> = [
  { value: 'low', label: 'Baixa' },
  { value: 'medium', label: 'Média' },
  { value: 'high', label: 'Alta' },
];

const ROWS: Array<{ key: keyof ScrimShortcuts; label: string; hint: string }> = [
  { key: 'screenshot', label: 'Tirar print', hint: 'Abre o Print Scrim pra selecionar uma área e copiar.' },
  { key: 'startRecording', label: 'Iniciar / parar gravação', hint: 'Abre a gravação de tela; durante ela, para e salva — mesmo com outro programa em foco.' },
  { key: 'pause', label: 'Pausar / retomar', hint: 'Durante a gravação, mesmo com outro programa em foco (que não recebe essa tecla até ela terminar).' },
  { key: 'cancel', label: 'Cancelar', hint: 'Fecha o print ou a escolha da área. Com a gravação em andamento, para e salva (só com o DevFlow em foco).' },
];

export function ShortcutsSettingsSection() {
  const [shortcuts, setShortcuts] = useState<ScrimShortcuts>(DEFAULT_SCRIM_SHORTCUTS);
  const [capturing, setCapturing] = useState<keyof ScrimShortcuts | null>(null);
  // Duas ações com o mesmo atalho: a que for checada primeiro no handler
  // (ScreenRecorder.tsx/AppLayout.tsx) sempre "ganha" e a outra nunca
  // dispara — por isso recusa o combo em vez de deixar sobrescrever.
  const [conflict, setConflict] = useState<string | null>(null);
  const [videoFolder, setVideoFolder] = useState<string | null>(null);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(DEFAULT_VIDEO_QUALITY);

  useEffect(() => {
    void loadScrimShortcuts().then(setShortcuts);
    void loadDefaultVideoFolder().then(setVideoFolder);
    void loadVideoQuality().then(setVideoQuality);
  }, []);

  const pickVideoQuality = (quality: VideoQuality) => {
    setVideoQuality(quality);
    void saveVideoQuality(quality);
  };

  const pickVideoFolder = async () => {
    const folder = await open({ directory: true, title: 'Pasta padrão para vídeos' });
    if (typeof folder === 'string') {
      setVideoFolder(folder);
      await saveDefaultVideoFolder(folder);
    }
  };

  const clearVideoFolder = () => {
    setVideoFolder(null);
    void saveDefaultVideoFolder(null);
  };

  useEffect(() => {
    if (!capturing) { setConflict(null); return; }
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === 'Escape') { setCapturing(null); return; }
      const combo = comboFromEvent(e);
      if (!combo) return; // só modificador apertado ainda, espera a tecla
      // Tecla "normal" (letra/número/símbolo) sem Ctrl/Alt: Shift sozinho não
      // conta, já que é só a forma de digitar maiúscula/símbolo — aceitar
      // isso aqui hijackaria qualquer campo de texto do app (URL, body,
      // variável...) toda vez que o usuário digitasse essa tecla.
      const isPlainTypingKey = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;
      if (isPlainTypingKey) {
        setConflict(`"${combo}" é uma tecla normal — ia disparar sempre que digitar ela em qualquer campo de texto. Use uma tecla de função (F1-F12) ou combine com Ctrl/Alt.`);
        return;
      }
      const clashing = ROWS.find(r => r.key !== capturing && shortcuts[r.key] === combo);
      if (clashing) {
        setConflict(`"${combo}" já é o atalho de "${clashing.label}" — escolha outra tecla.`);
        return; // continua capturando, deixa tentar outra tecla
      }
      setConflict(null);
      const next = { ...shortcuts, [capturing]: combo };
      setShortcuts(next);
      setCapturing(null);
      void saveScrimShortcuts(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, shortcuts]);

  const resetOne = (key: keyof ScrimShortcuts) => {
    const next = { ...shortcuts, [key]: DEFAULT_SCRIM_SHORTCUTS[key] };
    setShortcuts(next);
    void saveScrimShortcuts(next);
  };

  return (
    <div>
      <h3 className="text-sm font-semibold text-pm-text mb-2">Print & Gravação</h3>
      <p className="text-xs text-pm-text-muted mb-3">Atalhos de teclado pro Print Scrim e pra gravação de tela.</p>
      {conflict && <p className="text-xs text-red-400 mb-3">{conflict}</p>}

      <div className="flex items-center justify-between py-2.5 border-t border-pm-border">
        <div className="flex-1 pr-4">
          <p className="text-sm font-medium text-pm-text">Pasta padrão para vídeos</p>
          <p className="text-xs text-pm-text-muted mt-0.5 truncate">
            {videoFolder
              ? <>Salva direto em <span className="text-pm-text-secondary">{videoFolder}</span>, sem perguntar.</>
              : 'Ainda não definida: a primeira gravação pergunta onde salvar, e essa pasta vira o padrão.'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void pickVideoFolder()}
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium text-pm-text-secondary border border-pm-border hover:bg-pm-hover transition-colors cursor-pointer"
          >
            <FolderOpen size={12} /> Escolher
          </button>
          {videoFolder && (
            <button
              type="button"
              title="Voltar a perguntar sempre"
              onClick={clearVideoFolder}
              className="h-7 w-7 flex items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text transition-colors cursor-pointer"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between py-2.5 border-t border-pm-border">
        <div className="flex-1 pr-4">
          <p className="text-sm font-medium text-pm-text">Qualidade do vídeo</p>
          <p className="text-xs text-pm-text-muted mt-0.5">Mais qualidade = arquivo maior. Vale pra próxima gravação em diante.</p>
        </div>
        <div className="flex items-center gap-1 shrink-0 rounded-md border border-pm-border p-0.5">
          {QUALITY_OPTIONS.map(opt => (
            <button
              key={opt.value}
              type="button"
              onClick={() => pickVideoQuality(opt.value)}
              className={`h-6 px-2.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                videoQuality === opt.value ? 'bg-pm-row-active text-pm-text' : 'text-pm-text-secondary hover:bg-pm-hover'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {ROWS.map(row => (
        <div key={row.key} className="flex items-center justify-between py-2.5 border-t border-pm-border first:border-t-0">
          <div className="flex-1 pr-4">
            <p className="text-sm font-medium text-pm-text">{row.label}</p>
            <p className="text-xs text-pm-text-muted mt-0.5">{row.hint}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setCapturing(row.key)}
              className={`h-7 min-w-[110px] rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                capturing === row.key
                  ? 'border-pm-accent text-pm-accent'
                  : 'border-pm-border text-pm-text-secondary hover:bg-pm-hover'
              }`}
            >
              {capturing === row.key ? 'Pressione a tecla... (Esc cancela)' : shortcuts[row.key] || '—'}
            </button>
            <button
              type="button"
              title="Restaurar padrão"
              onClick={() => resetOne(row.key)}
              className="h-7 w-7 flex items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text transition-colors cursor-pointer"
            >
              <RotateCcw size={12} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
