'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Folder, FileText, Search } from 'lucide-react';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { foldText } from './collection-tree/utils/foldText';
import { methodMeta } from './collection-tree/methodMeta';

// ─────────────────────────────────────────────────────────────────────────
// Ctrl+K: achar qualquer request/pasta/example de qualquer collection do
// workspace, sem precisar abrir pasta por pasta na árvore primeiro — o
// filtro da árvore (TreeSearch) já busca por nome/URL/método/doc, mas só
// dentro do que está visível (pastas fechadas ficam de fora). Aqui a busca
// corre na árvore INTEIRA, de uma vez.
// ─────────────────────────────────────────────────────────────────────────

interface Candidate {
  item: CollectionItem;
  // "Collection / Pasta" até o pai direto — sem o próprio nome, que já
  // aparece em destaque na linha.
  path: string;
}

function flattenAll(items: CollectionItem[], path: string[] = [], out: Candidate[] = []): Candidate[] {
  for (const item of items) {
    out.push({ item, path: path.join(' / ') });
    if (item.item) flattenAll(item.item, [...path, item.name], out);
  }
  return out;
}

const MAX_RESULTS = 50;

interface QuickSwitcherProps {
  items: CollectionItem[];
  onClose: () => void;
  onSelect: (item: CollectionItem) => void;
}

export function QuickSwitcher({ items, onClose, onSelect }: QuickSwitcherProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const all = useMemo(() => flattenAll(items), [items]);

  const results = useMemo(() => {
    const folded = foldText(query.trim());
    if (!folded) return all.slice(0, MAX_RESULTS);
    return all
      .map(c => {
        const at = foldText(c.item.name).indexOf(folded);
        if (at === -1) return null;
        // Prefixo primeiro, depois o nome mais curto (menos ruído em volta
        // do que foi digitado).
        const score = (at === 0 ? 0 : 1) * 10000 + c.item.name.length;
        return { c, score };
      })
      .filter((x): x is { c: Candidate; score: number } => x !== null)
      .sort((a, b) => a.score - b.score)
      .slice(0, MAX_RESULTS)
      .map(x => x.c);
  }, [all, query]);

  useEffect(() => setActiveIndex(0), [query]);
  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const select = (c: Candidate) => {
    onSelect(c.item);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const c = results[activeIndex];
      if (c) select(c);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10002] flex items-start justify-center bg-black/60 backdrop-blur-sm pt-[12vh]"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex max-h-[60vh] w-[560px] max-w-[90vw] flex-col overflow-hidden rounded-lg border border-pm-border bg-pm-surface shadow-2xl">
        <div className="flex items-center gap-2 border-b border-pm-border px-3">
          <Search size={14} className="shrink-0 text-pm-text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Go to request, folder, example…"
            aria-label="Quick switcher"
            className="h-11 flex-1 bg-transparent text-[13px] text-pm-text outline-none placeholder:text-pm-text-muted"
          />
        </div>
        <div ref={listRef} className="flex-1 overflow-y-auto py-1">
          {results.length === 0 && (
            <p className="px-3 py-6 text-center text-[12px] text-pm-text-muted">No matches</p>
          )}
          {results.map((c, i) => (
            <button
              key={c.item.id}
              type="button"
              data-active={i === activeIndex}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => select(c)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left ${i === activeIndex ? 'bg-pm-hover' : ''}`}
            >
              <span className="flex w-9 shrink-0 items-center">
                {c.item.type === 'folder' ? (
                  <Folder size={13} className="text-pm-text-muted" />
                ) : c.item.type === 'example' ? (
                  <FileText size={13} className="text-pm-text-muted" />
                ) : (
                  <span className="font-mono text-[9px] font-semibold" style={{ color: methodMeta(c.item).color }}>
                    {methodMeta(c.item).label}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-pm-text">{c.item.name}</span>
              {c.path && (
                <span className="max-w-[40%] shrink-0 truncate text-[11px] text-pm-text-muted">{c.path}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
