/**
 * "2026-12-12-10-41-05", na hora LOCAL, pro nome de um arquivo exportado. Em
 * UTC (toISOString) o run das 10:41 virava "13-41", com 10:41 dentro do arquivo.
 */
export function fileStamp(iso?: string | null): string {
  const parsed = iso ? new Date(iso) : new Date();
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const two = (n: number) => String(n).padStart(2, '0');
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n, i) => (i === 0 ? String(n) : two(n)))
    .join('-');
}
