'use client';

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { dirname, join } from '@tauri-apps/api/path';
import { availableMonitors, currentMonitor, getCurrentWindow, PhysicalPosition, PhysicalSize, UserAttentionType, type Monitor } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { register, unregister } from '@tauri-apps/plugin-global-shortcut';
import { clampPoint, MIN_VIDEO_SIZE, normalizeRect, scaleRect, timestampForFileName } from './ScreenshotScrim';
import { SelectionSize } from './SelectionSize';
import { RevealButton, VideoEditor } from './VideoEditor';
import { DEFAULT_SCRIM_SHORTCUTS, isGlobalCombo, loadScrimShortcuts, matchesCombo, type ScrimShortcuts } from '@/lib/scrimShortcuts';
import { loadDefaultVideoFolder, saveDefaultVideoFolder } from '@/lib/scrimVideoFolder';
import { loadVideoQuality } from '@/lib/scrimVideoQuality';
import { borderRect, countdownRect, type RecorderCountdownState } from '@/lib/recorderFrame';
import { loadClickHighlightEnabled, saveClickHighlightEnabled } from '@/lib/scrimClickHighlight';

// ─────────────────────────────────────────────────────────────────────────
// F9 → "Gravar vídeo": arrasta pra escolher a região da tela (igual o Print
// Scrim), depois grava só aquela área da janela do DevFlow direto em MP4, via
// comandos Rust (Windows Graphics Capture + Media Foundation, screen_recorder.rs
// no backend). Sem getDisplayMedia/MediaRecorder: não aparece a caixa do
// Windows perguntando qual janela/tela compartilhar, e o MP4 sai nativo, sem
// depender do WebView2 saber codificar isso. Grava direto num arquivo
// temporário (o VideoEncoder precisa do caminho de saída já no início) e só
// pergunta onde salvar DEPOIS de parar — move o temporário pro destino
// escolhido (save_recording) ou descarta (discard_recording) se cancelar.
//
// onClose/onError vêm do AppLayout como closures novas a cada render dele —
// por isso nenhum efeito aqui depende delas (só refs, atualizadas a cada
// render sem precisar de efeito pra isso): clicar em qualquer coisa que
// faça o AppLayout re-renderizar (ex. selecionar um item na árvore) não pode
// reiniciar o efeito de gravação e encerrar o vídeo no meio.
//
// Destaque de clique (toggle na barrinha, ver MousePointerClick): o anel só
// aparece pra cliques DENTRO da janela do DevFlow (é um listener de mousedown
// nela mesma, capturado porque faz parte do que a WGC grava). No modo "Tela
// toda", clicar em OUTRA janela não gera anel nenhum — pegar isso exigiria um
// hook de mouse global no Rust, fora do escopo por enquanto.
// ─────────────────────────────────────────────────────────────────────────

export interface ScreenRecorderProps {
  onClose: () => void;
  onError?: (message: string) => void;
  /** Vídeo que ficou no temporário porque a página recarregou no meio: só falta salvar. */
  recovered?: string | null;
}

type Phase = 'choosing-source' | 'selecting' | 'selecting-region' | 'countdown' | 'starting' | 'recording' | 'paused' | 'stopping' | 'saving' | 'unsaved' | 'done' | 'editing' | 'error';
type CaptureMode = 'window' | 'fullScreen';
type RegionArg = { x: number; y: number; width: number; height: number };
type BarWindow = { close: () => Promise<void>; emit: (event: string, payload?: unknown) => Promise<void> };
type RegionWindow = { close: () => Promise<void> };
type OverlayWindow = BarWindow & { place: (x: number, y: number) => Promise<void> };

interface Point {
  x: number;
  y: number;
}

export function ScreenRecorder(props: ScreenRecorderProps) {
  // O atalho com o "Vídeo salvo" ainda na tela grava de novo: key nova, estado zerado.
  const [take, setTake] = useState(0);
  return <RecorderSession key={take} {...props} recovered={take === 0 ? props.recovered : null} onRestart={() => setTake(t => t + 1)} />;
}

