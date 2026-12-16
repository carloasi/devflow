// lib/curlParser.ts

export interface ParsedHeader {
  key: string;
  value: string;
  enabled: boolean;
}

export interface ParsedQueryParam {
  key: string;
  value: string;
  enabled: boolean;
}

export interface ParsedCurlRequest {
  method: string;
  url: string;
  baseUrl: string;
  headers: ParsedHeader[];
  queryParams: ParsedQueryParam[];
  body: string | null;
  bodyType: "json" | "form-data" | "x-www-form-urlencoded" | "raw" | "none";
  auth?: {
    type: "bearer" | "basic";
    token?: string;
    username?: string;
    password?: string;
  };
  /** O que o comando pede e não dá pra importar (arquivos, formulário multipart). */
  warnings: string[];
}

interface Token {
  text: string;
  /** Tinha aspas: um '|' entre aspas é valor, não o fim do comando. */
  quoted: boolean;
}

// O "Copy as cURL (cmd)" do Chrome põe ^ na frente de cada caractere especial,
// aspas inclusive: curl ^"https://…^". Só conta no começo de um argumento —
// um ^" no meio de um body é conteúdo.
function undoCmdCarets(input: string): string {
  if (!/(^|\s)\^"/.test(input)) return input.replace(/\^\r?\n/g, ' ');
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\^(\n\n|[^])/g, (_, next: string) => (next === '\n\n' ? '\n' : next === '\n' ? ' ' : next));
}

const ANSI_C: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', a: '\x07', e: '\x1b' };

/**
 * Tokeniza como o shell: aspas simples (tudo literal), aspas duplas (\" \\ \$),
 * $'…' do bash (\n, \u00e9) e barra invertida fora das aspas ('it'\''s').
 */
function tokenize(input: string): string[] {
  const source = undoCmdCarets(input).replace(/\\\r?\n/g, ' ').trim();

  const tokens: Token[] = [];
  let current: Token | null = null;
  const add = (text: string, quoted = false) => {
    current = { text: (current?.text ?? '') + text, quoted: quoted || !!current?.quoted };
  };

  let i = 0;
  while (i < source.length) {
    const char = source[i];

    if (/\s/.test(char)) {
      if (current) tokens.push(current);
      current = null;
      i++;
    } else if (char === "'") {
      const end = source.indexOf("'", i + 1);
      add(source.slice(i + 1, end === -1 ? undefined : end), true);
      i = end === -1 ? source.length : end + 1;
    } else if (char === '$' && source[i + 1] === "'") {
      add('', true);
      i += 2;
      while (i < source.length && source[i] !== "'") {
        if (source[i] !== '\\') {
          add(source[i++]);
          continue;
        }
        const code = /^\\(?:u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|x([0-9a-fA-F]{1,2}))/.exec(source.slice(i, i + 10));
        const point = code ? parseInt(code[1] ?? code[2] ?? code[3], 16) : NaN;
        if (code && point <= 0x10ffff) {
          add(String.fromCodePoint(point));
          i += code[0].length;
        } else {
          const next = source[i + 1] ?? '';
          add(ANSI_C[next] ?? next);
          i += 2;
        }
      }
      i++;
    } else if (char === '"') {
      add('', true);
      i++;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\\' && /["\\$`]/.test(source[i + 1] ?? '')) i++;
        add(source[i++]);
      }
      i++;
    } else if (char === '\\' && i + 1 < source.length) {
      add(source[i + 1]);
      i += 2;
    } else {
      add(char);
      i++;
    }
  }
  if (current) tokens.push(current);

  // Só o primeiro comando: "curl … | jq ." e "curl … > out.json" acabam aqui.
  const end = tokens.findIndex(t => !t.quoted && /^(\|\|?|&&?|;|[12]?>>?)$/.test(t.text));
  return (end === -1 ? tokens : tokens.slice(0, end)).map(t => t.text);
}

function stripCurlPrefix(tokens: string[]): string[] {
  const start = tokens[0] === '$' ? 1 : 0;
  return /^curl(\.exe)?$/i.test(tokens[start] ?? '') ? tokens.slice(start + 1) : tokens.slice(start);
}

// Opções que levam um valor e que a request não usa. Precisam ser conhecidas
// pra pular o valor: "--max-time 30 https://…" importava a URL "30".
const IGNORED_WITH_VALUE = new Set([
  '--abstract-unix-socket', '--aws-sigv4', '--cacert', '--capath', '--cert', '--cert-type', '--ciphers', '--config',
  '--connect-timeout', '--connect-to', '--continue-at', '--cookie-jar', '--create-file-mode', '--crlfile', '--curves',
  '--dns-servers', '--dump-header', '--engine', '--expect100-timeout', '--happy-eyeballs-timeout-ms', '--interface',
  '--keepalive-time', '--key', '--key-type', '--limit-rate', '--local-port', '--max-filesize', '--max-redirs',
  '--max-time', '--netrc-file', '--noproxy', '--output', '--output-dir', '--parallel-max', '--pass', '--pinnedpubkey',
  '--preproxy', '--proto', '--proto-default', '--proto-redir', '--proxy', '--proxy-cacert', '--proxy-cert',
  '--proxy-header', '--proxy-key', '--proxy-pass', '--proxy-user', '--quote', '--range', '--rate', '--resolve',
  '--retry', '--retry-delay', '--retry-max-time', '--service-name', '--socks4', '--socks4a', '--socks5',
  '--socks5-hostname', '--speed-limit', '--speed-time', '--stderr', '--time-cond', '--tls-max', '--tls13-ciphers',
  '--trace', '--trace-ascii', '--unix-socket', '--write-out',
]);

