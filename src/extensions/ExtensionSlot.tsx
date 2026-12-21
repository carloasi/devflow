'use client';

import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { GripHorizontal } from 'lucide-react';
import { EXTENSION_API_SCRIPT, UseExtensionHostResult } from './useExtensionHost';

interface ExtensionSlotProps {
  host: UseExtensionHostResult;
  slot: 'statusBar';
}

// Variáveis de tema repassadas pro iframe: sem isso a extensão não teria
// como acompanhar o tema escolhido no app (ela não enxerga o CSS de fora).
const THEME_VARS = [
  '--color-pm-bg',
  '--color-pm-surface',
  '--color-pm-sidebar',
  '--color-pm-hover',
  '--color-pm-row-active',
  '--color-pm-border',
  '--color-pm-text',
  '--color-pm-text-secondary',
  '--color-pm-text-muted',
  '--color-pm-accent',
];

function readThemeVars(): string {
  if (typeof document === 'undefined') return '';
  const styles = getComputedStyle(document.documentElement);
  return THEME_VARS.map(name => `${name}: ${styles.getPropertyValue(name).trim()};`).join(' ');
}

// Um iframe com srcDoc herda a CSP da janela, que não roda script embutido — e a
// extensão é toda embutida. Por isso, no app, ela roda numa moldura que o Rust
// serve (extensions.rs) e que pede o HTML quando está pronta. Fora do Tauri, srcDoc.
const FRAME_READY = 'devflow-extension-ready';

function frameUrl(): string | undefined {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return undefined;
  return convertFileSrc('frame', 'devflow-ext');
}

export function ExtensionSlot({ host, slot }: ExtensionSlotProps) {
  const themeCss = useMemo(readThemeVars, []);

  const items = host.extensions.filter(extension => {
    if (extension.error) return false;
    if (host.disabledIds.includes(extension.id)) return false;
    if (slot === 'statusBar') return (extension.contributes?.statusBarItems?.length ?? 0) > 0;
    return false;
  });

  if (items.length === 0) return null;

  return (
    <>
      {items.map(extension => (
        <ExtensionFrame
          key={`${extension.id}:${extension.path}`}
          host={host}
          id={extension.id}
          name={extension.name}
          html={extension.html}
          themeCss={themeCss}
        />
      ))}
    </>
  );
}

interface ExtensionFrameProps {
  host: UseExtensionHostResult;
  id: string;
  name: string;
  html: string;
  themeCss: string;
}

function ExtensionFrame({ host, id, name, html, themeCss }: ExtensionFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const size = host.frameSizes[id] ?? { width: 140, height: 22, expanded: false, collapsedWidth: 140 };
  // Expandido o iframe vira overlay, então o espaço reservado na barra de
  // status continua sendo o do widget colapsado — senão abriria um buraco do
  // tamanho do painel toda vez que a extensão abrisse.
  const slotWidth = size.expanded ? size.collapsedWidth : size.width;

  // Deslocamento do canto padrão (inferior direito) após arrastar pela alça.
  // Fica fora do iframe (sandbox, outra origem) de propósito: arrastar lendo
  // mousemove de dentro dele quebraria assim que o cursor saísse da área do
  // próprio iframe, sem captura entre origens pra continuar recebendo.
  const [drag, setDrag] = useState({ dx: 0, dy: 0 });
  const dragStartRef = useRef<{ x: number; y: number; baseDx: number; baseDy: number } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      setDrag({ dx: start.baseDx + (e.clientX - start.x), dy: start.baseDy + (e.clientY - start.y) });
    };
    const onUp = () => { dragStartRef.current = null; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const handleDragStart = (e: ReactMouseEvent) => {
    dragStartRef.current = { x: e.clientX, y: e.clientY, baseDx: drag.dx, baseDy: drag.dy };
    e.preventDefault();
  };

  // A API é injetada antes do conteúdo da extensão — assim `devflow` já
  // existe quando os scripts dela rodam, e ela não precisa importar nada.
  const srcDoc = useMemo(
    () => `<style>:root { ${themeCss} }</style>${EXTENSION_API_SCRIPT}${html}`,
    [themeCss, html]
  );

  useEffect(() => {
    host.registerFrame(id, ref.current?.contentWindow ?? null);
  }, [host, id, srcDoc]);

  const src = frameUrl();
  useEffect(() => {
    if (!src) return;
    const answer = (event: MessageEvent) => {
      if (event.data !== FRAME_READY || !event.source || event.source !== ref.current?.contentWindow) return;
      // '*': a moldura tem origem opaca; quem recebe é a janela conferida acima.
      (event.source as Window).postMessage({ devflowExtensionHtml: srcDoc }, '*');
    };
    window.addEventListener('message', answer);
    return () => window.removeEventListener('message', answer);
  }, [src, srcDoc]);

  const HANDLE_H = 16;

  // O contêiner do painel (e o slot da alça dentro dele) fica SEMPRE presente
  // na árvore, só com classe/estilo diferentes — só o conteúdo (handle) entra
  // e sai condicionalmente, nunca a posição do iframe. Um `return` com forma
  // de árvore diferente pro caso colapsado desmontava e remontava o iframe
  // ao expandir (o React só reaproveita o nó quando tipo e posição batem),
  // perdendo o estado JS de dentro dele e fechando o painel sozinho.
  return (
    <div className="relative flex h-full items-center" style={{ width: slotWidth }}>
      <div
        className={
          size.expanded
            ? 'absolute overflow-hidden rounded-lg border border-pm-border bg-pm-surface shadow-2xl'
            : undefined
        }
        style={
          size.expanded
            ? {
                bottom: 0,
                right: 0,
                width: size.width,
                height: size.height + HANDLE_H,
                transform: `translate(${drag.dx}px, ${drag.dy}px)`,
                zIndex: 10060,
              }
            : undefined
        }
      >
        {size.expanded && (
          <div
            onMouseDown={handleDragStart}
            title="Drag to move"
            className="flex cursor-move items-center justify-center border-b border-pm-border bg-pm-hover"
            style={{ height: HANDLE_H }}
          >
            <GripHorizontal size={12} className="text-pm-text-muted" />
          </div>
        )}
        <iframe
          // HTML ou tema novo: moldura nova, que pede o conteúdo de novo.
          key={srcDoc}
          ref={ref}
          title={name}
          // allow-scripts sem allow-same-origin: a extensão roda em origem
          // opaca, sem acesso a storage/cookies do app.
          sandbox="allow-scripts"
          {...(src ? { src } : { srcDoc })}
          onLoad={() => host.registerFrame(id, ref.current?.contentWindow ?? null)}
          style={{ width: size.width, height: size.height }}
          className="border-0 bg-transparent"
        />
      </div>
    </div>
  );
}
