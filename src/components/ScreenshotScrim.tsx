'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
// html2canvas-pro (não o html2canvas puro): a versão original não entende
// funções de cor modernas (oklch/oklab, usadas pelo Tailwind v4) e falhava
// ao capturar a tela com "unsupported color function oklab".
import html2canvas from 'html2canvas-pro';
import { Image as TauriImage } from '@tauri-apps/api/image';
import { writeImage, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { ArrowRight, Circle, EyeOff, Highlighter, ListOrdered, MousePointer2, RectangleHorizontal, Square, Type, Undo2 } from 'lucide-react';
import { DEFAULT_SCRIM_SHORTCUTS, loadScrimShortcuts, matchesCombo } from '@/lib/scrimShortcuts';

// ─────────────────────────────────────────────────────────────────────────
// F9: tira uma "foto" da janela do DevFlow (não da tela toda — só
// o que está renderizado no app, via html2canvas), deixa escolher uma área
// arrastando o mouse e, dentro dela, desenhar retângulo/seta/texto/borrão por
// cima antes de copiar. Copia já achatado numa imagem só (não dá pra editar
// de novo depois). Nada é salvo em disco nem anexado a nada aqui.
// ─────────────────────────────────────────────────────────────────────────

interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Shape =
  | { type: 'rect'; x: number; y: number; w: number; h: number; color: string; strokeWidth: number }
  | { type: 'ellipse'; x: number; y: number; w: number; h: number; color: string; strokeWidth: number }
  | { type: 'arrow'; x1: number; y1: number; x2: number; y2: number; color: string; strokeWidth: number }
  | { type: 'text'; x: number; y: number; text: string; color: string; fontSize: number }
  // Marcador tipo marca-texto: retângulo preenchido semi-transparente, sem
  // espessura (sempre a mesma opacidade) — pra destacar uma área sem tapar
  // o que tem embaixo.
  | { type: 'highlight'; x: number; y: number; w: number; h: number; color: string }
  // Marcador numerado (passo 1, 2, 3...) — tamanho fixo, só move, não
  // redimensiona; o número é atribuído no clique (ver handleAnnotMouseDown).
  | { type: 'marker'; x: number; y: number; n: number; color: string }
  // Pixeliza a área por baixo (redigir token/senha visível no print) — sem
  // cor nem espessura, não é um desenho por cima, é a própria imagem embaixo
  // tornada ilegível.
  // `solid`: tarja preta opaca em vez do quadriculado.
  | { type: 'blur'; x: number; y: number; w: number; h: number; solid?: boolean };

type Tool = 'select' | 'rect' | 'ellipse' | 'arrow' | 'text' | 'highlight' | 'marker' | 'blur' | 'redact';

type DragState =
  | { mode: 'move'; index: number; start: Point; orig: Shape }
  | { mode: 'resize-rect'; index: number; anchor: Point }
  | { mode: 'resize-arrow'; index: number; which: 1 | 2 };

// Abaixo disso, uma forma vira praticamente invisível e quase impossível de
// clicar de novo pra apagar (hit test de retângulo exige acerto exato quando
// w/h é 0) — mesmo limiar já usado pra criar a seleção/formas novas.
const MIN_SHAPE_SIZE = 8;
// Menor lado de uma área de gravação de tela: com 16px o encoder H.264 do
// Windows já recusa o tamanho.
export const MIN_VIDEO_SIZE = 32;
// Raio do marcador numerado — tamanho fixo (não redimensiona), grande o
// bastante pra ler o número dentro mesmo com 2 dígitos.
const MARKER_RADIUS = 14;
// Opacidade fixa do marcador tipo marca-texto (highlight) — não é configurável.
const HIGHLIGHT_ALPHA = 0.35;
const DEFAULT_COLOR = '#ef4444';
const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#06b6d4', '#000000', '#ffffff'];
const STROKE_WIDTHS = [2, 4, 6];
const FONT_SIZES = [12, 14, 18, 24];
const DEFAULT_FONT_SIZE = 14;
// Tamanho do "quadriculado" do borrão, em px de CSS (escala junto com a tela) —
// grande o bastante pra não dar pra ler o que tinha embaixo.
const BLUR_BLOCK = 10;
// No máximo esse tanto de passos pra desfazer (Ctrl+Z) — não precisa de mais,
// e evita a pilha crescer sem limite numa edição longa.
const MAX_HISTORY = 50;

/** Dois pontos quaisquer (arrastar pode ir em qualquer direção) → retângulo normalizado. */
export function normalizeRect(start: Point, current: Point): Rect {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    w: Math.abs(current.x - start.x),
    h: Math.abs(current.y - start.y),
  };
}

/** Prende o ponto dentro de `w`x`h`: arrastando até fora da janela, o mouse
 *  continua mandando coordenadas (negativas, inclusive). */
export function clampPoint(p: Point, w: number, h: number): Point {
  return { x: Math.min(Math.max(p.x, 0), w), y: Math.min(Math.max(p.y, 0), h) };
}

/** "2026-01-31-14-05-09" na hora local (toISOString daria UTC). */
export function timestampForFileName(): string {
  return new Date().toLocaleString('sv').replace(/[: ]/g, '-');
}

/** Retângulo em px de CSS → px do canvas capturado (html2canvas escala por devicePixelRatio). */
export function scaleRect(rect: Rect, scaleX: number, scaleY: number): Rect {
  return {
    x: Math.round(rect.x * scaleX),
    y: Math.round(rect.y * scaleY),
    w: Math.round(rect.w * scaleX),
    h: Math.round(rect.h * scaleY),
  };
}

/** As duas pontas da "farpa" da seta, apontando pra (x2,y2) vindo de (x1,y1). */
export function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, size = 10): [Point, Point] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7; // ~25.7°, farpa nem muito aberta nem muito fechada
  return [
    { x: x2 - size * Math.cos(angle - spread), y: y2 - size * Math.sin(angle - spread) },
    { x: x2 - size * Math.cos(angle + spread), y: y2 - size * Math.sin(angle + spread) },
  ];
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Luminância aproximada (sRGB) — decide branco ou preto pro número do
 *  marcador ficar legível em cima de qualquer cor da paleta. */
function markerTextColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? '#000000' : '#ffffff';
}