// Opção curta que leva valor → a longa equivalente ('' = ignorada).
const SHORT_WITH_VALUE: Record<string, string> = {
  X: '--request', H: '--header', d: '--data', u: '--user', b: '--cookie', A: '--user-agent', e: '--referer',
  F: '--form', T: '--upload-file',
  c: '', C: '', D: '', E: '', K: '', m: '', o: '', P: '', Q: '', r: '', t: '', U: '', w: '', x: '', y: '', Y: '', z: '',
};

// Codifica como o --data-urlencode, mas deixa as {{variáveis}} como estão.
function urlencodeKeepingVariables(text: string): string {
  return text
    .split(/(\{\{.*?\}\})/)
    .map((part, i) =>
      i % 2 ? part : encodeURIComponent(part).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    )
    .join('');
}

function splitHeader(raw: string): ParsedHeader {
  const idx = raw.indexOf(":");
  if (idx === -1) {
    // "Nome;" é como o curl escreve um header de valor vazio.
    return { key: raw.trim().replace(/;$/, ""), value: "", enabled: true };
  }
  return {
    key: raw.slice(0, idx).trim(),
    value: raw.slice(idx + 1).trim(),
    enabled: true,
  };
}

function detectBodyType(headers: ParsedHeader[], body: string | null): ParsedCurlRequest["bodyType"] {
  if (!body) return "none";
  const contentType = headers.find(h => h.key.toLowerCase() === "content-type")?.value ?? "";
  if (contentType.includes("json")) return "json";
  if (contentType.includes("multipart/form-data")) return "form-data";
  if (contentType.includes("x-www-form-urlencoded")) return "x-www-form-urlencoded";
  return "raw";
}

function splitUrlAndParams(fullUrl: string): {
  baseUrl: string;
  queryParams: ParsedQueryParam[];
} {
  try {
    const url = new URL(fullUrl);
    const queryParams: ParsedQueryParam[] = [];
    url.searchParams.forEach((value, key) => {
      queryParams.push({ key, value, enabled: true });
    });
    url.search = "";
    // new URL() percent-encodia "{{id}}" no CAMINHO pra "%7B%7Bid%7D%7D" (só no
    // caminho — na query ficava como veio): o nome da request importada saía
    // com isso em vez de "{{id}}". A URL que é de fato usada no envio vem de
    // `parsed.url`, crua; baseUrl só é nome/preview, mas tinha que bater com o
    // que a pessoa colou.
    const baseUrl = url.toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}');
    return { baseUrl, queryParams };
  } catch {
    // URL relativa ou com variável de ambiente tipo {{baseUrl}}/foo?x=1
    //
    // Só no PRIMEIRO "?" e no PRIMEIRO "=": um valor com "=" ou "?" dentro
    // (token em base64, assinatura) cortava no split("=")/split("?"), e o
    // preview do Import cURL mostrava um valor diferente do que entrava —
    // mesmo padrão do bug do grpcurl.
    const qIdx = fullUrl.indexOf("?");
    if (qIdx === -1) return { baseUrl: fullUrl, queryParams: [] };
    const base = fullUrl.slice(0, qIdx);
    const query = fullUrl.slice(qIdx + 1);
    const safeDecode = (v: string) => {
      try { return decodeURIComponent(v); } catch { return v; }
    };
    const queryParams = query.split("&").map(pair => {
      const eqIdx = pair.indexOf("=");
      const key = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
      const value = eqIdx === -1 ? "" : pair.slice(eqIdx + 1);
      return { key: safeDecode(key), value: safeDecode(value), enabled: true };
    });
    return { baseUrl: base, queryParams };
  }
}

/**
 * Parseia um comando curl (copiado do DevTools do Chrome, Postman, etc.)
 * para uma estrutura de request utilizável no client.
 */
