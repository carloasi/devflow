// ─────────────────────────────────────────────────────────────────────────
// Nome e tipo do arquivo ao salvar uma resposta em disco.
//
// Vale o nome que o servidor manda no Content-Disposition (filename* antes de
// filename, como no navegador); sem ele, o fim da URL e o tipo da resposta.
// ─────────────────────────────────────────────────────────────────────────

const TYPES: { match: string; ext: string; label: string }[] = [
  { match: 'application/json', ext: 'json', label: 'JSON' },
  { match: 'text/html', ext: 'html', label: 'HTML' },
  { match: 'text/xml', ext: 'xml', label: 'XML' },
  { match: 'application/xml', ext: 'xml', label: 'XML' },
  { match: 'text/csv', ext: 'csv', label: 'CSV' },
  { match: 'text/plain', ext: 'txt', label: 'Text' },
  { match: 'application/zip', ext: 'zip', label: 'ZIP' },
  { match: 'application/x-zip', ext: 'zip', label: 'ZIP' },
  { match: 'application/gzip', ext: 'gz', label: 'GZIP' },
  { match: 'application/x-gzip', ext: 'gz', label: 'GZIP' },
  { match: 'application/pdf', ext: 'pdf', label: 'PDF' },
  { match: 'application/msword', ext: 'doc', label: 'Word' },
  { match: 'application/vnd.ms-excel', ext: 'xls', label: 'Excel' },
  { match: 'officedocument.spreadsheetml', ext: 'xlsx', label: 'Excel' },
  { match: 'officedocument.wordprocessingml', ext: 'docx', label: 'Word' },
  { match: 'image/svg+xml', ext: 'svg', label: 'SVG' },
  { match: 'image/png', ext: 'png', label: 'PNG' },
  { match: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  { match: 'image/gif', ext: 'gif', label: 'GIF' },
  { match: 'image/webp', ext: 'webp', label: 'WebP' },
  { match: '+json', ext: 'json', label: 'JSON' },
  { match: '+xml', ext: 'xml', label: 'XML' },
];

function header(headers: Record<string, string>, name: string): string {
  const key = Object.keys(headers).find(k => k.toLowerCase() === name);
  return key ? String(headers[key]) : '';
}

/** filename*=UTF-8''nome%20codificado (RFC 5987). */
function extendedName(disposition: string): string | undefined {
  const found = disposition.match(/(?:^|;)\s*filename\*\s*=\s*"?([^';\s]*)'[^']*'([^;"]+)/i);
  if (!found) return undefined;
  const [, charset, text] = found;
  try {
    if (/^utf-?8$/i.test(charset)) return decodeURIComponent(text.trim());
    // Os outros charsets em uso (ISO-8859-1): um byte por letra.
    return text.trim().replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  } catch {
    return undefined;
  }
}

function plainName(disposition: string): string | undefined {
  const quoted = disposition.match(/(?:^|;)\s*filename\s*=\s*"((?:\\"|[^"])*)"/i);
  if (quoted) return quoted[1].replace(/\\"/g, '"');
  return disposition.match(/(?:^|;)\s*filename\s*=\s*([^;]+)/i)?.[1];
}

/** Só o nome: sem pasta (o servidor não escolhe onde grava) nem o que o Windows recusa. */
function safeName(name: string | undefined): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  return base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
}

function nameFromUrl(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
    return safeName(decodeURIComponent(last).replace(/\.[^.]+$/, '')) || 'response';
  } catch {
    return 'response';
  }
}

export function responseFile(
  headers: Record<string, string> | undefined,
  url: string,
  isBinary: boolean
): { name: string; ext: string; label: string } {
  const all = headers ?? {};
  const contentType = header(all, 'content-type').toLowerCase().split(';')[0].trim();
  const type = TYPES.find(t => t.match === contentType) ?? TYPES.find(t => contentType.includes(t.match));
  const fallback = type?.ext ?? (isBinary ? 'bin' : 'txt');
  const label = type?.label ?? 'File';

  const disposition = header(all, 'content-disposition');
  const given = safeName(extendedName(disposition)) || safeName(plainName(disposition));
  if (!given) return { name: `${nameFromUrl(url)}.${fallback}`, ext: fallback, label };

  // "report" não tem extensão: ganha a do tipo.
  const ext = given.match(/[^.]\.([a-z0-9]{1,10})$/i)?.[1].toLowerCase();
  return ext ? { name: given, ext, label } : { name: `${given}.${fallback}`, ext: fallback, label };
}
