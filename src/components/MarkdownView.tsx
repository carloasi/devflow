'use client';

import { Children, cloneElement, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useOptionalEnvironment } from '@/components/EnvironmentContext';
import { buildEnvMap } from '@/lib/envMap';
import { resolveVariables } from '@/lib/resolveVariables';
import { ANCHOR_PREFIX, headingSlug, rehypeHeadingIds } from '@/lib/markdownAnchors';

// ─────────────────────────────────────────────────────────────────────────
// A documentação formatada (aba Docs, preview, rascunho da IA, diálogo da
// pasta): GFM (tabelas, checklists, riscado), com tipografia de leitura —
// títulos com respiro, citações como "callout", blocos de código com a
// linguagem e um botão de copiar, tabelas em cartão e as {{variáveis}} do
// environment destacadas (é assim que a doc de API fala de token e URL).
//
// Markdown sem HTML cru: o react-markdown não executa <script>/<img onerror>
// colado no texto, e os links abrem no navegador do sistema.
// ─────────────────────────────────────────────────────────────────────────

async function openExternal(href: string) {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(href);
  } catch {
    window.open(href, '_blank', 'noopener,noreferrer');
  }
}

const VAR = /(\{\{[^{}\s]+\}\})/g;

export { headingSlug } from '@/lib/markdownAnchors';