export function parseCurl(input: string): ParsedCurlRequest {
  const tokens = stripCurlPrefix(tokenize(input));

  let explicitMethod = '';
  let head = false;
  let dataInUrl = false;
  let upload = false;
  let form = false;
  let url = '';
  const headers: ParsedHeader[] = [];
  const data: string[] = [];
  let hasData = false;
  let json = false;
  const missingFiles: string[] = [];
  let auth: ParsedCurlRequest["auth"];

  const hasHeader = (name: string) => headers.some(h => h.key.toLowerCase() === name);

  // true = a opção existe e usou o valor.
  const withValue = (name: string, value: () => string): boolean => {
    switch (name) {
      case '--request':
        explicitMethod = value().toUpperCase();
        return true;
      case '--url':
        if (!url) url = value();
        else value();
        return true;
      case '--header':
        headers.push(splitHeader(value()));
        return true;
      case '--user-agent':
        headers.push({ key: 'User-Agent', value: value(), enabled: true });
        return true;
      case '--referer':
        headers.push({ key: 'Referer', value: value(), enabled: true });
        return true;
      case '--cookie': {
        const cookie = value();
        // Sem "=" é o nome de um arquivo de cookies.
        if (/=|\{\{/.test(cookie)) headers.push({ key: 'Cookie', value: cookie, enabled: true });
        else missingFiles.push(cookie);
        return true;
      }
      case '--user': {
        // Só o primeiro ":" separa: a senha pode ter outros.
        const [, username, password = ''] = /^([^:]*)(?::([^]*))?$/.exec(value())!;
        auth = { type: 'basic', username, password };
        return true;
      }
      case '--oauth2-bearer':
        headers.push({ key: 'Authorization', value: `Bearer ${value()}`, enabled: true });
        return true;
      case '--data':
      case '--data-ascii':
      case '--data-binary':
      case '--data-raw':
      case '--json': {
        const text = value();
        hasData = true;
        if (name === '--json') json = true;
        if (name !== '--data-raw' && text.startsWith('@')) missingFiles.push(text.slice(1));
        else if (name === '--json' && data.length) data[data.length - 1] += text;
        else if (text) data.push(text);
        return true;
      }
      case '--data-urlencode': {
        const text = value();
        hasData = true;
        // "conteúdo", "=conteúdo", "nome=conteúdo", "@arquivo" ou "nome@arquivo".
        const [, field, separator, content] = /^([^=@]*)([=@]?)([^]*)$/.exec(text)!;
        if (separator === '@') missingFiles.push(content);
        else if (!separator) data.push(urlencodeKeepingVariables(field));
        else data.push((field ? `${field}=` : '') + urlencodeKeepingVariables(content));
        return true;
      }
      case '--form':
      case '--form-string':
        value();
        form = true;
        return true;
      case '--upload-file':
        upload = true;
        missingFiles.push(value());
        return true;
      default:
        if (!IGNORED_WITH_VALUE.has(name)) return false;
        value();
        return true;
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const next = () => tokens[++i] ?? '';

    if (token.startsWith('--')) {
      if (withValue(token, next)) continue;
      if (token === '--head') head = true;
      else if (token === '--get') dataInUrl = true;
      // As demais (--compressed, --location, --insecure…) não mudam a request.
      continue;
    }

    if (token.startsWith('-') && token.length > 1) {
      // Curtas podem vir juntas e com o valor colado: -sSLo arquivo, -XPUT.
      for (let c = 1; c < token.length; c++) {
        const long = SHORT_WITH_VALUE[token[c]];
        if (long === undefined) {
          if (token[c] === 'I') head = true;
          if (token[c] === 'G') dataInUrl = true;
          continue;
        }
        const glued = token.slice(c + 1);
        const value = glued || next();
        if (long) withValue(long, () => value);
        break;
      }
      continue;
    }

    if (!url) url = token;
  }

  let body: string | null = data.length ? data.join('&') : null;
  if (dataInUrl && body) {
    const [address, fragment] = url.split(/(?=#)/);
    url = address + (address.includes('?') ? '&' : '?') + body + (fragment ?? '');
    body = null;
  }

  if (json) {
    if (!hasHeader('content-type')) headers.push({ key: 'Content-Type', value: 'application/json', enabled: true });
    if (!hasHeader('accept')) headers.push({ key: 'Accept', value: 'application/json', enabled: true });
  } else if (body && !hasHeader('content-type') && !/^\s*[{[]/.test(body)) {
    // O tipo que o curl manda com -d; sem ele o DevFlow diria que é JSON.
    // Um body que é JSON fica com o padrão do app: foi o -H que faltou.
    headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded', enabled: true });
  }

  const method =
    explicitMethod || (head ? 'HEAD' : dataInUrl ? 'GET' : upload ? 'PUT' : hasData || form ? 'POST' : 'GET');

  const warnings: string[] = [];
  if (form) warnings.push('Form fields (-F) are not supported: the request is imported without them.');
  if (missingFiles.length) {
    warnings.push(`Content read from a file is not imported: ${missingFiles.map(f => f || '?').join(', ')}.`);
  }

  // Detecta Bearer token no header Authorization
  const authHeader = headers.find(h => h.key.toLowerCase() === "authorization");
  if (authHeader?.value.toLowerCase().startsWith("bearer ")) {
    auth = { type: "bearer", token: authHeader.value.slice(7).trim() };
  }

  const { baseUrl, queryParams } = splitUrlAndParams(url);
  const bodyType = detectBodyType(headers, body);

  return {
    method,
    url,
    baseUrl,
    headers,
    queryParams,
    body,
    bodyType,
    auth,
    warnings,
  };
}