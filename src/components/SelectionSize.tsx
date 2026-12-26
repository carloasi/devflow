// "1280×720" embaixo da área que está sendo escolhida pra gravar, em px do vídeo.
export function SelectionSize({ rect }: { rect: { x: number; y: number; w: number; h: number } }) {
  const scale = window.devicePixelRatio || 1;
  return (
    <span
      className="absolute -translate-x-1/2 whitespace-nowrap rounded bg-pm-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-pm-text-secondary shadow-lg"
      // Sem passar do pé da tela, onde não daria pra ler.
      style={{ left: rect.x + rect.w / 2, top: Math.min(rect.y + rect.h + 6, window.innerHeight - 26) }}
    >
      {Math.round(rect.w * scale)}×{Math.round(rect.h * scale)}
    </span>
  );
}
