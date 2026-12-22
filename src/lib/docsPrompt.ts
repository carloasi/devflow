import { scrubText } from '@/mcp/mcpCallLog';

// ─────────────────────────────────────────────────────────────────────────
// A pergunta do "Write with AI" da aba Docs: tudo o que dá pra saber da
// request sem segredo — método e URL com as {{variáveis}}, NOMES dos headers
// (nunca os valores), body e scripts como estão escritos, a última resposta
// (cortada) e a documentação atual, quando houver.
// ─────────────────────────────────────────────────────────────────────────

export interface DocsPromptInput {
  name: string;
  method: string;
  url: string;
  headerNames: string[];
  body?: string;
  preRequest?: string;
  postResponse?: string;
  lastResponse?: { status: number; body: unknown } | null;
  current?: string;
  language: 'pt-BR' | 'en' | string;
}

const fence = (lang: string, text: string, max: number) => `\`\`\`${lang}\n${scrubText(text).slice(0, max)}\n\`\`\``;

export function buildDocsPrompt(input: DocsPromptInput): string {
  const pt = input.language === 'pt-BR';
  const current = input.current?.trim();
  const response = input.lastResponse
    ? `HTTP ${input.lastResponse.status}\n${JSON.stringify(input.lastResponse.body ?? '', null, 2)}`
    : '';
  const lines = [
    current
      ? `Revise e complete a documentação em Markdown da request "${input.name}" abaixo.`
      : `Escreva a documentação em Markdown da request "${input.name}".`,
    pt ? 'Escreva em português do Brasil.' : 'Write it in English.',
    'Seções: para que serve; autenticação; parâmetros; campos do body; respostas e códigos de erro; variáveis que os scripts gravam; dependências (de que passos anteriores ela precisa).',
    'Seja direto. Não invente campos que não aparecem abaixo. Nunca inclua valores de token, senha ou chave — use o nome da variável ({{nome}}).',
    '',
    `${input.method} ${scrubText(input.url)}`,
    input.headerNames.length ? `Headers: ${input.headerNames.join(', ')}` : '',
    input.body?.trim() ? `Body:\n${fence('json', input.body, 4000)}` : '',
    input.preRequest?.trim() ? `Pre-request:\n${fence('js', input.preRequest, 3000)}` : '',
    input.postResponse?.trim() ? `Post-response:\n${fence('js', input.postResponse, 3000)}` : '',
    response ? `Última resposta (pode estar cortada):\n${fence('', response, 3000)}` : '',
    current ? `Documentação atual:\n${scrubText(current)}` : '',
    '',
    'Responda SÓ com o Markdown da documentação, sem comentários antes ou depois.',
  ];
  return lines.filter(Boolean).join('\n');
}

export const plainLine = (raw: string) =>
  raw
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?)+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<!--.*?-->/g, '')
    .replace(/`([^`]*)`/g, '$1')
    // **negrito**, __negrito__, ~~riscado~~ e *itálico*/_itálico_ entre
    // espaços — o "_" de dentro de {{record_locator}} ou access_token fica.
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](?=\S)([^*_]*?\S)[*_](?![\w*])/g, '$1$2')
    .trim();

/**
 * A primeira frase de TEXTO de uma documentação (sem negrito, link…), pra
 * caber numa linha: a lista de passos da pasta, o relatório do Runner.
 *
 * Título não é resumo: a doc do template começa em "## Para que serve" e a
 * da IA em "# Nome da request" — o resumo era sempre esse título. Pula
 * títulos, blocos de código, tabelas e divisórias; o título só vale quando
 * não há texto nenhum.
 */
export function docSummary(markdown: string | undefined, max = 160): string {
  const cut = (s: string) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
  let inCode = false;
  let firstHeading = '';
  for (const raw of (markdown ?? '').split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(raw)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (/^\s*\|/.test(raw) || /^\s*([-*_=]\s*){3,}$/.test(raw) || /^\s*<!--/.test(raw)) continue;
    const line = plainLine(raw);
    if (!line) continue;
    if (/^\s{0,3}#{1,6}\s/.test(raw)) {
      firstHeading ||= line;
      continue;
    }
    return cut(line);
  }
  return cut(firstHeading);
}

export interface FolderDocsPromptInput {
  name: string;
  steps: { name: string; method: string; url: string; summary: string }[];
  current?: string;
  language: 'pt-BR' | 'en' | string;
}

/** "Write with AI" da documentação de uma pasta (o flow): o que ela faz, passo a passo. */
export function buildFolderDocsPrompt(input: FolderDocsPromptInput): string {
  const pt = input.language === 'pt-BR';
  const current = input.current?.trim();
  const lines = [
    current
      ? `Revise e complete a documentação em Markdown do flow "${input.name}" abaixo.`
      : `Escreva a documentação em Markdown do flow "${input.name}" — uma pasta cujas requests rodam em ordem, passando dados de um passo pro outro.`,
    pt ? 'Escreva em português do Brasil.' : 'Write it in English.',
    'Seções: objetivo do flow (o cenário que ele cobre); pré-requisitos (environment, massa de dados, usuário); o passo a passo (uma linha por passo, dizendo o que cada um faz e o que passa adiante); resultado esperado; como reexecutar ou limpar os dados criados.',
    'Seja direto. Não invente passos. Nunca inclua valores de token, senha ou chave.',
    '',
    'Passos, em ordem:',
    ...input.steps.map((s, i) => `${i + 1}. ${s.method} ${s.name} — ${scrubText(s.url)}${s.summary ? ` — ${s.summary}` : ''}`),
    current ? `\nDocumentação atual:\n${scrubText(current)}` : '',
    '',
    'Responda SÓ com o Markdown da documentação, sem comentários antes ou depois.',
  ];
  return lines.filter(Boolean).join('\n');
}