/** Pra selecionar uma forma já desenhada clicando em cima dela (ferramenta "select"). */
function hitTestShape(shape: Shape, p: Point): boolean {
  // Elipse e o marca-texto (highlight) usam a mesma caixa delimitadora do
  // retângulo pro teste de clique (aproximação de cantos pra elipse —
  // suficiente pra selecionar, sem repetir a matemática de "ponto dentro
  // da elipse" só pra isso).
  if (shape.type === 'rect' || shape.type === 'blur' || shape.type === 'ellipse' || shape.type === 'highlight') {
    return p.x >= shape.x && p.x <= shape.x + shape.w && p.y >= shape.y && p.y <= shape.y + shape.h;
  }
  if (shape.type === 'arrow') {
    return distanceToSegment(p, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }) <= 8;
  }
  if (shape.type === 'marker') {
    return Math.hypot(p.x - shape.x, p.y - shape.y) <= MARKER_RADIUS;
  }
  // Texto: não tem medida real sem um canvas à mão — aproxima pela quantidade
  // de caracteres, escalado pelo tamanho da fonte (calibrado em cima de 14px).
  const textScale = shape.fontSize / 14;
  const w = shape.text.length * 8 * textScale + 4;
  return p.x >= shape.x && p.x <= shape.x + w && p.y >= shape.y && p.y <= shape.y + 20 * textScale;
}

/** De onde o borrão lê os pixels de verdade: a "foto" inteira (snapshot), o
 *  deslocamento da seleção dentro dela e a escala px-CSS → px do canvas. */
interface BlurSource {
  canvas: HTMLCanvasElement;
  originX: number;
  originY: number;
  scale: number;
}

function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, scaleX: number, scaleY: number, blurSource?: BlurSource) {
  if (shape.type === 'blur' && shape.solid) {
    // Arredonda pra fora: borda em px quebrado sairia semitransparente.
    const x = Math.floor(shape.x * scaleX), y = Math.floor(shape.y * scaleY);
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, y, Math.ceil((shape.x + shape.w) * scaleX) - x, Math.ceil((shape.y + shape.h) * scaleY) - y);
    return;
  }
  if (shape.type === 'blur') {
    // Sem a "foto" de origem (não deveria acontecer — só os dois lugares que
    // chamam drawShapes sempre a fornecem) não tem o que pixelizar.
    if (!blurSource) return;
    const destX = shape.x * scaleX, destY = shape.y * scaleY;
    const destW = Math.max(1, shape.w * scaleX), destH = Math.max(1, shape.h * scaleY);
    const srcX = (blurSource.originX + shape.x) * blurSource.scale;
    const srcY = (blurSource.originY + shape.y) * blurSource.scale;
    const srcW = shape.w * blurSource.scale, srcH = shape.h * blurSource.scale;
    if (srcW <= 0 || srcH <= 0) return;
    // Reduz a região pra um canvas minúsculo (mistura os pixels) e desenha
    // de volta ampliado sem suavizar — isso é o "quadriculado" do pixelizado.
    const tiny = document.createElement('canvas');
    tiny.width = Math.max(1, Math.round(destW / (BLUR_BLOCK * scaleX)));
    tiny.height = Math.max(1, Math.round(destH / (BLUR_BLOCK * scaleY)));
    const tctx = tiny.getContext('2d');
    if (!tctx) return;
    tctx.drawImage(blurSource.canvas, srcX, srcY, srcW, srcH, 0, 0, tiny.width, tiny.height);
    const smoothingBefore = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tiny, 0, 0, tiny.width, tiny.height, destX, destY, destW, destH);
    ctx.imageSmoothingEnabled = smoothingBefore;
    return;
  }

  const scale = (scaleX + scaleY) / 2;
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shape.type === 'rect') {
    ctx.lineWidth = Math.max(1, shape.strokeWidth * scale);
    ctx.strokeRect(shape.x * scaleX, shape.y * scaleY, shape.w * scaleX, shape.h * scaleY);
  } else if (shape.type === 'ellipse') {
    ctx.lineWidth = Math.max(1, shape.strokeWidth * scale);
    const cx = (shape.x + shape.w / 2) * scaleX, cy = (shape.y + shape.h / 2) * scaleY;
    const rx = Math.max(0, (shape.w / 2) * scaleX), ry = Math.max(0, (shape.h / 2) * scaleY);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shape.type === 'highlight') {
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = HIGHLIGHT_ALPHA;
    ctx.fillRect(shape.x * scaleX, shape.y * scaleY, shape.w * scaleX, shape.h * scaleY);
    ctx.globalAlpha = prevAlpha;
  } else if (shape.type === 'marker') {
    const cx = shape.x * scaleX, cy = shape.y * scaleY;
    const r = MARKER_RADIUS * scale;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = markerTextColor(shape.color);
    ctx.font = `700 ${Math.round(r * 1.1)}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
    const prevAlign = ctx.textAlign, prevBaseline = ctx.textBaseline;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(shape.n), cx, cy + r * 0.05);
    ctx.textAlign = prevAlign;
    ctx.textBaseline = prevBaseline;
  } else if (shape.type === 'arrow') {
    ctx.lineWidth = Math.max(1, shape.strokeWidth * scale);
    const x1 = shape.x1 * scaleX, y1 = shape.y1 * scaleY, x2 = shape.x2 * scaleX, y2 = shape.y2 * scaleY;
    // Farpa cresce com a espessura (não só +6 fixo), senão uma linha grossa
    // acaba espetando por fora de uma ponta pequena demais pra ela.
    const headSize = Math.max(10, shape.strokeWidth * 4) * scale;
    const [p1, p2] = arrowHeadPoints(x1, y1, x2, y2, headSize);
    // A haste para antes da ponta (na base da farpa), senão ela "atravessa"
    // o triângulo quando a linha é grossa.
    const backX = (p1.x + p2.x) / 2, backY = (p1.y + p2.y) / 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(backX, backY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.font = `600 ${shape.fontSize * scale}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(shape.text, shape.x * scaleX, shape.y * scaleY);
  }
}

export function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[], scaleX = 1, scaleY = 1, blurSource?: BlurSource) {
  shapes.forEach((s, i) => {
    drawShape(ctx, s, scaleX, scaleY, blurSource);
    // O borrão lê a foto original: por cima de uma tarja, traria de volta
    // (quadriculado) o que ela esconde. Repõe as tarjas anteriores.
    if (s.type === 'blur' && !s.solid) {
      shapes.slice(0, i).forEach(t => { if (t.type === 'blur' && t.solid) drawShape(ctx, t, scaleX, scaleY); });
    }
  });
}

function toPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob falhou'))), 'image/png')
  );
}

/** Quando a área de seleção se move/redimensiona pelo canto de cima ou da
 *  esquerda, a origem local muda — desloca as formas pra ficarem coladas no
 *  mesmo lugar da "foto", não no mesmo lugar da janela de seleção. */
function shiftShape(s: Shape, dx: number, dy: number): Shape {
  if (s.type === 'rect' || s.type === 'blur' || s.type === 'ellipse' || s.type === 'highlight') return { ...s, x: s.x + dx, y: s.y + dy };
  if (s.type === 'arrow') return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
  return { ...s, x: s.x + dx, y: s.y + dy }; // text, marker
}

export interface ScreenshotScrimProps {
  onClose: () => void;
  /** Manda o erro pro log da Activity também — se até copiar a MENSAGEM de
   *  erro como texto estiver falhando, a tela que já sabemos funcionar (e
   *  tem seu próprio "copiar tudo") é mais confiável que tentar de novo aqui. */
  onError?: (message: string) => void;
}

