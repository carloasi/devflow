'use client';

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { OnMount } from '@monaco-editor/react';
import {
  AlignLeft, Bold, Check, ChevronDown, ChevronUp, Code, Columns2, Eye, Heading1, Heading2, Heading3, Italic, LayoutTemplate, Link, List,
  ListChecks, ListOrdered, Loader2, Minus, PenLine, Pencil, Search, Sparkles, SquareCode, Strikethrough, Table,
  TextQuote, Undo2, X, FileText,
} from 'lucide-react';
import { cancelGeneration, generateWithClaude, isClaudeMissing, unwrapMarkdown } from '@/claude/generateText';
import {
  applyMarkdownCommand, applyMdEdit, continueList, docsTemplate, insideCodeFence, wordCount, type MdCommand, type MdEdit,
} from '@/lib/markdownEdit';
import { getLanguage } from '@/lib/i18n/language';
import { MarkdownView } from './MarkdownView';

// ─────────────────────────────────────────────────────────────────────────
// Aba "Docs" da request — como a do Postman: a documentação em Markdown,
// formatada pra ler, e um clique pra editar.
//
// O texto é o `description` do item (o mesmo do export Postman e do sync com
// o GitHub). Editar mexe na ABA: ela fica com alteração pendente e o Ctrl+S
// salva junto com o resto — o mesmo caminho do body e dos scripts.
//
// Markdown sem HTML cru: o react-markdown não executa <script>/<img onerror>
// colado no texto, e os links abrem no navegador do sistema.
// ─────────────────────────────────────────────────────────────────────────

const CodeEditor = dynamic(() => import('./CodeEditor').then(m => m.CodeEditor), { ssr: false });

type Editor = Parameters<OnMount>[0];
type MonacoApi = Parameters<OnMount>[1];
type ViewMode = 'write' | 'split' | 'preview';
const VIEW_KEY = 'devflow_docs_view';
const SPLIT_KEY = 'devflow_docs_split';
// Quanto cada lado pode encolher no Split (em % da largura).
const SPLIT_MIN = 20;
const SPLIT_MAX = 80;
const clampSplit = (pct: number) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(pct * 10) / 10));

function readSplit(): number {
  try {
    const n = Number(localStorage.getItem(SPLIT_KEY));
    return n ? clampSplit(n) : 50;
  } catch {
    return 50;
  }
}
function saveSplit(pct: number) {
  try {
    localStorage.setItem(SPLIT_KEY, String(pct));
  } catch {
    /* sem storage: só não lembra */
  }
}

function readView(): ViewMode {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'write' || v === 'split' || v === 'preview' ? v : 'write';
  } catch {
    return 'write';
  }
}

/** Aplica a troca no Monaco como UMA edição (um Ctrl+Z desfaz) e põe a seleção nova. */
function applyToEditor(editor: Editor, monaco: MonacoApi, edit: MdEdit) {
  const model = editor.getModel();
  if (!model) return;
  const a = model.getPositionAt(edit.from);
  const b = model.getPositionAt(edit.to);
  editor.pushUndoStop();
  editor.executeEdits('docs-toolbar', [
    { range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text: edit.insert, forceMoveMarkers: true },
  ]);
  const s = model.getPositionAt(edit.selection.start);
  const e = model.getPositionAt(edit.selection.end);
  editor.setSelection(new monaco.Selection(s.lineNumber, s.column, e.lineNumber, e.column));
  editor.revealPositionInCenterIfOutsideViewport(e);
  editor.pushUndoStop();
  editor.focus();
}

function formatInEditor(editor: Editor, monaco: MonacoApi, cmd: MdCommand) {
  const model = editor.getModel();
  const selection = editor.getSelection();
  if (!model || !selection) return;
  const sel = { start: model.getOffsetAt(selection.getStartPosition()), end: model.getOffsetAt(selection.getEndPosition()) };
  applyToEditor(editor, monaco, applyMarkdownCommand(cmd, model.getValue(), sel));
}