function RecorderSession({ onClose, onError, recovered, onRestart }: ScreenRecorderProps & { onRestart: () => void }) {
  const onCloseRef = useRef(onClose);
  const onErrorRef = useRef(onError);
  onCloseRef.current = onClose;
  onErrorRef.current = onError;

  const [phase, setPhase] = useState<Phase>(recovered ? 'stopping' : 'choosing-source');
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [countdown, setCountdown] = useState(3);
  // Janela da contagem: os números esperam ela abrir e, se não abrir, aparecem
  // aqui mesmo.
  const [countdownWindow, setCountdownWindow] = useState<'opening' | 'ready' | 'failed'>('opening');
  const countdownWindowRef = useRef<OverlayWindow | null>(null);
  const borderWindowRef = useRef<OverlayWindow | null>(null);
  const stopFollowingRef = useRef<(() => void) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  // Destaque de clique (anel no ponto clicado, só cosmético): liga/desliga
  // pela barrinha, persiste pra próxima gravação (ver scrimClickHighlight).
  const [clickHighlightEnabled, setClickHighlightEnabled] = useState(false);
  const [pings, setPings] = useState<{ id: number; x: number; y: number }[]>([]);
  const pingIdRef = useRef(0);
  const pickingRef = useRef(false);

  useEffect(() => {
    void loadClickHighlightEnabled().then(setClickHighlightEnabled);
  }, []);
  const [shortcuts, setShortcuts] = useState<ScrimShortcuts>(DEFAULT_SCRIM_SHORTCUTS);
  // A barrinha (janela separada) falhou ao abrir: sem ela o usuário fica sem
  // controle nenhum pra pausar/parar fora do atalho de teclado (que exige
  // foco no DevFlow) — nesse caso mostra um fallback mínimo na própria
  // janela principal em vez de renderizar null durante a gravação.
  const [barFailed, setBarFailed] = useState(false);
  const [barReady, setBarReady] = useState(false);
  // Vídeo pronto mas ainda no temporário: a pessoa fechou o "Salvar como" ou o
  // destino falhou. Só some se ela mandar descartar.
  const [unsaved, setUnsaved] = useState<{ tempPath: string; message: string } | null>(null);
  // Por que parou, quando não foi a pessoa que parou (monitor desconectado, disco
  // cheio, página recarregada...).
  const [endedEarly, setEndedEarly] = useState<string | null>(null);

  const rect = start && current ? normalizeRect(start, current) : null;

  const startRef = useRef(0);
  const totalPausedRef = useRef(0);
  const pausedSinceRef = useRef<number | null>(null);
  const recordingRef = useRef(false);
  const mountedRef = useRef(true);
  const barWindowRef = useRef<BarWindow | null>(null);
  const togglePauseRef = useRef<() => void>(() => {});
  const handleStopRef = useRef<() => void>(() => {});
  const captureEndedRef = useRef<() => void>(() => {});
  const closeRequestedRef = useRef<(e: { preventDefault: () => void }) => Promise<void>>(async () => {});
  const regionWindowRef = useRef<RegionWindow | null>(null);
  const regionMonitorRef = useRef<{ x: number; y: number } | null>(null);
  const onRegionSelectedRef = useRef<(r: RegionArg) => void>(() => {});
  const onRegionCancelRef = useRef<() => void>(() => {});
  // Monitor "ativo" (onde o DevFlow estava focado) pego assim que o usuário
  // escolhe a fonte, ANTES de abrir o overlay de seleção de área — que rouba
  // o foco. Reaproveitado por openBarWindow pra decidir onde pôr a barrinha;
  // sem isso, perguntar de novo "qual é o monitor atual" só depois de fechar
  // o overlay podia pegar o monitor errado (foco ainda voltando pro DevFlow).
  const activeMonitorRef = useRef<Monitor | null>(null);
  // Com mais de um monitor dá pra gravar outro sem mudar o DevFlow de lugar.
  // `picked` vazio = o do DevFlow.
  const [monitors, setMonitors] = useState<{ all: Monitor[]; own: string | null }>({ all: [], own: null });
  const [picked, setPicked] = useState<Monitor | null>(null);
  useEffect(() => {
    Promise.all([availableMonitors(), currentMonitor()])
      .then(([all, own]) => setMonitors({ all: all.toSorted((a, b) => a.position.x - b.position.x || a.position.y - b.position.y), own: own?.name ?? null }))
      .catch(e => console.error('Gravação de tela: falha ao listar os monitores', e));
  }, []);
  // Captura nativa viva (caminho do temporário), desde o começo da contagem:
  // ela nasce pausada, pro encoder (que leva ~3s pra abrir) já estar pronto
  // quando a contagem zerar. Quem desmontar com isto preenchido para e descarta.
  const sessionRef = useRef<Promise<string> | null>(null);

  useEffect(() => {
    void loadScrimShortcuts().then(setShortcuts);
  }, []);

  // Barrinha de controle: janela separada (recorder-bar/page.tsx) em vez de
  // um overlay dentro da própria janela do DevFlow, pra dar pra arrastar e,
  // com contentProtected na criação, não aparecer no vídeo gravado (um
  // overlay de DOM normal apareceria, já que faz parte do que é renderizado
  // na tela). Aberta só enquanto grava (fecha em stop/erro/desmontagem).
  const closeBarWindow = async () => {
    const win = barWindowRef.current;
    barWindowRef.current = null;
    await win?.close().catch(() => {});
  };

  // Devolve se a barrinha realmente abriu (tauri://created) — falso em erro
  // ou se, depois de 2s, nem criou nem deu erro (trata como falha também,
  // pra sempre cair no fallback em vez de deixar a gravação sem controle).
  const openBarWindow = async (): Promise<boolean> => {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    if (!recordingRef.current) return false; // parou/fechou durante o import
    const label = `recorder-bar-${Date.now()}`;
    const width = 190; // +30 pro botão de destaque de clique
    const height = 44;
    let position: { x: number; y: number } | null = null;
    const monitor = activeMonitorRef.current;
    if (monitor) {
      const { position: workPosPhysical, size: workSizePhysical } = monitor.workArea;
      const workPosLogical = workPosPhysical.toLogical(monitor.scaleFactor);
      const workSizeLogical = workSizePhysical.toLogical(monitor.scaleFactor);
      position = { x: Math.round(workPosLogical.x + (workSizeLogical.width - width) / 2), y: Math.round(workPosLogical.y + 12) };
    }
    const win = new WebviewWindow(label, {
      url: '/recorder-bar',
      width,
      height,
      minWidth: width,
      minHeight: height,
      resizable: false,
      decorations: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      shadow: false,
      focus: false,
      contentProtected: true,
      ...(position ? { x: position.x, y: position.y } : { center: true }),
    });
    barWindowRef.current = win;
    win.once('tauri://destroyed', () => {
      if (barWindowRef.current === win) { barWindowRef.current = null; setBarFailed(true); }
    });
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (ok: boolean) => { if (!settled) { settled = true; resolve(ok); } };
      win.once('tauri://created', () => {
        // Criada depois do prazo ou de já ter parado: ninguém mais ia fechar.
        if (barWindowRef.current !== win) { void win.close().catch(() => {}); settle(false); return; }
        // Em px físicos: a posição lógica da criação erra com DPI misto.
        if (monitor) {
          const { position: { x, y }, size } = monitor.workArea, scale = monitor.scaleFactor;
          void win.setPosition(new PhysicalPosition(Math.round(x + (size.width - width * scale) / 2), Math.round(y + 12 * scale))).catch(() => {});
        }
        settle(true);
      });
      win.once('tauri://error', (e) => { console.error('Gravação de tela: falha ao abrir a barrinha', e); settle(false); });
      setTimeout(() => settle(false), 2000);
    });
  };

  const closeOverlay = async (ref: RefObject<OverlayWindow | null>) => {
    const win = ref.current;
    ref.current = null;
    await win?.close().catch(() => {});
  };

  const closeOverlays = async () => {
    stopFollowingRef.current?.();
    stopFollowingRef.current = null;
    await Promise.all([closeOverlay(countdownWindowRef), closeOverlay(borderWindowRef)]);
  };

  // Janela por cima da tela que deixa os cliques passarem. `rect` em px físicos.
  const openOverlay = async (
    WebviewWindow: typeof import('@tauri-apps/api/webviewWindow').WebviewWindow,
    ref: RefObject<OverlayWindow | null>,
    label: string,
    url: string,
    rect: { x: number; y: number; width: number; height: number },
    scale: number,
    look: { transparent: boolean; contentProtected: boolean },
  ) => {
    const win = new WebviewWindow(`${label}-${Date.now()}`, {
      url,
      x: rect.x / scale,
      y: rect.y / scale,
      width: rect.width / scale,
      height: rect.height / scale,
      resizable: false,
      decorations: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      shadow: false,
      focus: false,
      ...look,
    });
    const place = (x: number, y: number) => win.setPosition(new PhysicalPosition(x, y));
    const overlay: OverlayWindow = { close: () => win.close(), emit: (event, payload) => win.emit(event, payload), place };
    ref.current = overlay;
    try {
      await new Promise<void>((resolve, reject) => {
        win.once('tauri://created', () => resolve());
        win.once('tauri://error', e => reject(new Error(String(e.payload))));
      });
      if (ref.current !== overlay) { void win.close().catch(() => {}); return; }
      await win.setIgnoreCursorEvents(true);
      // De novo em px físicos: a posição lógica da criação erra com DPI misto.
      await place(rect.x, rect.y);
      await win.setSize(new PhysicalSize(rect.width, rect.height));
    } catch (e) {
      // Sem deixar o clique passar, ela travaria o que está sendo gravado.
      if (ref.current === overlay) void closeOverlay(ref);
      throw e;
    }
  };

  // Contagem e borda da área, cada uma na sua janela. A contagem é protegida
  // contra captura: desenhada no próprio DevFlow, entrava no vídeo se a tela
  // demorasse a redesenhar. A borda fica por fora da área e NÃO é protegida: há
  // computador em que o Windows não desenha janela transparente com a proteção.
  const openOverlays = async (mode: CaptureMode, region?: RegionArg) => {
    const monitor = activeMonitorRef.current ?? await currentMonitor();
    if (!monitor) throw new Error('Monitor do DevFlow não encontrado.');
    const scale = monitor.scaleFactor;
    const main = getCurrentWindow();
    const [origin, bounds] = mode === 'window'
      ? await Promise.all([main.innerPosition(), main.innerSize()])
      : [monitor.position, monitor.size];
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    if (!mountedRef.current || !sessionRef.current) return; // cancelou
    const at = (rect: ReturnType<typeof borderRect>) => ({ ...rect, x: origin.x + rect.x, y: origin.y + rect.y });

    if (region) {
      const rect = borderRect(region, scale, mode === 'window' ? bounds : undefined);
      openOverlay(WebviewWindow, borderWindowRef, 'recorder-border', '/recorder-border.html', at(rect), scale, { transparent: true, contentProtected: false })
        .then(async () => {
          if (mode !== 'window' || !borderWindowRef.current) return;
          // A área é da janela do DevFlow: a borda anda junto com ela.
          const stop = await main.onMoved(() => {
            void main.innerPosition().then(p => borderWindowRef.current?.place(p.x + rect.x, p.y + rect.y)).catch(() => {});
          });
          if (borderWindowRef.current) stopFollowingRef.current = stop;
          else stop();
        })
        .catch(e => console.error('Gravação de tela: falha ao abrir a borda da área', e));
    }
    setTimeout(() => setCountdownWindow(w => (w === 'opening' ? 'failed' : w)), 4000);
    await openOverlay(WebviewWindow, countdownWindowRef, 'recorder-countdown', '/recorder-countdown', at(countdownRect(region, bounds, scale)), scale, { transparent: false, contentProtected: true });
  };

  // Overlay de seleção de área pro modo "Tela toda" (recorder-region/page.tsx):
  // janela transparente cobrindo o monitor inteiro (não só a área útil —
  // a gravação inclui a barra de tarefas), pra arrastar fora da janela do
  // DevFlow também. Fecha sozinha? Não — quem fecha é sempre a principal,
  // tanto numa seleção válida quanto no cancelamento (Esc) ou se o usuário
  // fechar essa janela na marra (Alt+F4 — daí o onRegionCancel reaproveitado
  // no tauri://destroyed).
  const closeRegionWindow = async () => {
    const win = regionWindowRef.current;
    regionWindowRef.current = null;
    await win?.close().catch(() => {});
  };

  // Larga tudo: fecha as janelas em volta e joga fora a captura que estiver viva.
  const abandon = async () => {
    mountedRef.current = false;
    recordingRef.current = false;
    const session = sessionRef.current;
    sessionRef.current = null;
    await Promise.all([closeBarWindow(), closeOverlays(), closeRegionWindow()]);
    const tempPath = await session?.catch(() => null);
    if (!tempPath) return;
    try { await invoke('stop_screen_recording'); } catch { /* já tinha caído: descarta igual */ }
    try { await invoke('discard_recording', { tempPath }); } catch { /* sobra um temporário */ }
  };

  const openRegionSelectWindow = async () => {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const monitor = picked ?? await currentMonitor();
    if (!mountedRef.current) return; // Esc antes do overlay existir
    if (!monitor) throw new Error('Monitor do DevFlow não encontrado.');
    regionMonitorRef.current = { x: monitor.position.x, y: monitor.position.y };
    const posLogical = monitor.position.toLogical(monitor.scaleFactor);
    const sizeLogical = monitor.size.toLogical(monitor.scaleFactor);
    const label = `recorder-region-${Date.now()}`;
    const win = new WebviewWindow(label, {
      url: '/recorder-region',
      x: posLogical.x,
      y: posLogical.y,
      width: sizeLogical.width,
      height: sizeLogical.height,
      resizable: false,
      decorations: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      shadow: false,
      transparent: true,
      focus: true,
      // Sem contentProtected: a captura só começa depois que ela fecha, e há
      // computador em que o Windows não desenha janela transparente protegida.
    });
    win.once('tauri://created', () => {
      if (regionWindowRef.current !== win) { void win.close().catch(() => {}); return; }
      // De novo em px físicos, como em openOverlay: noutro monitor o DPI pode ser outro.
      void win.setPosition(monitor.position).then(() => win.setSize(monitor.size)).catch(() => {});
    });
    win.once('tauri://error', (e) => {
      console.error('Gravação de tela: falha ao abrir a seleção de área', e);
      if (regionWindowRef.current !== win) return;
      regionWindowRef.current = null;
      setError('Não deu pra abrir a seleção de área.');
      setPhase('error');
    });
    win.once('tauri://destroyed', () => {
      if (regionWindowRef.current) { regionWindowRef.current = null; onRegionCancelRef.current(); }
    });
    regionWindowRef.current = win;
  };

  // Escuta os cliques de pausar/parar da barrinha — via refs (não pelos
  // handlers direto), senão o listener (deps: []) ficaria preso na closure
  // da primeira renderização, com phase ainda 'choosing-source'.
  useEffect(() => {
    const unlistenPause = listen('recorder-bar:pause', () => togglePauseRef.current());
    const unlistenStop = listen('recorder-bar:stop', () => handleStopRef.current());
    const unlistenClickHighlight = listen('recorder-bar:toggle-click-highlight', () => {
      setClickHighlightEnabled(prev => {
        const next = !prev;
        void saveClickHighlightEnabled(next);
        return next;
      });
    });
    return () => {
      void unlistenPause.then(f => f());
      void unlistenStop.then(f => f());
      void unlistenClickHighlight.then(f => f());
    };
  }, []);

  useEffect(() => {
    const unlistenReady = listen('recorder-bar:ready', () => setBarReady(true));
    const unlistenEnded = listen('recorder:ended', () => captureEndedRef.current());
    // Fechar o DevFlow não fecha as outras janelas: sem isto a gravação seguia
    // sozinha, com uma barrinha que não respondia mais.
    const unlistenClose = getCurrentWindow().onCloseRequested(e => closeRequestedRef.current(e));
    return () => { for (const unlisten of [unlistenReady, unlistenEnded, unlistenClose]) void unlisten.then(f => f()); };
  }, []);

  useEffect(() => {
    const unlisten = listen('recorder-countdown:ready', () => { if (countdownWindowRef.current) setCountdownWindow('ready'); });
    return () => { void unlisten.then(f => f()); };
  }, []);

  useEffect(() => {
    if (countdownWindow !== 'ready') return;
    const state: RecorderCountdownState = { countdown, hint: `Organize a tela... ${shortcuts.cancel} no DevFlow cancela.` };
    void countdownWindowRef.current?.emit('recorder-countdown:state', state).catch(() => {});
  }, [countdownWindow, countdown, shortcuts.cancel]);

  // Mesma ideia pro overlay de seleção de área no modo "Tela toda"
  // (recorder-region/page.tsx): área escolhida ou Esc chegam por evento.
  useEffect(() => {
    const unlistenSelected = listen<RegionArg>('recorder-region:selected', (e) => onRegionSelectedRef.current(e.payload));
    const unlistenCancel = listen('recorder-region:cancel', () => onRegionCancelRef.current());
    return () => {
      void unlistenSelected.then(f => f());
      void unlistenCancel.then(f => f());
    };
  }, []);

  // Só desmonta de verdade quando o componente some da árvore (ScrimMode
  // deixa de ser 'video'), nunca por re-render do pai — por isso deps: [].
  useEffect(() => {
    mountedRef.current = true;
    return () => { void abandon(); };
  }, []);

  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setElapsedMs(Date.now() - startRef.current - totalPausedRef.current), 250);
    return () => clearInterval(id);
  }, [phase]);

  // Mantém a barrinha (janela separada) com o tempo/estado atual.
  useEffect(() => {
    const win = barWindowRef.current;
    if (!win || (phase !== 'recording' && phase !== 'paused')) return;
    const seconds = Math.floor(elapsedMs / 1000);
    void win.emit('recorder-bar:state', {
      phase,
      mm: String(Math.floor(seconds / 60)).padStart(2, '0'),
      ss: String(seconds % 60).padStart(2, '0'),
      pauseHint: `${phase === 'recording' ? 'Pausar' : 'Retomar'} (${shortcuts.pause})`,
      stopHint: `Parar e salvar (${shortcuts.startRecording})`,
      clickHighlight: clickHighlightEnabled,
      clickHighlightHint: `Destaque de clique no vídeo: ${clickHighlightEnabled ? 'ligado' : 'desligado'}`,
    }).catch(() => {});
  }, [phase, elapsedMs, shortcuts, clickHighlightEnabled, barReady]);

  // Desenha o anel de destaque DENTRO da janela principal — é o que está
  // sendo gravado (ver comentário mais abaixo, antes do "if (phase ===
  // 'recording' ...)"), diferente da barrinha, que fica numa janela à parte
  // justamente pra NÃO aparecer no vídeo.
  useEffect(() => {
    if (!clickHighlightEnabled || phase !== 'recording') return;
    const onMouseDown = (e: MouseEvent) => {
      const id = ++pingIdRef.current;
      setPings(prev => [...prev, { id, x: e.clientX, y: e.clientY }]);
      setTimeout(() => setPings(prev => prev.filter(p => p.id !== id)), 600);
    };
    window.addEventListener('mousedown', onMouseDown, true);
    return () => window.removeEventListener('mousedown', onMouseDown, true);
  }, [clickHighlightEnabled, phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape sempre cancela, além do atalho configurável (padrão também é Escape).
      // Gravando não: fechar um menu do DevFlow com Esc encerrava o vídeo no meio.
      const isCancel = e.key === 'Escape' || matchesCombo(e, shortcuts.cancel);
      if (isCancel && (phase === 'choosing-source' || phase === 'selecting' || phase === 'selecting-region' || phase === 'countdown' || phase === 'starting' || phase === 'done' || phase === 'error')) { onCloseRef.current(); return; }
      const isStop = !e.repeat && matchesCombo(e, shortcuts.startRecording);
      if (isStop && (phase === 'done' || phase === 'error')) { e.preventDefault(); onRestart(); return; }
      if (isStop && (phase === 'recording' || phase === 'paused')) { e.preventDefault(); void handleStop(); return; }
      if (!e.repeat && matchesCombo(e, shortcuts.pause) && (phase === 'recording' || phase === 'paused')) {
        e.preventDefault();
        void togglePause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, shortcuts]);

  // Pausar e parar com outro programa em foco. Só enquanto grava: atalho global
  // tira a tecla dos outros programas. Registrado, ele também não chega no
  // keydown acima; se o registro falhar (tecla já em uso), o keydown atende.
  const isLive = phase === 'recording' || phase === 'paused';
  useEffect(() => {
    if (!isLive) return;
    const bind = (combo: string, action: () => void) => {
      if (!isGlobalCombo(combo)) return () => {};
      const key = combo.replace('Meta', 'Super'); // nome que o plugin entende
      const registered = register(key, e => { if (e.state === 'Pressed') action(); });
      registered.catch(e => {
        try { onErrorRef.current?.(`O atalho ${combo} só vai funcionar com o DevFlow em foco: ${e instanceof Error ? e.message : String(e)}`); } catch { /* nada a fazer */ }
      });
      return () => { registered.then(() => unregister(key)).catch(() => {}); };
    };
    const unbindPause = bind(shortcuts.pause, () => togglePauseRef.current());
    const unbindStop = bind(shortcuts.startRecording, () => handleStopRef.current());
    return () => { unbindPause(); unbindStop(); };
  }, [isLive, shortcuts.pause, shortcuts.startRecording]);

  // Tempo pra ler "Vídeo salvo" e, se quiser, escolher "Cortar / GIF" ou "Abrir
  // pasta" antes da barra sumir sozinha.
  useEffect(() => {
    if (phase !== 'done' || endedEarly) return; // parou sozinha: o aviso espera ser lido
    let id: ReturnType<typeof setTimeout> | undefined;
    const start = () => { id = setTimeout(() => onCloseRef.current(), 10_000); };
    // Com outro programa na frente ninguém leu ainda: conta a partir da volta.
    if (document.hasFocus()) start();
    else window.addEventListener('focus', start, { once: true });
    return () => { clearTimeout(id); window.removeEventListener('focus', start); };
  }, [phase, endedEarly]);

  // O resultado só aparece no DevFlow: com outro programa na frente, pisca na barra
  // de tarefas.
  useEffect(() => {
    if ((phase !== 'done' && phase !== 'unsaved' && phase !== 'error') || document.hasFocus()) return;
    void getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {});
  }, [phase]);

  const recoveringRef = useRef(false);
  useEffect(() => {
    if (!recovered || recoveringRef.current) return; // uma vez só: salvar move o arquivo
    recoveringRef.current = true;
    setEndedEarly('O DevFlow recarregou e a gravação parou');
    void storeVideo(recovered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fase 1: escolher a região (igual o Print Scrim) ────────────────────
  const handleMouseDown = (e: ReactMouseEvent) => {
    if (phase !== 'selecting') return;
    setStart({ x: e.clientX, y: e.clientY });
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    if (phase !== 'selecting' || !start) return;
    setCurrent(clampPoint({ x: e.clientX, y: e.clientY }, window.innerWidth, window.innerHeight));
  };

  const handleMouseUp = () => {
    if (phase !== 'selecting') return;
    if (!rect || rect.w < MIN_VIDEO_SIZE || rect.h < MIN_VIDEO_SIZE) {
      setStart(null);
      setCurrent(null);
      return;
    }
    const scale = window.devicePixelRatio || 1;
    const physical = scaleRect(rect, scale, scale);
    startCountdown('window', { x: physical.x, y: physical.y, width: physical.w, height: physical.h });
  };

  // Escolha inicial: janela do DevFlow (com seleção de região, igual o Print
  // Scrim), a tela toda sem recorte (mostra o que estiver na frente do
  // DevFlow também) ou uma área dessa tela toda — nesse caso a seleção não
  // pode ser o overlay de DOM de dentro do DevFlow (só enxerga a própria
  // janela do app), então abre uma janela transparente cobrindo o monitor
  // inteiro (recorder-region/page.tsx) só pra arrastar.
  const chooseSource = (mode: CaptureMode, pickRegion?: boolean) => {
    // Pega o monitor ATUAL (DevFlow ainda com foco) antes de qualquer coisa
    // async rolar — em especial antes de abrir o overlay de seleção de área,
    // que rouba o foco; currentMonitor() depois disso podia devolver o
    // monitor errado pra barrinha.
    if (mode === 'fullScreen' && picked) activeMonitorRef.current = picked;
    else void currentMonitor()
      .then((m) => { activeMonitorRef.current = m; })
      .catch((e) => console.error('Gravação de tela: não foi possível identificar o monitor atual', e));
    if (mode === 'window') { setPhase('selecting'); return; }
    if (!pickRegion) { startCountdown('fullScreen'); return; }
    onRegionSelectedRef.current = (region) => {
      const origin = regionMonitorRef.current;
      void closeRegionWindow();
      if (!origin) return;
      // O overlay pode nascer uns px fora do canto do monitor (DPI misto): o
      // backend não aceita posição negativa, e o que passa da borda ele corta.
      const x = region.x - origin.x, y = region.y - origin.y;
      startCountdown('fullScreen', {
        x: Math.max(0, x),
        y: Math.max(0, y),
        width: region.width + Math.min(0, x),
        height: region.height + Math.min(0, y),
      });
    };
    onRegionCancelRef.current = () => { void closeRegionWindow(); onCloseRef.current(); };
    setPhase('selecting-region');
    openRegionSelectWindow().catch((e) => {
      console.error('Gravação de tela: falha ao abrir a seleção de área', e);
      setError('Não deu pra abrir a seleção de área.');
      setPhase('error');
    });
  };

  // Fonte/área escolhidas: dá 3s pra organizar a tela enquanto a captura
  // aquece, pausada (ver sessionRef).
  const startCountdown = (mode: CaptureMode, region?: RegionArg) => {
    if (sessionRef.current) return;
    sessionRef.current = loadVideoQuality().then(quality => invoke<string>('start_screen_recording', { mode, region, quality, monitor: mode === 'fullScreen' ? picked?.name : undefined }));
    sessionRef.current.catch(() => {}); // o erro é tratado em beginRecording
    setCountdown(3);
    setCountdownWindow('opening');
    setPhase('countdown');
    openOverlays(mode, region).catch(e => {
      console.error('Gravação de tela: falha ao abrir a contagem', e);
      setCountdownWindow('failed');
    });
  };

  useEffect(() => {
    if (phase !== 'countdown' || countdownWindow === 'opening') return;
    // Ao chegar em "1", passa 1s mostrando ele e só DEPOIS começa — nunca
    // mostra "0" na tela.
    if (countdown <= 1) {
      const id = setTimeout(() => void beginRecording(), 1000);
      return () => clearTimeout(id);
    }
    const id = setTimeout(() => setCountdown(c => c - 1), 1000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, countdown, countdownWindow]);

  const beginRecording = async () => {
    try {
      await sessionRef.current;
      // Já está pausada: serve só pra esperar o encoder abrir (ou devolver o erro
      // dele). A contagem fica na tela até lá — enquanto ele abre não chega quadro
      // novo, e o vídeo começaria com a imagem dela.
      await invoke('pause_screen_recording', { paused: true });
      if (!mountedRef.current) return; // Esc: a desmontagem já parou e descartou
      setPhase('starting');
      void closeOverlay(countdownWindowRef);
      // Tempo de chegar um quadro sem a contagem: retomar grava o último visto.
      await new Promise(resolve => setTimeout(resolve, 200));
      if (!mountedRef.current) return;
      await invoke('pause_screen_recording', { paused: false });
      if (!mountedRef.current) return;
      recordingRef.current = true;
      startRef.current = Date.now();
      // Já está gravando: enquanto a barrinha abre, os atalhos precisam valer.
      setPhase('recording');
      const barOk = await openBarWindow();
      // Parou (ou fechou) enquanto a barrinha abria.
      if (!recordingRef.current) return;
      setBarFailed(!barOk);
      if (!barOk) {
        void closeBarWindow();
        try { onErrorRef.current?.('A barrinha de controle da gravação não abriu — use os botões aqui mesmo pra pausar/parar.'); } catch { /* nada a fazer */ }
      }
    } catch (e) {
      if (!mountedRef.current) return; // cancelou: não é falha
      const message = e instanceof Error ? e.message : String(e);
      console.error('Gravação de tela: falha ao iniciar', e);
      void closeBarWindow();
      void closeOverlays();
      setError(`Não deu pra começar a gravar: ${message}`);
      setPhase('error');
      try { onErrorRef.current?.(`Falha ao iniciar a gravação: ${message}`); } catch { /* nada a fazer */ }
    }
  };

  const togglePause = async () => {
    if (phase === 'recording') {
      setPhase('paused');
      pausedSinceRef.current = Date.now();
      try {
        await invoke('pause_screen_recording', { paused: true });
      } catch (e) {
        console.error('Gravação de tela: falha ao pausar', e);
        captureEnded(); // só falha com a captura morta: salva o que deu
      }
    } else if (phase === 'paused') {
      if (pausedSinceRef.current !== null) {
        totalPausedRef.current += Date.now() - pausedSinceRef.current;
        pausedSinceRef.current = null;
      }
      setPhase('recording');
      try {
        await invoke('pause_screen_recording', { paused: false });
      } catch (e) {
        console.error('Gravação de tela: falha ao retomar', e);
        captureEnded();
      }
    }
  };

  const captureEnded = () => {
    if (!recordingRef.current) return; // foi a pessoa que parou
    setEndedEarly('A gravação parou sozinha');
    try { onErrorRef.current?.('A gravação parou sozinha: a tela foi desconectada ou a captura falhou.'); } catch { /* nada a fazer */ }
    void handleStop();
  };

  // Devolve se o vídeo ficou salvo.
  const handleStop = async (): Promise<boolean> => {
    // Clique duplo, ou atalho junto com a barrinha: a segunda parada dava erro por
    // cima do vídeo que ainda estava sendo salvo.
    if (!recordingRef.current) return false;
    setPhase('stopping');
    recordingRef.current = false;
    sessionRef.current = null;
    void closeBarWindow();
    void closeOverlays();
    let tempPath: string;
    try {
      tempPath = await invoke<string>('stop_screen_recording');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error('Gravação de tela: falha ao parar', e);
      setError(`Não deu pra finalizar o vídeo: ${message}`);
      setPhase('error');
      try { onErrorRef.current?.(`Falha ao finalizar a gravação: ${message}`); } catch { /* nada a fazer */ }
      return false;
    }
    return storeVideo(tempPath);
  };

  const storeVideo = async (tempPath: string): Promise<boolean> => {
    // Pasta padrão já definida (Settings → Shortcuts, ou escolhida numa
    // gravação anterior): salva direto ali, sem perguntar de novo.
    try {
      const defaultFolder = await loadDefaultVideoFolder();
      if (defaultFolder) {
        const target = await join(defaultFolder, `devflow-${timestampForFileName()}.mp4`);
        await invoke('save_recording', { tempPath, destPath: target });
        setSavedPath(target);
        setPhase('done');
        return true;
      }
    } catch (e) {
      // Pasta apagada, pendrive/rede fora do ar: pergunta em vez de perder o vídeo.
      console.error('Gravação de tela: falha ao salvar na pasta padrão', e);
    }
    return askWhereToSave(tempPath);
  };

  const askWhereToSave = async (tempPath: string): Promise<boolean> => {
    setPhase('saving');
    let message = 'O vídeo ainda não foi salvo.';
    try {
      const destPath = await save({ defaultPath: `devflow-${timestampForFileName()}.mp4`, filters: [{ name: 'MP4', extensions: ['mp4'] }] });
      if (destPath) {
        await invoke('save_recording', { tempPath, destPath });
        // A pasta escolhida vira o padrão das próximas.
        await saveDefaultVideoFolder(await dirname(destPath)).catch(() => {});
        setSavedPath(destPath);
        setPhase('done');
        return true;
      }
    } catch (e) {
      console.error('Gravação de tela: falha ao salvar', e);
      message = `Não deu pra salvar o vídeo: ${e instanceof Error ? e.message : String(e)}`;
      try { onErrorRef.current?.(message); } catch { /* nada a fazer */ }
    }
    setUnsaved({ tempPath, message });
    setPhase('unsaved');
    return false;
  };

  const discardUnsaved = async (tempPath: string) => {
    await invoke('discard_recording', { tempPath }).catch(e => console.error('Gravação de tela: falha ao descartar', e));
    onCloseRef.current();
  };

  // Fechar o DevFlow: gravando, para e salva antes; sem conseguir, ou com um vídeo
  // ainda por salvar, continua aberto. Fora disso só larga o que estiver aberto.
  const handleCloseRequested = async (e: { preventDefault: () => void }) => {
    if (phase === 'stopping' || phase === 'saving' || phase === 'unsaved') e.preventDefault();
    else if (!recordingRef.current) await abandon();
    else if (!(await handleStop())) e.preventDefault();
  };

  const editSavedVideo = async () => {
    if (pickingRef.current) return; // clique duplo abria duas janelas de escolha
    pickingRef.current = true;
    try {
      const folder = await loadDefaultVideoFolder();
      const path = await open({ defaultPath: folder ?? undefined, filters: [{ name: 'MP4', extensions: ['mp4'] }] });
      if (!path) return; // desistiu: continua na escolha
      setSavedPath(path);
      setPhase('editing');
    } catch (e) {
      const message = `Não deu pra escolher o vídeo: ${e instanceof Error ? e.message : String(e)}`;
      setError(message);
      setPhase('error');
      onErrorRef.current?.(message);
    } finally {
      pickingRef.current = false;
    }
  };

  togglePauseRef.current = () => void togglePause();
  handleStopRef.current = () => void handleStop();
  captureEndedRef.current = captureEnded;
  closeRequestedRef.current = handleCloseRequested;

  // data-blocking-overlay nos dois casos abaixo: sem isto, Ctrl+Enter aqui
  // também disparava o "Enviar request" da aba por trás (ver
  // data-blocking-overlay em ScreenshotScrim.tsx).
  if (phase === 'choosing-source') {
    return (
      <div
        data-blocking-overlay
        className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/40"
        onClick={() => onCloseRef.current()}
      >
        <div
          onClick={e => e.stopPropagation()}
          className="max-w-[94vw] rounded-md border border-pm-border bg-pm-surface p-3 shadow-xl"
        >
          <div className="flex items-stretch gap-2">
            <button
              // Com o foco no editor de trás, o que se digitasse aqui ia pra lá.
              autoFocus
              onClick={() => chooseSource('window')}
              className="flex flex-col items-start gap-0.5 rounded px-3 py-2 text-left text-[13px] font-medium text-pm-text hover:bg-pm-hover"
            >
              Janela do DevFlow
              <span className="text-[11px] font-normal text-pm-text-muted">Deixa escolher a área, igual o print</span>
            </button>
            <button
              onClick={() => chooseSource('fullScreen')}
              className="flex flex-col items-start gap-0.5 rounded px-3 py-2 text-left text-[13px] font-medium text-pm-text hover:bg-pm-hover"
            >
              Tela toda
              <span className="text-[11px] font-normal text-pm-text-muted">Mostra o que estiver na frente do DevFlow também</span>
            </button>
            <button
              onClick={() => chooseSource('fullScreen', true)}
              className="flex flex-col items-start gap-0.5 rounded px-3 py-2 text-left text-[13px] font-medium text-pm-text hover:bg-pm-hover"
            >
              Área da tela
              <span className="text-[11px] font-normal text-pm-text-muted">Arrasta pra escolher o tamanho, em qualquer lugar da tela</span>
            </button>
            <button
              onClick={() => void editSavedVideo()}
              className="flex flex-col items-start gap-0.5 rounded border-l border-pm-border px-3 py-2 text-left text-[13px] font-medium text-pm-text hover:bg-pm-hover"
            >
              Editar vídeo salvo
              <span className="text-[11px] font-normal text-pm-text-muted">Corta ou vira GIF, sem gravar de novo</span>
            </button>
          </div>
          {monitors.all.length > 1 && (
            <div role="group" aria-label="Monitor a gravar" className="mt-2 flex flex-wrap items-center gap-1 border-t border-pm-border px-3 pt-2 text-[12px] text-pm-text-muted">
              <span title="Numerados da esquerda pra direita" className="mr-1">Monitor da tela toda ou da área:</span>
              {monitors.all.map((m, i) => {
                const own = m.name === monitors.own;
                const active = picked ? picked.name === m.name : own;
                return (
                  <button
                    key={m.name ?? i}
                    aria-pressed={active}
                    onClick={() => setPicked(own ? null : m)}
                    className={`rounded border px-2 py-1 ${active ? 'border-pm-accent text-pm-text' : 'border-transparent hover:bg-pm-hover'}`}
                  >
                    {i + 1} · {m.size.width}×{m.size.height}{own && ' (DevFlow)'}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (phase === 'selecting') {
    return (
      <div
        data-blocking-overlay
        className="fixed inset-0 select-none"
        style={{ zIndex: 20000, cursor: 'crosshair' }}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      >
        <div
          className="absolute border border-pm-accent"
          style={
            rect
              ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)' }
              : { inset: 0, boxShadow: 'none', background: 'rgba(0,0,0,0.25)' }
          }
        />
        {rect && <SelectionSize rect={rect} />}
        <p className="absolute left-1/2 top-4 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 text-[12px] text-pm-text-secondary shadow-lg">
          Arraste pra escolher a área a gravar... {shortcuts.cancel} cancela.
        </p>
      </div>
    );
  }

  // 'selecting-region': quem mostra a seleção é a janela separada
  // (recorder-region/page.tsx) cobrindo o monitor — nada pra desenhar aqui
  // (e desenhar algo region aqui duplicaria o escurecido por cima do
  // DevFlow). 'starting'/'recording'/'paused': já estão sendo capturados
  // (ou quase), então qualquer coisa desenhada na própria janela do DevFlow
  // apareceria no vídeo — é a barrinha (janela separada, com
  // contentProtected) que mostra tempo/pausar/parar nessas fases.
  if (phase === 'countdown') {
    if (countdownWindow !== 'failed') return null;
    return (
      <div data-blocking-overlay className="fixed inset-0 z-[20000] flex flex-col items-center justify-center gap-2 bg-black/40">
        <span className="text-[64px] font-bold text-white">{countdown}</span>
        <span className="text-[12px] text-pm-text-secondary">Organize a tela... {shortcuts.cancel} cancela.</span>
      </div>
    );
  }

  if (phase === 'editing' && savedPath) {
    return <VideoEditor path={savedPath} onClose={() => onCloseRef.current()} onError={message => onErrorRef.current?.(message)} />;
  }

  if (phase === 'selecting-region' || phase === 'starting') return null;
  if ((phase === 'recording' || phase === 'paused') && !barFailed) {
    // Só os anéis de destaque de clique (se ligado) — o resto da barrinha
    // mora na janela separada (contentProtected), que não aparece gravada.
    if (pings.length === 0) return null;
    return (
      <div className="pointer-events-none fixed inset-0 z-[20000]">
        {pings.map(p => (
          <span
            key={p.id}
            className="click-highlight-ping absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-pm-accent"
            style={{ left: p.x, top: p.y }}
          />
        ))}
      </div>
    );
  }

  // Fallback: a barrinha não abriu, então mostra os controles aqui mesmo —
  // ainda que isso signifique que eles apareçam no vídeo — já que não ter
  // controle nenhum pra parar a gravação é bem pior. Os anéis de destaque de
  // clique (se ligado) também precisam aparecer aqui — sem isso, com a
  // barrinha falhada, o toggle fica "ligado" sem nenhum efeito visível.
  if (phase === 'recording' || phase === 'paused') {
    const seconds = Math.floor(elapsedMs / 1000);
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    return (
      <>
        <div className="fixed left-1/2 top-4 z-[20000] flex -translate-x-1/2 items-center gap-2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 shadow-lg">
          <span className={`h-2 w-2 rounded-full ${phase === 'recording' ? 'bg-red-500' : 'bg-pm-text-muted'}`} />
          <span className="text-[12px] text-pm-text-secondary">{mm}:{ss}</span>
          <button onClick={() => void togglePause()} className="rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover">
            {phase === 'recording' ? 'Pausar' : 'Retomar'}
          </button>
          <button onClick={() => void handleStop()} className="rounded px-2 py-1 text-[12px] font-medium text-white bg-pm-accent hover:opacity-90">
            Parar
          </button>
        </div>
        {pings.length > 0 && (
          <div className="pointer-events-none fixed inset-0 z-[20000]">
            {pings.map(p => (
              <span
                key={p.id}
                className="click-highlight-ping absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-pm-accent"
                style={{ left: p.x, top: p.y }}
              />
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="fixed left-1/2 top-4 z-[20000] w-max max-w-[94vw] -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 shadow-lg">
      {phase === 'stopping' && <p className="text-[12px] text-pm-text-secondary">Finalizando...</p>}
      {phase === 'saving' && <p className="text-[12px] text-pm-text-secondary">Escolha onde salvar o vídeo...</p>}
      {phase === 'done' && (
        <div className="flex items-center gap-2">
          <p className="text-[12px] text-pm-text-secondary">
            {endedEarly ? `${endedEarly}; o vídeo até ali foi salvo.` : 'Vídeo salvo.'}
          </p>
          {savedPath && (
            <>
              <button onClick={() => setPhase('editing')} className="rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover">
                Cortar / GIF
              </button>
              <RevealButton path={savedPath} />
            </>
          )}
          {endedEarly && (
            <button onClick={() => onCloseRef.current()} className="rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover">
              Fechar
            </button>
          )}
        </div>
      )}
      {phase === 'unsaved' && unsaved && (
        <div role="alert" className="flex items-center gap-2">
          <p className="max-w-[60vw] break-words text-[12px] text-pm-text">{unsaved.message}</p>
          <button onClick={() => void askWhereToSave(unsaved.tempPath)} className="rounded bg-pm-accent px-2 py-1 text-[12px] font-medium text-white hover:opacity-90">
            Salvar
          </button>
          <button onClick={() => void discardUnsaved(unsaved.tempPath)} className="rounded px-2 py-1 text-[12px] text-red-400 hover:bg-pm-hover">
            Descartar
          </button>
        </div>
      )}
      {phase === 'error' && (
        <div className="flex items-center gap-2">
          <p className="max-w-[60vw] break-words text-[12px] text-red-400">{error}</p>
          <button onClick={() => onCloseRef.current()} className="rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover">
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}