export function ScreenshotScrim({ onClose, onError }: ScreenshotScrimProps) {
  // onClose/onError vêm do AppLayout como closures novas a cada render dele
  // (mesmo motivo documentado em ScreenRecorder.tsx) — se o efeito de
  // captura de tela logo abaixo dependesse delas direto, qualquer re-render
  // do AppLayout enquanto o print está aberto (há vários, de outras partes
  // do app) refazia a "foto" da tela e trocava o fundo por baixo do usuário
  // no meio da edição.
  const onCloseRef = useRef(onClose);
  const onErrorRef = useRef(onError);
  onCloseRef.current = onClose;
  onErrorRef.current = onError;

  const [snapshot, setSnapshot] = useState<HTMLCanvasElement | null>(null);
  // Viewport NO MOMENTO da foto: se a janela for redimensionada depois (ainda
  // selecionando ou editando), window.innerWidth/innerHeight ao vivo não bate
  // mais com a escala do canvas já capturado — o recorte sai deslocado.
  const captureViewportRef = useRef({ width: window.innerWidth, height: window.innerHeight });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  // Fase 1 (selecting): arrastar escolhe a área. Fase 2 (editing): área fixa,
  // dá pra desenhar em cima antes de copiar.
  const [cancelCombo, setCancelCombo] = useState(DEFAULT_SCRIM_SHORTCUTS.cancel);
  useEffect(() => { void loadScrimShortcuts().then(s => setCancelCombo(s.cancel)); }, []);

  const [phase, setPhase] = useState<'selecting' | 'editing'>('selecting');
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const rect = useMemo(() => (start && current ? normalizeRect(start, current) : null), [start, current]);
  // Só pra mostrar "420×180" enquanto uma alça da SELEÇÃO (não de uma forma)
  // está sendo arrastada — ver rectHandleDown.
  const [resizingSelection, setResizingSelection] = useState(false);

  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [strokeWidth, setStrokeWidth] = useState(STROKE_WIDTHS[0]);
  const [fontSize, setFontSize] = useState(DEFAULT_FONT_SIZE);
  const [shapes, setShapes] = useState<Shape[]>([]);
  // Ref sempre atualizada (fora de efeito, igual onCloseRef) — o efeito de
  // mousemove/mouseup abaixo só recria quando `rect` muda, então ler `shapes`
  // direto nele pegaria uma versão velha.
  const shapesRef = useRef<Shape[]>(shapes);
  shapesRef.current = shapes;
  const [draft, setDraft] = useState<Shape | null>(null);
  const [textInput, setTextInput] = useState<Point | null>(null);
  const annotStartRef = useRef<Point | null>(null);
  const annotCanvasRef = useRef<HTMLCanvasElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const textCancelledRef = useRef(false);

  // ── Desfazer (Ctrl+Z) ──────────────────────────────────────────────────
  // Pilha de snapshots de `shapes` ANTES de cada mudança (criar, apagar,
  // mover, redimensionar, mudar cor/espessura/fonte). `historyLength` é só
  // pra desenhar o botão desabilitado quando não há o que desfazer — a pilha
  // em si fica numa ref (não precisa re-renderizar a cada push).
  const historyRef = useRef<Shape[][]>([]);
  const [historyLength, setHistoryLength] = useState(0);
  const pushHistory = useCallback((before: Shape[]) => {
    historyRef.current.push(before);
    if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift();
    setHistoryLength(historyRef.current.length);
  }, []);
  const undo = useCallback(() => {
    const prev = historyRef.current.pop();
    if (prev === undefined) return;
    setHistoryLength(historyRef.current.length);
    setShapes(prev);
    setSelected(null);
    setExtraSelected(new Set());
  }, []);
  // Snapshot de `shapes` batido no início de um arraste (mover/redimensionar
  // forma) — só vira um passo do histórico se o arraste de fato mudou algo
  // (clicar sem mover não deveria gastar um Ctrl+Z).
  const dragStartShapesRef = useRef<Shape[] | null>(null);

  // O campo de texto nasce no mousedown do próprio clique que o cria — se o
  // focus vem de autoFocus (síncrono, no commit), o mouseup/click nativo
  // desse MESMO clique ainda em andamento pode devolver o foco pra trás
  // (ou tirar dele), e o campo nunca chega a aparecer de fato. Adiar o
  // focus pro próximo tick deixa esse clique terminar primeiro.
  useEffect(() => {
    if (!textInput) return;
    // Reseta aqui também (não só em commitText): se o onBlur não disparar por
    // algum motivo depois de um Esc anterior (o input já tinha perdido o foco
    // antes, por exemplo), o ref ficava "true" pra sempre e descartava o
    // PRÓXIMO texto digitado, de verdade, sem ninguém ter cancelado nada.
    textCancelledRef.current = false;
    const id = setTimeout(() => textInputRef.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [textInput]);

  // Edição de forma já colocada: selecionar (clicar com a ferramenta
  // "select"), depois arrastar o corpo pra mover ou uma alça pra redimensionar.
  const [selected, setSelected] = useState<number | null>(null);
  // Shift+clique soma formas a uma seleção múltipla, só pra mudar cor/
  // espessura/tamanho de fonte ou apagar várias de uma vez — mover/
  // redimensionar continua sendo só a `selected` (a última clicada sem Shift).
  const [extraSelected, setExtraSelected] = useState<Set<number>>(new Set());
  const dragRef = useRef<DragState | null>(null);

  // Redimensionar/mover a própria área de seleção (o retângulo do print),
  // não uma forma — arrastando uma de suas alças (ver rectHandleDown).
  const rectDragRef = useRef<{ anchor: Point; oldRect: Rect } | null>(null);

  // A barra de ferramentas reflete a cor/espessura da forma selecionada, não
  // só o valor "pro próximo desenho" — assim os botões acendem certo.
  useEffect(() => {
    if (selected === null) return;
    const s = shapes[selected];
    if (!s || s.type === 'blur') return; // borrão não tem cor/espessura/fonte
    setColor(s.color);
    if (s.type === 'text') setFontSize(s.fontSize);
    else if (s.type !== 'marker' && s.type !== 'highlight') setStrokeWidth(s.strokeWidth); // sem espessura
  }, [selected, shapes]);

  const rootRef = useRef<HTMLDivElement>(null);
  // A "foto" entra na tela como o próprio canvas, no tamanho em que foi tirada:
  // virar PNG (toDataURL) a cada render travava o arraste.
  const snapshotHostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (snapshot) snapshotHostRef.current?.replaceChildren(snapshot);
  }, [snapshot]);

  // Captura assim que monta — ignora a própria raiz (data-screenshot-scrim),
  // senão a tela escura/instruções/barra de ferramentas apareceriam na
  // "foto" por baixo delas.
  useEffect(() => {
    let cancelled = false;
    captureViewportRef.current = { width: window.innerWidth, height: window.innerHeight };
    html2canvas(document.body, {
      backgroundColor: null,
      ignoreElements: el => el === rootRef.current,
      // position: sticky (cabeçalho de grupo do Runner, da árvore, etc.)
      // sai transparente no html2canvas — ele não recalcula a posição
      // "grudada" no clone que tira a foto. Vira position: static só nesse
      // clone (a tela de verdade não é tocada), do jeito que ficaria
      // naquele instante do scroll.
      onclone: clonedDoc => {
        clonedDoc.querySelectorAll<HTMLElement>('*').forEach(el => {
          if (getComputedStyle(el).position === 'sticky') el.style.position = 'static';
        });
      },
    })
      .then(canvas => {
        if (!cancelled) setSnapshot(canvas);
      })
      .catch(e => {
        if (cancelled) return;
        const message = e?.message ?? String(e);
        console.error('Print scrim: falha ao capturar a tela', e);
        setError(`Não deu pra tirar a foto da tela: ${message}`);
        try { onErrorRef.current?.(`Falha ao capturar a tela: ${message}`); } catch { /* nada a fazer */ }
      });
    return () => { cancelled = true; };
  }, []);

  // De onde o borrão lê os pixels de verdade — ver BlurSource. `undefined`
  // antes da foto estar pronta (a prévia simplesmente não desenha o borrão
  // até lá; drawShape já trata isso).
  const blurSource = useMemo<BlurSource | undefined>(() => snapshot && rect
    ? { canvas: snapshot, originX: rect.x, originY: rect.y, scale: snapshot.width / captureViewportRef.current.width }
    : undefined, [snapshot, rect]);

  // Redesenha a prévia (formas prontas + a que está sendo arrastada agora)
  // toda vez que alguma delas muda.
  useEffect(() => {
    if (phase !== 'editing' || !rect) return;
    const canvas = annotCanvasRef.current;
    if (!canvas) return;
    // Mesma escala da imagem final: em tela HiDPI a prévia saía borrada.
    const scale = blurSource?.scale || 1;
    canvas.width = Math.round(rect.w * scale);
    canvas.height = Math.round(rect.h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawShapes(ctx, draft ? [...shapes, draft] : shapes, scale, scale, blurSource);
  }, [phase, rect, shapes, draft, blurSource]);

  // Mover/redimensionar uma forma selecionada — em nível de window, não só
  // dentro da área da seleção, porque arrastar uma alça pode levar o mouse
  // pra fora dela.
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const rd = rectDragRef.current;
      if (rd) {
        const mouse = clampPoint({ x: e.clientX, y: e.clientY }, window.innerWidth, window.innerHeight);
        const newRect = normalizeRect(rd.anchor, mouse);
        // Sem isso dava pra arrastar uma alça até colapsar a seleção (w ou h
        // perto de 0) — as alças continuam ali, minúsculas e quase
        // impossíveis de pegar de novo, e copiar/salvar vira um recorte
        // inútil. Mesmo limiar da criação da seleção (handleMouseUp).
        if (newRect.w < MIN_SHAPE_SIZE || newRect.h < MIN_SHAPE_SIZE) return;
        const dx = newRect.x - rd.oldRect.x, dy = newRect.y - rd.oldRect.y;
        setStart(rd.anchor);
        setCurrent(mouse);
        if (dx !== 0 || dy !== 0) {
          setShapes(prev => prev.map(s => shiftShape(s, -dx, -dy)));
          // O histórico também: senão o Ctrl+Z devolvia as formas no lugar errado.
          historyRef.current = historyRef.current.map(step => step.map(s => shiftShape(s, -dx, -dy)));
        }
        rectDragRef.current = { ...rd, oldRect: newRect };
        return;
      }
      const drag = dragRef.current;
      if (!drag || !rect) return;
      const p = { x: e.clientX - rect.x, y: e.clientY - rect.y };
      setShapes(prev =>
        prev.map((s, i) => {
          if (i !== drag.index) return s;
          if (drag.mode === 'move') {
            const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
            const orig = drag.orig;
            if (orig.type === 'rect' || orig.type === 'ellipse' || orig.type === 'highlight') return { ...orig, x: orig.x + dx, y: orig.y + dy };
            if (orig.type === 'arrow') return { ...orig, x1: orig.x1 + dx, y1: orig.y1 + dy, x2: orig.x2 + dx, y2: orig.y2 + dy };
            return { ...orig, x: orig.x + dx, y: orig.y + dy }; // text, marker, blur
          }
          if (drag.mode === 'resize-rect' && (s.type === 'rect' || s.type === 'blur' || s.type === 'ellipse' || s.type === 'highlight')) {
            const next = normalizeRect(drag.anchor, p);
            // Ignora o update (mantém o tamanho anterior) em vez de deixar
            // colapsar: ver MIN_SHAPE_SIZE.
            if (next.w < MIN_SHAPE_SIZE || next.h < MIN_SHAPE_SIZE) return s;
            return { ...s, ...next };
          }
          if (drag.mode === 'resize-arrow' && s.type === 'arrow') {
            const fixed = drag.which === 1 ? { x: s.x2, y: s.y2 } : { x: s.x1, y: s.y1 };
            if (Math.hypot(p.x - fixed.x, p.y - fixed.y) < MIN_SHAPE_SIZE) return s;
            return drag.which === 1 ? { ...s, x1: p.x, y1: p.y } : { ...s, x2: p.x, y2: p.y };
          }
          return s;
        })
      );
    };
    const onUp = () => {
      // Só empilha um passo de desfazer se o arraste de fato mudou alguma
      // forma — clicar numa forma pra selecionar (sem arrastar) não deveria
      // custar um Ctrl+Z depois.
      if (dragRef.current && dragStartShapesRef.current) {
        const before = dragStartShapesRef.current;
        if (JSON.stringify(before) !== JSON.stringify(shapesRef.current)) pushHistory(before);
      }
      dragStartShapesRef.current = null;
      dragRef.current = null;
      if (rectDragRef.current) setResizingSelection(false);
      rectDragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [rect, pushHistory]);

  // Recorte final (área escolhida + formas desenhadas em cima), compartilhado
  // entre copiar (clipboard) e salvar (arquivo).
  const buildCroppedCanvas = useCallback((): HTMLCanvasElement | null => {
    if (!snapshot || !rect) return null;
    // O canvas do html2canvas pode ter escala diferente da viewport (telas
    // HiDPI) — converte o retângulo (em px de CSS) pra px do canvas, usando o
    // tamanho da viewport DE QUANDO A FOTO FOI TIRADA (não o atual: a janela
    // pode ter sido redimensionada enquanto a pessoa ainda estava selecionando
    // ou editando).
    const { x: sx, y: sy, w: sw, h: sh } = scaleRect(
      rect,
      snapshot.width / captureViewportRef.current.width,
      snapshot.height / captureViewportRef.current.height
    );

    const crop = document.createElement('canvas');
    crop.width = sw;
    crop.height = sh;
    const ctx = crop.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(snapshot, sx, sy, sw, sh, 0, 0, sw, sh);
    // Formas foram desenhadas em px locais da seleção (0,0 = canto dela) —
    // mesma escala aplicada ao recorte, pra baterem com o que foi visto.
    drawShapes(ctx, shapes, sw / rect.w, sh / rect.h, blurSource);
    return crop;
  }, [snapshot, rect, shapes, blurSource]);

  const handleFinalize = useCallback(async () => {
    setError(null);
    const crop = buildCroppedCanvas();
    if (!crop) { onCloseRef.current(); return; }

    // Clipboard do navegador primeiro: vai como PNG, direto. O plugin do Tauri
    // recebe cada byte RGBA como um número em JSON (dezenas de MB numa tela
    // cheia), então fica só de reserva.
    let lastError: unknown = null;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPngBlob(crop) })]);
      setCopied(true);
      setTimeout(() => onCloseRef.current(), 500);
      return;
    } catch (e) {
      lastError = e;
    }

    try {
      const ctx = crop.getContext('2d');
      if (!ctx) throw new Error('canvas sem contexto 2d');
      const rgba = ctx.getImageData(0, 0, crop.width, crop.height).data;
      const image = await TauriImage.new(new Uint8Array(rgba), crop.width, crop.height);
      try { await writeImage(image); } finally { void image.close().catch(() => {}); }
      setCopied(true);
      setTimeout(() => onCloseRef.current(), 500);
    } catch (e) {
      // Fica visível (a barra de ferramentas continua ali: dá pra clicar em
      // "Copiar"/"Salvar" de novo sem reabrir a ferramenta inteira) — Esc
      // também fecha, se o usuário preferir desistir.
      const first = lastError instanceof Error ? lastError.message : String(lastError);
      const second = e instanceof Error ? e.message : String(e);
      console.error('Print scrim: falha ao copiar', lastError, e);
      const message = `Não deu pra copiar (tentei copiar esta mensagem como texto, e ela também foi pro Console do app): ${first} / ${second}`;
      setError(message);
      // onError primeiro e isolado: é o caminho mais confiável (Console já
      // funciona) — um erro síncrono no writeText (plugin indisponível, por
      // exemplo) não pode impedir ele de rodar.
      try { onErrorRef.current?.(message); } catch { /* nada a fazer */ }
      try { writeText(message).catch(() => {}); } catch { /* nada a fazer */ }
    }
  }, [buildCroppedCanvas]);

  const handleSave = useCallback(async () => {
    setError(null);
    const crop = buildCroppedCanvas();
    if (!crop) return;
    const fileName = `devflow-print-${timestampForFileName()}.png`;
    try {
      const destPath = await save({ defaultPath: fileName, filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (!destPath) return; // cancelou o diálogo
      const blob = await toPngBlob(crop);
      await writeFile(destPath, new Uint8Array(await blob.arrayBuffer()));
      setSaved(true);
      setTimeout(() => onCloseRef.current(), 800);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error('Print scrim: falha ao salvar', e);
      setError(`Não deu pra salvar o arquivo: ${message}`);
      try { onErrorRef.current?.(`Falha ao salvar o print: ${message}`); } catch { /* nada a fazer */ }
    }
  }, [buildCroppedCanvas]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enquanto o campo de texto da anotação está aberto, essas teclas são
      // conteúdo digitado, não atalho — sem o "e textInput", a primeira letra
      // digitada que batesse com o atalho de cancelar (configurável; Escape
      // nunca aparece num texto normal, mas outra tecla remapeada pode)
      // fechava a ferramenta inteira no meio da digitação, perdendo tudo.
      // Escape aqui só descarta o texto (volta pra "Selecionar"), não fecha.
      if (textInput && e.key === 'Escape') { e.preventDefault(); textCancelledRef.current = true; setTextInput(null); setTool('select'); return; }
      if (!textInput && (e.key === 'Escape' || matchesCombo(e, cancelCombo))) { onCloseRef.current(); return; }
      if (e.key === 'Enter' && phase === 'editing' && !textInput) {
        e.preventDefault();
        void handleFinalize();
        return;
      }
      if (!textInput && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (selected !== null || extraSelected.size > 0) && !textInput) {
        e.preventDefault();
        const toDelete = new Set(selected !== null ? [selected, ...extraSelected] : Array.from(extraSelected));
        pushHistory(shapes);
        setShapes(prev => prev.filter((_, i) => !toDelete.has(i)));
        setSelected(null);
        setExtraSelected(new Set());
        return;
      }
      // Setas movem a forma selecionada 1px (10px com Shift) — não entra no
      // histórico de desfazer: cada toque é um passo mínimo, e empilhar um
      // Ctrl+Z por tecla deixaria o desfazer inútil pra ajuste fino.
      if (
        !textInput && phase === 'editing' && selected !== null &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        setShapes(prev => prev.map((s, i) => (i === selected ? shiftShape(s, dx, dy) : s)));
        return;
      }
      // V/R/A/T/B trocam de ferramenta sem precisar ir até a barra — mesmas
      // letras que Greenshot/Shottr usam pra selecionar/retângulo/seta/texto.
      // E (elipse) e N (marcador numerado) seguem o mesmo esquema.
      if (!textInput && phase === 'editing' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const toolForKey: Record<string, Tool> = {
          v: 'select', r: 'rect', e: 'ellipse', a: 'arrow', t: 'text', h: 'highlight', n: 'marker', b: 'blur', x: 'redact',
        };
        const next = toolForKey[e.key.toLowerCase()];
        if (next) {
          e.preventDefault();
          if (next !== 'select') { setSelected(null); setExtraSelected(new Set()); }
          setTool(next);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, textInput, handleFinalize, selected, extraSelected, cancelCombo, shapes, pushHistory, undo]);

  // ── Fase 1: escolher a área ────────────────────────────────────────────
  const handleMouseDown = (e: ReactMouseEvent) => {
    if (!snapshot || phase !== 'selecting') return;
    setStart({ x: e.clientX, y: e.clientY });
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    if (!start || phase !== 'selecting') return;
    setCurrent(clampPoint({ x: e.clientX, y: e.clientY }, window.innerWidth, window.innerHeight));
  };

  const handleMouseUp = () => {
    if (phase !== 'selecting') return;
    if (!rect || rect.w < 4 || rect.h < 4) {
      setStart(null);
      setCurrent(null);
      return;
    }
    setPhase('editing');
  };

  // ── Fase 2: desenhar em cima da área escolhida ─────────────────────────
  const handleAnnotMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const p = { x: e.clientX - bounds.left, y: e.clientY - bounds.top };

    // Só com "Selecionar" (pra onde a ferramenta volta sozinha depois de cada
    // forma) ou Shift: com uma ferramenta de desenho escolhida, o clique
    // desenha — senão não dava pra pôr texto ou seta dentro de um retângulo.
    for (let i = shapes.length - 1; (tool === 'select' || e.shiftKey) && i >= 0; i--) {
      if (hitTestShape(shapes[i], p)) {
        if (e.shiftKey) {
          // Shift+clique só soma/tira da seleção múltipla (cor/espessura/
          // fonte/apagar em lote) — não inicia arraste, pra não mover a
          // forma sem querer enquanto se está só juntando mais uma.
          setTool('select');
          setExtraSelected(prev => {
            if (i === selected) return prev; // já é a seleção principal
            const next = new Set(prev);
            if (next.has(i)) next.delete(i); else next.add(i);
            return next;
          });
          return;
        }
        setTool('select');
        setSelected(i);
        setExtraSelected(new Set());
        dragStartShapesRef.current = shapes;
        dragRef.current = { mode: 'move', index: i, start: p, orig: shapes[i] };
        return;
      }
    }

    if (tool === 'select') {
      setSelected(null);
      setExtraSelected(new Set());
      return;
    }
    setSelected(null);
    setExtraSelected(new Set());
    if (tool === 'text') {
      setTextInput(p);
      return;
    }
    if (tool === 'marker') {
      // Marcador é de clique único (sem arrastar) — tamanho fixo, número
      // atribuído na hora a partir do maior já usado (não um contador à
      // parte, pra desfazer/apagar um marcador liberar o número de volta).
      const n = Math.max(0, ...shapes.filter(s => s.type === 'marker').map(s => s.n)) + 1;
      pushHistory(shapes);
      setShapes(prev => [...prev, { type: 'marker', x: p.x, y: p.y, n, color }]);
      setSelected(shapes.length);
      setTool('select');
      return;
    }
    annotStartRef.current = p;
    setDraft(
      tool === 'rect'
        ? { type: 'rect', x: p.x, y: p.y, w: 0, h: 0, color, strokeWidth }
        : tool === 'ellipse'
        ? { type: 'ellipse', x: p.x, y: p.y, w: 0, h: 0, color, strokeWidth }
        : tool === 'arrow'
        ? { type: 'arrow', x1: p.x, y1: p.y, x2: p.x, y2: p.y, color, strokeWidth }
        : tool === 'highlight'
        ? { type: 'highlight', x: p.x, y: p.y, w: 0, h: 0, color }
        : { type: 'blur', x: p.x, y: p.y, w: 0, h: 0, solid: tool === 'redact' }
    );
  };

  const handleAnnotMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const origin = annotStartRef.current;
    if (!origin || !draft || !rect) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    const p = clampPoint({ x: e.clientX - bounds.left, y: e.clientY - bounds.top }, rect.w, rect.h);
    setDraft(
      draft.type === 'rect' || draft.type === 'blur' || draft.type === 'ellipse' || draft.type === 'highlight'
        ? { ...draft, ...normalizeRect(origin, p) }
        : draft.type === 'arrow'
        ? { ...draft, x1: origin.x, y1: origin.y, x2: p.x, y2: p.y }
        : draft
    );
  };

  const handleAnnotMouseUp = () => {
    // Clicar sem arrastar deixava um retângulo 0x0 ou uma seta de
    // comprimento zero na imagem final — invisível a olho nu no retângulo,
    // mas a farpa da seta ainda desenhava uma marquinha no ponto clicado.
    // Mesmo limiar da seleção da área (normalizeRect/handleMouseUp).
    const tooSmall =
      draft?.type === 'rect' || draft?.type === 'blur' || draft?.type === 'ellipse' || draft?.type === 'highlight'
        ? draft.w < 4 || draft.h < 4
        : draft?.type === 'arrow'
        ? Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 4
        : false;
    if (draft && !tooSmall) {
      pushHistory(shapes);
      setShapes(prev => [...prev, draft]);
      // Já seleciona a forma recém-desenhada — dá pra trocar cor/espessura
      // na hora, sem precisar clicar em "Selecionar" e nela de novo.
      setSelected(shapes.length);
      setExtraSelected(new Set());
      setTool('select');
    }
    setDraft(null);
    annotStartRef.current = null;
  };

  const commitText = (value: string) => {
    // Esc cancelou: o onBlur do input (disparado pela remoção dele do DOM,
    // antes do re-render terminar) não pode gravar o texto mesmo assim.
    if (textCancelledRef.current) { textCancelledRef.current = false; return; }
    if (textInput && value.trim()) {
      pushHistory(shapes);
      setShapes(prev => [...prev, { type: 'text', x: textInput.x, y: textInput.y, text: value.trim(), color, fontSize }]);
      setSelected(shapes.length);
      setExtraSelected(new Set());
      setTool('select');
    }
    setTextInput(null);
  };

  const rectHandleDown = (anchor: Point) => {
    if (!rect) return;
    rectDragRef.current = { anchor, oldRect: rect };
    setResizingSelection(true);
  };

  const showToolbar = phase === 'editing' && !copied && !saved;
  // Espessura de linha e cor não existem pro borrão; fonte só existe pro
  // texto — some da barra conforme a ferramenta ativa, ou a forma
  // selecionada, for de um tipo ou outro.
  const selectedShapeKind = selected !== null ? shapes[selected]?.type : tool === 'redact' ? 'blur' : tool;
  // Índices que recebem mudança de cor/espessura/fonte e Delete em lote: a
  // seleção principal (que também move/redimensiona) + o que foi somado via
  // Shift+clique.
  const bulkTargets = new Set(selected !== null ? [selected, ...extraSelected] : Array.from(extraSelected));

  // data-blocking-overlay: sem isto, Ctrl+Enter aqui também disparava o
  // "Enviar request" da aba por trás — isRequestShortcut (requestShortcuts.ts)
  // já suprime esse atalho pra outras telas que cobrem o app (Settings,
  // ModalCard) via esse mesmo atributo, só faltava aqui.
  return (
    <div
      ref={rootRef}
      data-screenshot-scrim
      data-blocking-overlay
      className="fixed inset-0 select-none"
      style={{ zIndex: 20000, cursor: !snapshot ? 'wait' : phase === 'selecting' ? 'crosshair' : 'default' }}
      // Captura o ponteiro: soltar o botão fora da janela também termina a seleção.
      onPointerDown={e => { if (phase === 'selecting') e.currentTarget.setPointerCapture(e.pointerId); }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
    >
      <div ref={snapshotHostRef} className="absolute inset-0 overflow-hidden" />

      {/* Área fora da seleção escurecida; dentro dela, a "foto" aparece normal
          (o box-shadow gigante faz as vezes de um recorte sem clip-path). */}
      <div
        className="absolute border border-pm-accent"
        style={
          rect
            ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)' }
            : { inset: 0, boxShadow: 'none', background: 'rgba(0,0,0,0.35)' }
        }
      />

      {/* Dimensão da seleção, só enquanto ela está mudando (arrastando pra
          escolher, ou redimensionando uma alça já em "editing") — depois de
          pronta, atrapalharia mais do que ajudaria. */}
      {rect && (phase === 'selecting' || resizingSelection) && (
        <span
          className="absolute whitespace-nowrap rounded bg-pm-surface px-1.5 py-0.5 text-[11px] font-medium text-pm-text-secondary shadow-lg"
          style={{ left: rect.x + rect.w / 2, top: rect.y + rect.h + 6, transform: 'translateX(-50%)' }}
        >
          {Math.round(rect.w)}×{Math.round(rect.h)}
        </span>
      )}

      {phase === 'editing' && rect && (
        <>
          <div
            onMouseDown={e => { e.stopPropagation(); rectHandleDown({ x: rect.x + rect.w, y: rect.y + rect.h }); }}
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-pm-accent bg-pm-surface"
            style={{ left: rect.x, top: rect.y, cursor: 'nwse-resize', zIndex: 20010 }}
          />
          <div
            onMouseDown={e => { e.stopPropagation(); rectHandleDown({ x: rect.x, y: rect.y + rect.h }); }}
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-pm-accent bg-pm-surface"
            style={{ left: rect.x + rect.w, top: rect.y, cursor: 'nesw-resize', zIndex: 20010 }}
          />
          <div
            onMouseDown={e => { e.stopPropagation(); rectHandleDown({ x: rect.x + rect.w, y: rect.y }); }}
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-pm-accent bg-pm-surface"
            style={{ left: rect.x, top: rect.y + rect.h, cursor: 'nesw-resize', zIndex: 20010 }}
          />
          <div
            onMouseDown={e => { e.stopPropagation(); rectHandleDown({ x: rect.x, y: rect.y }); }}
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-pm-accent bg-pm-surface"
            style={{ left: rect.x + rect.w, top: rect.y + rect.h, cursor: 'nwse-resize', zIndex: 20010 }}
          />
        </>
      )}

      {phase === 'editing' && rect && (
        <div
          className="absolute"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair',
          }}
          // Mesma captura da seleção: sem ela, soltar fora da área deixava a
          // forma presa no cursor.
          onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
          onMouseDown={handleAnnotMouseDown}
          onMouseMove={handleAnnotMouseMove}
          onMouseUp={handleAnnotMouseUp}
        >
          <canvas ref={annotCanvasRef} className="absolute left-0 top-0" style={{ width: rect.w, height: rect.h }} />
          {tool === 'select' && selected !== null && shapes[selected] && (
            <>
              <SelectionOutline shape={shapes[selected]} />
              <ResizeHandles
                shape={shapes[selected]}
                onHandleDown={(mode, extra) => {
                  dragStartShapesRef.current = shapes;
                  if (mode === 'resize-rect') dragRef.current = { mode, index: selected, anchor: extra as Point };
                  else dragRef.current = { mode, index: selected, which: extra as 1 | 2 };
                }}
              />
            </>
          )}
          {/* Formas extras da seleção múltipla (Shift+clique): só o contorno,
              sem alças — mover/redimensionar continua sendo só a principal. */}
          {tool === 'select' &&
            Array.from(extraSelected)
              .filter(i => i !== selected && shapes[i])
              .map(i => <SelectionOutline key={`extra-${i}`} shape={shapes[i]} />)}
          {textInput && (
            <input
              ref={textInputRef}
              placeholder="Texto..."
              className="absolute min-w-[80px] rounded border border-pm-accent bg-pm-surface px-1 py-0.5 font-semibold text-pm-text outline-none"
              style={{ left: textInput.x, top: textInput.y - 2, fontSize }}
              onBlur={e => commitText(e.currentTarget.value)}
              // Clicar no próprio campo é posicionar o cursor, não abrir outro texto ali.
              onPointerDown={e => e.stopPropagation()}
              onMouseDown={e => e.stopPropagation()}
              onKeyDown={e => {
                // stopPropagation: este Enter só confirma o texto; no listener da
                // janela ele também copiaria e fecharia o print.
                if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur(); }
              }}
            />
          )}
        </div>
      )}

      {showToolbar && (
        <div
          className="absolute left-1/2 top-4 flex w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-md border border-pm-border bg-pm-surface px-1.5 py-1 shadow-lg"
          onMouseDown={e => e.stopPropagation()}
        >
          <ToolButton active={false} disabled={historyLength === 0} onClick={undo} title="Desfazer (Ctrl+Z)">
            <Undo2 size={14} />
          </ToolButton>
          <div className="mx-1 h-4 w-px bg-pm-border" />
          <ToolButton active={tool === 'select'} onClick={() => setTool('select')} title="Selecionar (V)">
            <MousePointer2 size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'rect'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('rect'); }}
            title="Retângulo (R)"
          >
            <Square size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'ellipse'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('ellipse'); }}
            title="Elipse (E)"
          >
            <Circle size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'arrow'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('arrow'); }}
            title="Seta (A)"
          >
            <ArrowRight size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'text'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('text'); }}
            title="Texto (T)"
          >
            <Type size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'highlight'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('highlight'); }}
            title="Marcador (H) — destaca uma área, tipo marca-texto"
          >
            <Highlighter size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'marker'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('marker'); }}
            title="Marcador numerado (N) — passo 1, 2, 3... (útil pra tutoriais/bugs)"
          >
            <ListOrdered size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'blur'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('blur'); }}
            title="Borrar (B) — oculta token/senha visível no print"
          >
            <EyeOff size={14} />
          </ToolButton>
          <ToolButton
            active={tool === 'redact'}
            onClick={() => { setSelected(null); setExtraSelected(new Set()); setTool('redact'); }}
            title="Tarja sólida (X) — cobre de preto, sem como recuperar (melhor que borrar pra token/senha)"
          >
            <RectangleHorizontal size={14} fill="currentColor" />
          </ToolButton>
          {selectedShapeKind !== 'blur' && (
            <>
              <div className="mx-1 h-4 w-px bg-pm-border" />
              <div className="flex items-center gap-0.5">
                {COLORS.map(c => (
                  <button
                    key={c}
                    onClick={() => {
                      setColor(c);
                      if (bulkTargets.size > 0) {
                        pushHistory(shapes);
                        setShapes(prev => prev.map((s, i) => (bulkTargets.has(i) && s.type !== 'blur' ? { ...s, color: c } : s)));
                      }
                    }}
                    title={c}
                    className={`h-4 w-4 rounded-full border ${color === c ? 'ring-2 ring-pm-accent ring-offset-1 ring-offset-pm-surface' : 'border-pm-border'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </>
          )}
          {selectedShapeKind !== 'text' && selectedShapeKind !== 'blur' && selectedShapeKind !== 'marker' && selectedShapeKind !== 'highlight' && (
            <>
              <div className="mx-1 h-4 w-px bg-pm-border" />
              <div className="flex items-center gap-0.5">
                {STROKE_WIDTHS.map(w => (
                  <button
                    key={w}
                    onClick={() => {
                      setStrokeWidth(w);
                      if (bulkTargets.size > 0) {
                        pushHistory(shapes);
                        setShapes(prev =>
                          prev.map((s, i) =>
                            bulkTargets.has(i) && s.type !== 'text' && s.type !== 'blur' && s.type !== 'marker' && s.type !== 'highlight'
                              ? { ...s, strokeWidth: w }
                              : s
                          )
                        );
                      }
                    }}
                    title={`Espessura ${w}px`}
                    className={`flex h-6 w-6 items-center justify-center rounded ${strokeWidth === w ? 'bg-pm-row-active' : 'hover:bg-pm-hover'}`}
                  >
                    <span className="rounded-full bg-pm-text-secondary" style={{ width: w + 2, height: w + 2 }} />
                  </button>
                ))}
              </div>
            </>
          )}
          {selectedShapeKind === 'text' && (
            <>
              <div className="mx-1 h-4 w-px bg-pm-border" />
              <div className="flex items-center gap-0.5">
                {FONT_SIZES.map(size => (
                  <button
                    key={size}
                    onClick={() => {
                      setFontSize(size);
                      if (bulkTargets.size > 0) {
                        pushHistory(shapes);
                        setShapes(prev => prev.map((s, i) => (bulkTargets.has(i) && s.type === 'text' ? { ...s, fontSize: size } : s)));
                      }
                    }}
                    title={`Tamanho da fonte ${size}px`}
                    className={`flex h-6 w-6 items-center justify-center rounded text-pm-text-secondary ${fontSize === size ? 'bg-pm-row-active' : 'hover:bg-pm-hover'}`}
                    // Proporcional ao botão (24px), não capado: 18 e 24 não
                    // podiam ficar com a mesma prévia de 16.
                    style={{ fontSize: size * 0.75 }}
                  >
                    A
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="mx-1 h-4 w-px bg-pm-border" />
          <button
            onClick={() => void handleFinalize()}
            className="rounded px-2 py-1 text-[12px] font-semibold text-white bg-pm-accent hover:opacity-90"
          >
            Copiar
          </button>
          <button
            onClick={() => void handleSave()}
            className="rounded px-2 py-1 text-[12px] font-medium text-pm-text-secondary border border-pm-border hover:bg-pm-hover"
          >
            Salvar
          </button>
          <button onClick={onClose} className="rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover">
            Cancelar
          </button>
        </div>
      )}

      {phase === 'selecting' && !rect && (
        <p className="absolute left-1/2 top-6 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-1.5 text-[12px] text-pm-text-secondary shadow-lg">
          {snapshot ? 'Arraste para selecionar a área. Esc para cancelar.' : 'Capturando...'}
        </p>
      )}
      {copied && (
        <p className="absolute left-1/2 top-6 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-1.5 text-[12px] text-pm-text-secondary shadow-lg">
          Copiado para a área de transferência.
        </p>
      )}
      {saved && (
        <p className="absolute left-1/2 top-6 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-1.5 text-[12px] text-pm-text-secondary shadow-lg">
          Imagem salva.
        </p>
      )}
      {error && (
        // Durante a edição a barra continua visível (showToolbar não depende
        // mais de !error) — desce a mensagem pra não ficar em cima dela, e
        // "Copiar"/"Salvar" na barra já servem de "tentar de novo".
        <p
          className={`absolute left-1/2 max-w-[80vw] -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-1.5 text-[12px] text-red-400 shadow-lg break-words ${
            phase === 'editing' ? 'top-16' : 'top-6'
          }`}
        >
          {error}
        </p>
      )}
    </div>
  );
}

function ToolButton({
  active,
  onClick,
  title,
  children,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded p-1.5 disabled:cursor-not-allowed disabled:opacity-30 ${
        active ? 'bg-pm-row-active text-pm-text' : 'text-pm-text-muted hover:bg-pm-hover hover:text-pm-text-secondary'
      }`}
    >
      {children}
    </button>
  );
}

/** Contorno tracejado em volta da forma selecionada, pra ficar claro o que vai
 *  mover/mudar de cor. */
function SelectionOutline({ shape }: { shape: Shape }) {
  let box: Rect;
  if (shape.type === 'rect' || shape.type === 'blur' || shape.type === 'ellipse' || shape.type === 'highlight') {
    box = shape;
  } else if (shape.type === 'arrow') {
    box = normalizeRect({ x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 });
  } else if (shape.type === 'marker') {
    box = { x: shape.x - MARKER_RADIUS, y: shape.y - MARKER_RADIUS, w: MARKER_RADIUS * 2, h: MARKER_RADIUS * 2 };
  } else {
    const textScale = shape.fontSize / 14;
    box = { x: shape.x, y: shape.y, w: shape.text.length * 8 * textScale + 4, h: 20 * textScale };
  }
  const pad = 4;
  return (
    <div
      className="pointer-events-none absolute rounded-sm border border-dashed border-pm-accent"
      style={{ left: box.x - pad, top: box.y - pad, width: box.w + pad * 2, height: box.h + pad * 2 }}
    />
  );
}

/** Alças pra redimensionar a forma selecionada (retângulo/borrão: 4 cantos;
 *  seta: as duas pontas). Texto não redimensiona, só move (arrastando o corpo). */
function ResizeHandles({
  shape,
  onHandleDown,
}: {
  shape: Shape;
  onHandleDown: (mode: 'resize-rect' | 'resize-arrow', extra: Point | 1 | 2) => void;
}) {
  const handle = (x: number, y: number, cursor: string, onDown: () => void, key: string) => (
    <div
      key={key}
      onMouseDown={e => { e.stopPropagation(); onDown(); }}
      className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-pm-accent bg-pm-surface"
      style={{ left: x, top: y, cursor }}
    />
  );

  if (shape.type === 'rect' || shape.type === 'blur' || shape.type === 'ellipse' || shape.type === 'highlight') {
    const { x, y, w, h } = shape;
    return (
      <>
        {handle(x, y, 'nwse-resize', () => onHandleDown('resize-rect', { x: x + w, y: y + h }), 'nw')}
        {handle(x + w, y, 'nesw-resize', () => onHandleDown('resize-rect', { x, y: y + h }), 'ne')}
        {handle(x, y + h, 'nesw-resize', () => onHandleDown('resize-rect', { x: x + w, y }), 'sw')}
        {handle(x + w, y + h, 'nwse-resize', () => onHandleDown('resize-rect', { x, y }), 'se')}
      </>
    );
  }
  if (shape.type === 'arrow') {
    return (
      <>
        {handle(shape.x1, shape.y1, 'move', () => onHandleDown('resize-arrow', 1), 'p1')}
        {handle(shape.x2, shape.y2, 'move', () => onHandleDown('resize-arrow', 2), 'p2')}
      </>
    );
  }
  return null;
}