// A barra de formatação: o que cada botão faz e o atalho dele.
const TOOLS: ({ cmd: MdCommand; label: string; keys?: string; icon: ReactNode } | 'sep')[] = [
  { cmd: 'h1', label: 'Heading 1', icon: <Heading1 size={14} /> },
  { cmd: 'h2', label: 'Heading 2', icon: <Heading2 size={14} /> },
  { cmd: 'h3', label: 'Heading 3', icon: <Heading3 size={14} /> },
  'sep',
  { cmd: 'bold', label: 'Bold', keys: 'Ctrl+B', icon: <Bold size={14} /> },
  { cmd: 'italic', label: 'Italic', keys: 'Ctrl+I', icon: <Italic size={14} /> },
  { cmd: 'strike', label: 'Strikethrough', keys: 'Ctrl+Shift+X', icon: <Strikethrough size={14} /> },
  { cmd: 'code', label: 'Inline code', keys: 'Ctrl+E', icon: <Code size={14} /> },
  'sep',
  { cmd: 'ul', label: 'Bulleted list', keys: 'Ctrl+Shift+8', icon: <List size={14} /> },
  { cmd: 'ol', label: 'Numbered list', keys: 'Ctrl+Shift+7', icon: <ListOrdered size={14} /> },
  { cmd: 'task', label: 'Checklist', keys: 'Ctrl+Shift+9', icon: <ListChecks size={14} /> },
  { cmd: 'quote', label: 'Quote', icon: <TextQuote size={14} /> },
  'sep',
  { cmd: 'link', label: 'Link', keys: 'Ctrl+K', icon: <Link size={14} /> },
  { cmd: 'codeblock', label: 'Code block', icon: <SquareCode size={14} /> },
  { cmd: 'table', label: 'Table', icon: <Table size={14} /> },
  { cmd: 'hr', label: 'Divider', icon: <Minus size={14} /> },
];

function ToolButton({ label, keys, onClick, disabled, children }: {
  label: string; keys?: string; onClick: () => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={keys ? `${label} (${keys})` : label}
      // Não tira o foco (nem a seleção) do editor.
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-pm-text-muted transition-colors hover:bg-pm-hover hover:text-pm-text disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
    >
      {children}
    </button>
  );
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** A pergunta do "Write with AI" (ver docsPrompt). Ausente = sem o botão. */
  aiPrompt?: () => string;
  /** Plano B, sem o Claude Code: abre o painel do Claude com a pergunta. */
  onOpenAiPanel?: (prompt: string) => void;
  /** Qual esqueleto o "Template" insere: o da request ou o do flow (pasta). */
  template?: 'request' | 'folder';
  /** O que o Ctrl+S faz aqui (rodapé do editor). */
  saveHint?: string;
  /**
   * A aba ainda tem alteração por salvar? Depois do Ctrl+S o rodapé não pede
   * mais pra salvar. Ausente = não se sabe (mostra a dica sempre).
   */
  unsaved?: boolean;
}

type AiState =
  | { kind: 'idle' }
  | { kind: 'generating'; runId: string }
  | { kind: 'draft'; text: string }
  | { kind: 'error'; message: string; missing: boolean };

