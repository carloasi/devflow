// ─────────────────────────────────────────────────────────────────────────
// Âncoras dos títulos da documentação (aba Docs), iguais no app e no runner
// HTML exportado — é o que faz um índice "[Autenticação](#autenticação)"
// funcionar nos dois.
// ─────────────────────────────────────────────────────────────────────────

/** Prefixo dos ids: não bate com ids do app (nem do runner). */
export const ANCHOR_PREFIX = 'doc-';

/** Slug no estilo do GitHub: "Autenticação (B2B)" → "autenticação-b2b". */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };
const hastText = (node: HastNode): string => (node.type === 'text' ? node.value ?? '' : (node.children ?? []).map(hastText).join(''));

/**
 * Plugin rehype: id em cada título (h1–h6), como no GitHub — repetido ganha
 * "-1", "-2".
 */
export function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    const walk = (node: HastNode) => {
      // Título com id próprio (o "Footnotes" das notas de rodapé) fica com ele.
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName ?? '') && !node.properties?.id) {
        const base = headingSlug(hastText(node)) || 'section';
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        node.properties = { ...node.properties, id: ANCHOR_PREFIX + (n ? `${base}-${n}` : base) };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