/** Link "#seção": rola até o título dentro desta doc (não muda a URL do app). */
function scrollToAnchor(from: HTMLElement, href: string) {
  let target = href.slice(1);
  try {
    target = decodeURIComponent(target);
  } catch {
    /* fica como veio */
  }
  const root = from.closest('.devflow-markdown');
  const escape = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
  const el =
    root?.querySelector(`#${escape(ANCHOR_PREFIX + target)}`) ??
    root?.querySelector(`#${escape(ANCHOR_PREFIX + headingSlug(target))}`) ??
    // Notas de rodapé ([^1]): ids do próprio Markdown ("user-content-fn-1").
    root?.querySelector(`#${escape(target)}`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** As {{variáveis}} do texto como "chips" (fora de código: lá é literal). */
function withVars(children: ReactNode): ReactNode {
  return Children.map(children, child => {
    if (typeof child !== 'string' || !child.includes('{{')) return child;
    return child.split(VAR).map((part, i) =>
      i % 2 === 1 ? (
        <span key={i} data-doc-var className="rounded bg-[#3c89e0]/10 px-1 py-px font-mono text-[0.92em] text-[#5a9de6]">
          {part}
        </span>
      ) : (
        part
      )
    );
  });
}

/**
 * Busca dentro da doc (não há "Find in page" nativo no WebView2 do Tauri):
 * embrulha cada trecho que bate em `<mark>`, em React — não mexe no DOM por
 * fora dele, senão um re-render (a doc mudando por um sync/MCP enquanto a
 * busca está aberta) deixava marcação velha por cima do texto novo. `counter`
 * numera os matches na ordem do documento (cada chamada incrementa), pra
 * "match 3 de 7" e o scroll até o ativo baterem com o texto renderizado.
 * Não acha um termo que atravessa duas tags (ex.: metade em **negrito**,
 * metade fora) — mesma limitação do find nativo de navegador.
 */
function highlightText(node: ReactNode, query: string, counter: { current: number }, activeIndex: number): ReactNode {
  if (!query) return node;
  if (typeof node === 'string') {
    const lower = node.toLowerCase();
    if (!lower.includes(query)) return node;
    const parts: ReactNode[] = [];
    let last = 0;
    let at = lower.indexOf(query);
    while (at !== -1) {
      if (at > last) parts.push(node.slice(last, at));
      const index = counter.current++;
      const active = index === activeIndex;
      parts.push(
        <mark
          key={`m${index}`}
          data-doc-search-match
          data-doc-search-index={index}
          data-doc-search-active={active ? '' : undefined}
          className={active ? 'rounded-sm bg-[#f26b3a] text-white' : 'rounded-sm bg-[#f26b3a]/35 text-pm-text'}
        >
          {node.slice(at, at + query.length)}
        </mark>
      );
      last = at + query.length;
      at = lower.indexOf(query, last);
    }
    if (last < node.length) parts.push(node.slice(last));
    return parts;
  }
  if (Array.isArray(node)) return Children.map(node, child => highlightText(child, query, counter, activeIndex));
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return cloneElement(node, undefined, highlightText(node.props.children, query, counter, activeIndex));
  }
  return node;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** Bloco de código: a linguagem no topo e "Copy". */
function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = Children.toArray(children).find(isValidElement) as ReactElement<{ className?: string; children?: ReactNode }> | undefined;
  const language = /language-([\w+-]+)/.exec(code?.props.className ?? '')?.[1];
  const text = textOf(code?.props.children ?? children).replace(/\n$/, '');
  return (
    <div className="group/code my-4 overflow-hidden rounded-lg border border-pm-border bg-pm-surface">
      <div className="flex items-center justify-between border-b border-pm-border bg-pm-hover/40 px-3 py-1">
        <span className="font-mono text-[10.5px] uppercase tracking-wide text-pm-text-muted">{language ?? 'code'}</span>
        <button
          type="button"
          aria-label="Copy code"
          onClick={e => {
            e.stopPropagation(); // não abre a edição
            void navigator.clipboard?.writeText(text).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              },
              () => {}
            );
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-pm-text-muted opacity-0 transition-opacity hover:bg-pm-hover hover:text-pm-text group-hover/code:opacity-100 focus-visible:opacity-100 cursor-pointer"
        >
          {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-[1.6] text-pm-text">
<code>{code ? code.props.children : children}</code>
      </pre>
    </div>
  );
}

/**
 * Link com {{variável}} ("[Swagger]({{baseUrl}}/swagger)", comum em doc de
 * API): resolve com o environment ativo; se faltar alguma, diz qual.
 */
function openDocLink(rawHref: string, vars: Record<string, string>) {
  // O Markdown codifica as chaves do link ({{ → %7B%7B): volta antes de resolver.
  const href = rawHref.replace(/%7B%7B/gi, '{{').replace(/%7D%7D/gi, '}}');
  const url = href.includes('{{') ? resolveVariables(href, vars) : href;
  const missing = [...new Set([...url.matchAll(/\{\{([^{}\s]+)\}\}/g)].map(m => m[1]))];
  if (missing.length) {
    toast.error('This link uses variables the active environment does not have', {
      description: missing.map(m => `{{${m}}}`).join(', '),
    });
    return;
  }
  if (/^(https?:\/\/|mailto:)/i.test(url)) void openExternal(url);
  else toast.error('This link has no web address to open', { description: url });
}

interface MarkdownViewProps {
  text: string;
  /** Busca dentro da doc (já em minúsculas); ausente/vazia = sem marcação. */
  highlight?: string;
  /** Qual match (na ordem do documento) fica com o destaque "ativo" e recebe o scroll. */
  activeMatchIndex?: number;
  /** Quantos matches a busca atual encontrou, depois de renderizar. */
  onMatchCount?: (count: number) => void;
}

/** Markdown formatado com o visual do app. */
export function MarkdownView({ text, highlight, activeMatchIndex = -1, onMatchCount }: MarkdownViewProps) {
  const environment = useOptionalEnvironment();
  const vars = buildEnvMap(environment?.activeEnv?.values);
  const rootRef = useRef<HTMLDivElement>(null);
  // Conta os matches NESTE render (ordem do documento) — zera a cada render
  // porque highlightText incrementa à medida que o Markdown é montado.
  const counterRef = useRef(0);
  counterRef.current = 0;
  const query = highlight?.toLowerCase() ?? '';
  const render = (children: ReactNode) => (query ? highlightText(withVars(children), query, counterRef, activeMatchIndex) : withVars(children));

  useEffect(() => {
    onMatchCount?.(counterRef.current);
  });

  // Rola até o match ativo (não ao abrir a busca: só quando o alvo muda).
  useEffect(() => {
    if (!query || activeMatchIndex < 0) return;
    rootRef.current?.querySelector('mark[data-doc-search-active]')?.scrollIntoView({ block: 'center' });
  }, [query, activeMatchIndex, text]);

  return (
    <div ref={rootRef} className="devflow-markdown max-w-[780px] text-[13.5px] leading-[1.7] text-pm-text-secondary">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHeadingIds]}
        components={{
          h1: ({ children, id }) => <h1 id={id} className="scroll-mt-4 mb-3 mt-8 text-[22px] font-semibold leading-tight tracking-tight text-pm-text first:mt-0">{render(children)}</h1>,
          h2: ({ children, id }) => (
            <h2 id={id} className="scroll-mt-4 mb-3 mt-8 border-b border-pm-border pb-1.5 text-[17px] font-semibold leading-snug text-pm-text first:mt-0">{render(children)}</h2>
          ),
          h3: ({ children, id }) => <h3 id={id} className="scroll-mt-4 mb-2 mt-6 text-[14.5px] font-semibold text-pm-text first:mt-0">{render(children)}</h3>,
          h4: ({ children, id }) => (
            <h4 id={id} className="scroll-mt-4 mb-1.5 mt-5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-pm-text-muted first:mt-0">{render(children)}</h4>
          ),
          p: ({ children }) => <p className="my-3 first:mt-0">{render(children)}</p>,
          strong: ({ children }) => <strong className="font-semibold text-pm-text">{render(children)}</strong>,
          em: ({ children }) => <em>{render(children)}</em>,
          ul: ({ className, children }) => (
            <ul
              className={`my-3 space-y-1 marker:text-pm-text-muted [&_ol]:my-1 [&_ul]:my-1 ${
                className?.includes('contains-task-list') ? 'list-none pl-0.5' : 'list-disc pl-5'
              }`}
            >
              {children}
            </ul>
          ),
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-5 marker:text-pm-text-muted [&_ol]:my-1 [&_ul]:my-1">{children}</ol>,
          li: ({ className, children, id }) => (
            <li id={id} className={`pl-0.5 ${className?.includes('task-list-item') ? 'flex items-baseline gap-2' : ''}`}>{render(children)}</li>
          ),
          input: ({ checked }) => (
            <input type="checkbox" checked={!!checked} readOnly disabled className="size-3.5 shrink-0 translate-y-[2px] accent-[#f26b3a]" />
          ),
          // Citação = "callout" (nota, atenção, pré-requisito).
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-r-md border-l-[3px] border-[#f26b3a]/70 bg-[#f26b3a]/[0.05] px-4 py-2.5 text-pm-text-secondary [&>p]:my-1">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-7 border-pm-border" />,
          del: ({ children }) => <del className="text-pm-text-muted">{children}</del>,
          a: ({ href, children, id }) => (
            <a
              id={id}
              href={href}
              onClick={e => {
                e.preventDefault();
                if (href?.startsWith('#')) scrollToAnchor(e.currentTarget, href);
                else if (href) openDocLink(href, vars);
              }}
              title={href?.replace(/%7B%7B/gi, '{{').replace(/%7D%7D/gi, '}}')}
              className="font-medium text-[#3c89e0] underline decoration-[#3c89e0]/35 underline-offset-[3px] hover:decoration-[#3c89e0] cursor-pointer"
            >
              {children}
            </a>
          ),
          code: ({ className, children }) =>
            /language-/.test(className ?? '') || String(children).includes('\n') ? (
              <code className={className}>{children}</code>
            ) : (
              <code className="rounded-[4px] border border-pm-border bg-pm-hover/60 px-[5px] py-px font-mono text-[0.88em] text-pm-text">
                {query ? highlightText(children, query, counterRef, activeMatchIndex) : children}
              </code>
            ),
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-lg border border-pm-border">
              <table className="w-full border-collapse text-[12.5px] [&_tbody_tr:nth-child(even)]:bg-pm-hover/25 [&_tr:last-child>td]:border-b-0">
                {children}
              </table>
            </div>
          ),
          th: ({ children, style }) => (
            <th style={style} className="border-b border-pm-border bg-pm-hover/60 px-3 py-2 text-left text-[11.5px] font-semibold text-pm-text">
              {render(children)}
            </th>
          ),
          td: ({ children, style }) => (
            <td style={style} className="border-b border-pm-border/60 px-3 py-1.5 align-top">
              {render(children)}
            </td>
          ),
          img: ({ alt }) => <span className="text-pm-text-muted">[image: {alt}]</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