export function RequestDocs({ value, onChange, aiPrompt, onOpenAiPanel, template = 'request', saveHint = 'Ctrl+S saves the request', unsaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [view, setViewState] = useState<ViewMode>(readView);
  // Split: a largura do editor (%), arrastando a divisória; o app lembra.
  const [splitPct, setSplitPct] = useState(readSplit);
  const [dragging, setDragging] = useState(false);
  const splitBoxRef = useRef<HTMLDivElement | null>(null);

  // Busca dentro da doc, na leitura (sem "Find in page" nativo no WebView2
  // do Tauri, Ctrl+F não fazia nada). `null` = fechada.
  const [docSearch, setDocSearch] = useState<{ query: string; active: number } | null>(null);
  const [docMatchCount, setDocMatchCount] = useState(0);
  const docSearchInputRef = useRef<HTMLInputElement>(null);
  const openDocSearch = () => setDocSearch(prev => prev ?? { query: '', active: 0 });
  const closeDocSearch = () => setDocSearch(null);
  const stepDocMatch = (dir: 1 | -1) => {
    if (!docMatchCount) return;
    setDocSearch(prev => (prev ? { ...prev, active: (prev.active + dir + docMatchCount) % docMatchCount } : prev));
  };
  const searchOpen = docSearch !== null;
  useEffect(() => {
    if (searchOpen) docSearchInputRef.current?.focus();
  }, [searchOpen]);

  const resizeSplit = (pct: number) => {
    const next = clampSplit(pct);
    setSplitPct(next);
    saveSplit(next);
  };
  const startSplitDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = splitBoxRef.current;
    if (!box || e.button !== 0) return;
    e.preventDefault();
    const rect = box.getBoundingClientRect();
    if (!rect.width) return;
    setDragging(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const move = (ev: PointerEvent) => resizeSplit(((ev.clientX - rect.left) / rect.width) * 100);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      setDragging(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const [ai, setAi] = useState<AiState>({ kind: 'idle' });
  // O texto de quando a edição começou: "Discard changes" volta pra ele.
  const [startedWith, setStartedWith] = useState(value);
  // O último texto que ESTE editor mandou pra aba. Valor diferente chegou de
  // fora (um sync recarregou a aba, um agente mudou a doc pelo MCP) e vira o
  // novo ponto de partida — senão "Edited" e "Discard changes" comparavam
  // com a doc velha, e o Discard a trazia de volta por cima da nova. (Aba
  // com edição não é recarregada: o que chega de fora nunca cai por cima do
  // que você digitou.)
  const [lastEmitted, setLastEmitted] = useState(value);
  if (value !== lastEmitted) {
    setLastEmitted(value);
    setStartedWith(value);
  }
  const emit = (next: string) => {
    setLastEmitted(next);
    onChange(next);
  };
  const lastPrompt = useRef('');
  // A geração em andamento: sair da aba Docs (ou fechar o diálogo) a cancela —
  // senão o Claude seguia trabalhando (e gastando) pra ninguém.
  const runningRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (runningRef.current) cancelGeneration(runningRef.current);
    },
    []
  );
  const editorRef = useRef<{ editor: Editor; monaco: MonacoApi } | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const cursorLine = useRef<number | null>(null);

  const setView = (v: ViewMode) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* sem storage: só não lembra */
    }
  };

  // "Write with AI": gera aqui mesmo (Claude Code numa pergunta só). O texto
  // chega como RASCUNHO — nada é gravado sem Inserir/Substituir.
  const writeWithAi = async () => {
    if (!aiPrompt) return;
    const prompt = aiPrompt();
    lastPrompt.current = prompt;
    const runId = `docs-${Date.now()}`;
    runningRef.current = runId;
    setAi({ kind: 'generating', runId });
    try {
      const text = unwrapMarkdown(await generateWithClaude(prompt, runId));
      // Resposta vazia nunca vira rascunho: o "Replace" trocaria a doc por nada.
      const next: AiState = text.trim()
        ? { kind: 'draft', text }
        : { kind: 'error', message: 'Claude returned an empty answer — nothing was changed. Try again.', missing: false };
      setAi(prev => (prev.kind === 'generating' && prev.runId === runId ? next : prev));
    } catch (e) {
      const message = typeof e === 'string' ? e : (e as Error)?.message ?? String(e);
      setAi(prev =>
        prev.kind === 'generating' && prev.runId === runId
          ? message === 'Cancelled'
            ? { kind: 'idle' }
            : { kind: 'error', message, missing: isClaudeMissing(message) }
          : prev
      );
    } finally {
      if (runningRef.current === runId) runningRef.current = null;
    }
  };
  const cancelAi = () => {
    if (ai.kind === 'generating') cancelGeneration(ai.runId);
    runningRef.current = null;
    setAi({ kind: 'idle' });
  };
  const insertDraft = (mode: 'insert' | 'replace') => {
    if (ai.kind !== 'draft') return;
    const current = value.trim();
    emit(mode === 'replace' || !current ? ai.text : `${value.trimEnd()}\n\n${ai.text}`);
    setAi({ kind: 'idle' });
  };

  const aiPanel: ReactNode =
    ai.kind === 'generating' ? (
      <div className="flex items-center gap-2 border-b border-pm-border bg-pm-hover/40 px-4 py-2 text-[12px] text-pm-text-secondary">
        <Loader2 size={13} className="animate-spin text-[#f26b3a]" />
        Claude is writing the docs from the request, its scripts and its last response…
        <button type="button" onClick={cancelAi} className="ml-auto flex items-center gap-1 text-pm-text-muted hover:text-pm-text cursor-pointer">
          <X size={12} /> Cancel
        </button>
      </div>
    ) : ai.kind === 'error' ? (
      <div className="flex flex-wrap items-center gap-2 border-b border-pm-border bg-red-500/[0.06] px-4 py-2 text-[12px]">
        <span className="min-w-0 flex-1 text-pm-text-secondary">
          {ai.missing ? 'Claude Code was not found on this computer.' : `Could not generate: ${ai.message}`}
        </span>
        {onOpenAiPanel && (
          <button
            type="button"
            onClick={() => {
              onOpenAiPanel(lastPrompt.current);
              setAi({ kind: 'idle' });
            }}
            className="h-6 rounded-md border border-pm-border px-2 text-[11px] text-pm-text hover:bg-pm-hover cursor-pointer"
          >
            Open in the Claude panel
          </button>
        )}
        <button type="button" onClick={() => setAi({ kind: 'idle' })} className="text-pm-text-muted hover:text-pm-text cursor-pointer">
          <X size={12} />
        </button>
      </div>
    ) : ai.kind === 'draft' ? (
      <div data-docs-ai-draft className="border-b border-[#f26b3a]/30 bg-[#f26b3a]/[0.04]">
        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
          <Sparkles size={13} className="text-[#f26b3a]" />
          <span className="text-[12px] font-semibold text-pm-text">Draft from Claude</span>
          <span className="text-[11px] text-pm-text-muted">— review it; nothing is saved until you insert it.</span>
          <div className="ml-auto flex items-center gap-1.5">
            {value.trim() && (
              <button
                type="button"
                onClick={() => insertDraft('insert')}
                title="Add the draft after the current docs"
                className="h-6 rounded-md border border-pm-border px-2 text-[11px] text-pm-text hover:bg-pm-hover cursor-pointer"
              >
                Append
              </button>
            )}
            <button
              type="button"
              onClick={() => insertDraft('replace')}
              className="h-6 rounded-md bg-[#f26b3a] px-2.5 text-[11px] font-semibold text-white hover:bg-[#e05a2a] cursor-pointer"
            >
              {value.trim() ? 'Replace' : 'Insert'}
            </button>
            <button
              type="button"
              onClick={() => setAi({ kind: 'idle' })}
              className="h-6 rounded-md px-2 text-[11px] text-pm-text-muted hover:text-pm-text cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
        <div className="max-h-[45vh] overflow-y-auto border-t border-[#f26b3a]/20 px-6 py-3">
          <MarkdownView text={ai.text} />
        </div>
      </div>
    ) : null;

  const startEditing = () => {
    setStartedWith(value);
    if (view === 'preview') setView('write');
    setEditing(true);
    closeDocSearch();
  };
  const finish = () => {
    editorRef.current = null;
    setEditing(false);
  };
  const discard = () => {
    emit(startedWith);
    finish();
  };

  // Formatar: no Monaco, na seleção; sem ele (ainda carregando), no fim do texto.
  const runCommand = (cmd: MdCommand) => {
    const ed = editorRef.current;
    if (ed) return formatInEditor(ed.editor, ed.monaco, cmd);
    emit(applyMdEdit(value, applyMarkdownCommand(cmd, value, { start: value.length, end: value.length })));
  };

  const tpl = () => docsTemplate(template, getLanguage());
  const insertTemplate = () => {
    const ed = editorRef.current;
    const model = ed?.editor.getModel();
    if (!ed || !model) {
      emit(value.trim() ? `${value.trimEnd()}\n\n${tpl()}` : tpl());
      return;
    }
    if (!model.getValue().trim()) {
      const full = model.getFullModelRange();
      ed.editor.executeEdits('docs-template', [{ range: full, text: tpl() }]);
      ed.editor.setPosition({ lineNumber: 2, column: 1 });
      ed.editor.focus();
      return;
    }
    const selection = ed.editor.getSelection();
    const at = selection ? model.getOffsetAt(selection.getEndPosition()) : model.getValue().length;
    const text = model.getValue();
    const lead = at === 0 || text.slice(0, at).endsWith('\n\n') ? '' : text.slice(0, at).endsWith('\n') ? '\n' : '\n\n';
    applyToEditor(ed.editor, ed.monaco, { from: at, to: at, insert: lead + tpl(), selection: { start: at + lead.length, end: at + lead.length } });
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = { editor, monaco };
    // Um editor de TEXTO, não de código: sem número de linha, sem sugestões de
    // palavras, sem dobras — fonte de leitura, com mais respiro.
    editor.updateOptions({
      lineNumbers: 'off',
      folding: false,
      glyphMargin: false,
      lineDecorationsWidth: 14,
      lineNumbersMinChars: 0,
      fontSize: 13,
      lineHeight: 21,
      fontLigatures: false,
      renderLineHighlight: 'none',
      quickSuggestions: false,
      suggestOnTriggerCharacters: false,
      wordBasedSuggestions: 'off',
      formatOnType: false,
      formatOnPaste: false,
      matchBrackets: 'never',
      bracketPairColorization: { enabled: false },
      guides: { indentation: false, highlightActiveIndentation: false },
      occurrencesHighlight: 'off',
      padding: { top: 14, bottom: 14 },
      wordWrap: 'on',
      wrappingIndent: 'same',
    });

    const { KeyMod, KeyCode } = monaco;
    const shortcut = (cmd: MdCommand, label: string, key: number) =>
      editor.addAction({ id: `docs-${cmd}`, label, keybindings: [key], run: () => formatInEditor(editor, monaco, cmd) });
    shortcut('bold', 'Bold', KeyMod.CtrlCmd | KeyCode.KeyB);
    shortcut('italic', 'Italic', KeyMod.CtrlCmd | KeyCode.KeyI);
    shortcut('strike', 'Strikethrough', KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyX);
    shortcut('code', 'Inline code', KeyMod.CtrlCmd | KeyCode.KeyE);
    shortcut('link', 'Link', KeyMod.CtrlCmd | KeyCode.KeyK);
    shortcut('ol', 'Numbered list', KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Digit7);
    shortcut('ul', 'Bulleted list', KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Digit8);
    shortcut('task', 'Checklist', KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Digit9);

    // Enter numa lista continua a lista ("- ", "2. ", "- [ ] ", "> "); Enter
    // num item vazio sai dela.
    editor.onKeyDown(e => {
      if (e.keyCode !== KeyCode.Enter || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      const model = editor.getModel();
      const sel = editor.getSelection();
      if (!model || !sel || !sel.isEmpty()) return;
      const line = sel.positionLineNumber;
      const content = model.getLineContent(line);
      const above = model.getValueInRange(new monaco.Range(1, 1, line, 1));
      const next = continueList(content.slice(0, sel.positionColumn - 1), {
        after: content.slice(sel.positionColumn - 1),
        inCode: insideCodeFence(above),
      });
      if (!next) return;
      e.preventDefault();
      e.stopPropagation();
      editor.pushUndoStop();
      if ('exit' in next) {
        editor.executeEdits('docs-list', [{ range: new monaco.Range(line, 1, line, sel.positionColumn), text: '' }], [
          new monaco.Selection(line, 1, line, 1),
        ]);
      } else {
        const col = next.prefix.length + 1;
        editor.executeEdits(
          'docs-list',
          [{ range: new monaco.Range(line, sel.positionColumn, line, sel.positionColumn), text: `\n${next.prefix}` }],
          [new monaco.Selection(line + 1, col, line + 1, col)]
        );
      }
      editor.pushUndoStop();
    });

    // Lado a lado: o preview acompanha a rolagem do editor.
    editor.onDidScrollChange(e => {
      const preview = previewRef.current;
      if (!preview || !e.scrollTopChanged) return;
      const max = e.scrollHeight - editor.getLayoutInfo().height;
      const ratio = max > 0 ? e.scrollTop / max : 0;
      preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight);
    });

    if (cursorLine.current) {
      editor.setPosition({ lineNumber: cursorLine.current, column: 1 });
      cursorLine.current = null;
    }
    editor.focus();
  };

  const empty = !value.trim();
  const edited = value !== startedWith;

  // Ctrl+F abre a busca — só na leitura: editando, o Monaco já tem a própria.
  useEffect(() => {
    if (editing || empty) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openDocSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, empty]);

  if (editing) {
    const viewButton = (mode: ViewMode, label: string, icon: ReactNode) => (
      <button
        type="button"
        onClick={() => setView(mode)}
        aria-pressed={view === mode}
        className={`flex h-[22px] items-center gap-1 rounded px-2 text-[11px] transition-colors cursor-pointer ${
          view === mode ? 'bg-pm-surface text-pm-text shadow-sm' : 'text-pm-text-muted hover:text-pm-text'
        }`}
      >
        {icon} {label}
      </button>
    );

    return (
      <div
        className="flex h-full flex-col"
        data-docs-editing
        onKeyDown={e => {
          // Esc fecha o editor GUARDANDO o texto (ele ainda não está salvo: a
          // aba fica pendente até o Ctrl+S). Desfazer tudo é o "Discard changes".
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish();
          }
        }}
      >
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-pm-border px-2 py-1">
          {TOOLS.map((t, i) =>
            t === 'sep' ? (
              <span key={`sep-${i}`} className="mx-1 h-4 w-px shrink-0 bg-pm-border" />
            ) : (
              <ToolButton key={t.cmd} label={t.label} keys={t.keys} onClick={() => runCommand(t.cmd)} disabled={view === 'preview'}>
                {t.icon}
              </ToolButton>
            )
          )}
          <span className="mx-1 h-4 w-px shrink-0 bg-pm-border" />
          <ToolButton
            label={template === 'folder' ? 'Insert flow template (goal, prerequisites, steps…)' : 'Insert docs template (purpose, auth, parameters…)'}
            onClick={insertTemplate}
            disabled={view === 'preview'}
          >
            <LayoutTemplate size={14} />
          </ToolButton>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
            {aiPrompt && (
              <button
                type="button"
                onClick={() => void writeWithAi()}
                disabled={ai.kind === 'generating'}
                title="Claude writes or completes the docs — you review the draft before anything changes"
                className="flex h-6 items-center gap-1 rounded-md border border-pm-border px-2 text-[11px] text-pm-text-muted hover:text-pm-text disabled:opacity-50 cursor-pointer"
              >
                <Sparkles size={12} className="text-[#f26b3a]" /> AI
              </button>
            )}
            <div className="flex items-center rounded-md bg-pm-hover/70 p-0.5">
              {viewButton('write', 'Write', <PenLine size={11} />)}
              {viewButton('split', 'Split', <Columns2 size={11} />)}
              {viewButton('preview', 'Preview', <Eye size={11} />)}
            </div>
            {edited && (
              <button
                type="button"
                onClick={discard}
                title="Go back to the text from before you started editing"
                className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-pm-text-muted hover:text-pm-text cursor-pointer"
              >
                <Undo2 size={12} /> Discard changes
              </button>
            )}
            <button
              type="button"
              onClick={finish}
              className="flex h-6 items-center gap-1 rounded-md bg-[#f26b3a] px-2.5 text-[11px] font-semibold text-white hover:bg-[#e05a2a] cursor-pointer"
            >
              <Check size={12} /> Done
            </button>
          </div>
        </div>

        {aiPanel}

        {/* Margem em cima e embaixo: o texto não cola na barra nem no rodapé. */}
        <div ref={splitBoxRef} className="relative flex min-h-0 flex-1 py-3">
          {/* O editor fica montado no Preview (escondido): não perde o Ctrl+Z. */}
          <div
            className={`h-full min-h-0 min-w-0 ${view === 'preview' ? 'hidden' : view === 'split' ? 'shrink-0' : 'flex-1'}`}
            style={view === 'split' ? { width: `${splitPct}%` } : undefined}
          >
            <CodeEditor value={value} onChange={v => emit(v ?? '')} language="markdown" onMount={handleMount} />
          </div>
          {view === 'split' && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the editor and the preview"
              aria-valuenow={Math.round(splitPct)}
              aria-valuemin={SPLIT_MIN}
              aria-valuemax={SPLIT_MAX}
              tabIndex={0}
              title="Drag to resize · double-click to center"
              onPointerDown={startSplitDrag}
              onDoubleClick={() => resizeSplit(50)}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  resizeSplit(splitPct + (e.key === 'ArrowLeft' ? -5 : 5));
                }
              }}
              className="group/split relative z-10 -mx-1 flex w-2 shrink-0 cursor-col-resize justify-center outline-none"
            >
              <span
                className={`h-full transition-all ${
                  dragging
                    ? 'w-0.5 bg-[#f26b3a]'
                    : 'w-px bg-pm-border group-hover/split:w-0.5 group-hover/split:bg-[#f26b3a]/70 group-focus-visible/split:bg-[#f26b3a]'
                }`}
              />
            </div>
          )}
          {view !== 'write' && (
            <div
              ref={view === 'split' ? previewRef : undefined}
              data-testid="docs-preview"
              className={`h-full min-h-0 min-w-0 flex-1 overflow-y-auto ${
                // Preview sozinho: um "cartão" com borda, como a página pronta.
                view === 'preview' ? 'mx-4 rounded-lg border border-pm-border bg-pm-surface/40 px-6 py-4' : 'px-6 py-1'
              }`}
            >
              {empty ? <p className="text-[12px] text-pm-text-muted">Nothing to preview yet.</p> : <MarkdownView text={value} />}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t border-pm-border px-3 py-1 text-[10.5px] text-pm-text-muted">
          <span className="tabular-nums">
            {wordCount(value)} words · {value.length} chars
          </span>
          {edited && (
            <span className="flex items-center gap-1 text-[#f26b3a]">
              <span className="size-1.5 rounded-full bg-[#f26b3a]" /> Edited — {unsaved === false ? 'saved' : saveHint}
            </span>
          )}
          <span className="ml-auto truncate text-pm-text-muted/70">Ctrl+B bold · Ctrl+I italic · Ctrl+K link · Esc closes</span>
        </div>
      </div>
    );
  }

  if (empty) {
    return (
      <div className="flex h-full flex-col">
        {aiPanel}
        {ai.kind !== 'draft' && (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-8">
            <div className="w-full max-w-[440px] rounded-xl border border-dashed border-pm-border bg-pm-hover/15 px-8 py-7 text-center">
              <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-pm-hover text-pm-text-muted">
                <FileText size={18} />
              </div>
              <p className="text-[13.5px] font-semibold text-pm-text">No documentation yet</p>
              <p className="mx-auto mt-1 max-w-[340px] text-[12px] leading-relaxed text-pm-text-muted">
                {template === 'folder'
                  ? 'Describe the scenario this flow covers, what it needs and what it leaves behind.'
                  : 'Explain what this request does, what it needs and what it returns.'}{' '}
                It goes with the export and the GitHub sync.
              </p>
              <button
                type="button"
                onClick={startEditing}
                className="mx-auto mt-4 flex h-8 items-center gap-1.5 rounded-md bg-[#f26b3a] px-3.5 text-[12px] font-semibold text-white hover:bg-[#e05a2a] cursor-pointer transition-colors"
              >
                <Pencil size={12} /> {template === 'folder' ? 'Document this flow…' : 'Document this request…'}
              </button>
              <div className="mt-3 flex items-center justify-center gap-4 text-[12px]">
                <button
                  type="button"
                  onClick={() => {
                    setStartedWith(value);
                    emit(tpl());
                    cursorLine.current = 2;
                    if (view === 'preview') setView('write');
                    setEditing(true);
                  }}
                  title={template === 'folder' ? 'Goal, prerequisites, steps, expected result' : 'Purpose, authentication, parameters, body, responses'}
                  className="flex items-center gap-1 text-pm-text-muted hover:text-pm-text cursor-pointer transition-colors"
                >
                  <LayoutTemplate size={13} /> Start from a template
                </button>
                {aiPrompt && (
                  <button
                    type="button"
                    onClick={() => void writeWithAi()}
                    disabled={ai.kind === 'generating'}
                    title="Claude writes the docs from the request, its scripts and its last response — you review before inserting"
                    className="flex items-center gap-1 text-pm-text-muted hover:text-pm-text cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <Sparkles size={13} className="text-[#f26b3a]" /> Write with AI
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Leitura: o texto é só leitura (dá pra selecionar e copiar à vontade); a
  // edição abre só pelo botão Edit.

  const words = wordCount(value);
  // Clampado aqui (não num effect): a doc pode mudar por fora (sync/MCP)
  // enquanto a busca está aberta e encolher a quantidade de matches.
  const activeMatch = docMatchCount ? Math.min(docSearch?.active ?? 0, docMatchCount - 1) : 0;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-4 py-1.5">
        {docSearch ? (
          <>
            <Search size={13} className="shrink-0 text-pm-text-muted" />
            <input
              ref={docSearchInputRef}
              value={docSearch.query}
              onChange={e => setDocSearch({ query: e.target.value, active: 0 })}
              onKeyDown={e => {
                if (e.key === 'Escape') { e.preventDefault(); closeDocSearch(); }
                else if (e.key === 'Enter') { e.preventDefault(); stepDocMatch(e.shiftKey ? -1 : 1); }
              }}
              placeholder="Search in this doc…"
              aria-label="Search in this doc"
              className="h-6 min-w-0 flex-1 bg-transparent text-[12px] text-pm-text outline-none placeholder:text-pm-text-muted"
            />
            <span className="shrink-0 whitespace-nowrap text-[10.5px] tabular-nums text-pm-text-muted">
              {docMatchCount ? `${activeMatch + 1}/${docMatchCount}` : docSearch.query ? '0/0' : ''}
            </span>
            <button
              type="button"
              onClick={() => stepDocMatch(-1)}
              disabled={!docMatchCount}
              title="Previous match (Shift+Enter)"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text disabled:opacity-35 cursor-pointer"
            >
              <ChevronUp size={13} />
            </button>
            <button
              type="button"
              onClick={() => stepDocMatch(1)}
              disabled={!docMatchCount}
              title="Next match (Enter)"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text disabled:opacity-35 cursor-pointer"
            >
              <ChevronDown size={13} />
            </button>
            <button
              type="button"
              onClick={closeDocSearch}
              title="Close search (Esc)"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
            >
              <X size={13} />
            </button>
          </>
        ) : (
          <>
            <AlignLeft size={13} className="text-pm-text-muted" />
            <span className="text-[11.5px] font-medium text-pm-text-secondary">Documentation</span>
            <span className="text-[10.5px] tabular-nums text-pm-text-muted">
              · {words} {words === 1 ? 'word' : 'words'} · {Math.max(1, Math.round(words / 200))} min read
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={openDocSearch}
                title="Search in this doc (Ctrl+F)"
                className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
              >
                <Search size={11} />
              </button>
              {aiPrompt && (
                <button
                  type="button"
                  onClick={() => void writeWithAi()}
                  disabled={ai.kind === 'generating'}
                  title="Claude reviews and completes these docs — you see the draft before anything changes"
                  className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-pm-text-muted hover:bg-pm-hover hover:text-pm-text disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles size={11} className="text-[#f26b3a]" /> AI
                </button>
              )}
              <button
                type="button"
                onClick={startEditing}
                className="flex h-6 items-center gap-1 rounded-md border border-pm-border px-2 text-[11px] text-pm-text-secondary hover:bg-pm-hover hover:text-pm-text cursor-pointer"
              >
                <Pencil size={11} /> Edit
              </button>
            </div>
          </>
        )}
      </div>
      {aiPanel}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[840px] px-8 pb-12 pt-6">
          <MarkdownView
            text={value}
            highlight={docSearch?.query}
            activeMatchIndex={activeMatch}
            onMatchCount={setDocMatchCount}
          />
        </div>
      </div>
    </div>
  );
}

export { MarkdownView };
