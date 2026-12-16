'use client';

import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import { History, Copy, Check, RotateCcw, X, Trash2, List, Eye, EyeOff } from 'lucide-react';
import { useEnvironment } from '@/components/EnvironmentContext';
import { creatableVariableName, CreateVariableOption, newVariable } from '@/components/variableCreate';
import { QueryParam } from '@/app/types/QueryParam';
import { splitUrlTokens } from '@/lib/pathParams';
import { insertVariable, type TokenTarget } from '@/lib/variableInsert';
import { resolveForDisplay, variableStatus } from '@/lib/variableStatus';
import { buildEnvMap } from '@/lib/envMap';
import { DYNAMIC_VARIABLES } from '@/lib/resolveVariables';
import { parseCurl, type ParsedCurlRequest } from '@/lib/curlParser';
import { clickLandsInside } from '@/lib/clickOutside';
import { DuplicateVariablePicker, DuplicateVariableEntry } from '../DuplicateVariablePicker';

// O texto real do input fica transparente por baixo da camada visual
// colorida. Com essa camada por cima, o texto SELECIONADO do input também tem
// que ficar transparente (só o fundo da seleção aparece) — senão ele é
// desenhado por baixo da camada, levemente fora de posição por causa do
// respiro em volta das variáveis ("//" duplicadas). Durante o arraste a
// camada some e o texto selecionado volta a aparecer.
//
// O background é explícito de propósito: no Chromium, definir ::selection só
// com `color` zera o fundo da seleção. Fica num <style> do próprio componente
// (e não no globals.css) pra não depender do CSS global ser recompilado.
const URL_INPUT_SELECTION_CSS = `
.url-var-input::selection { color: transparent; background: #264f78; }
.url-var-input[data-selecting='true']::selection { color: #d4d4d4; background: #264f78; }
`;

interface UrlInputProps {
  value: string;
  onChange: (val: string) => void;
  params?: QueryParam[];
  onPathParamsChange?: (params: QueryParam[]) => void;
  placeholder?: string;
  className?: string;
  /** Colou um comando cURL: quem usa decide o que fazer com ele. Sem isto, cola como texto. */
  onPasteCurl?: (request: ParsedCurlRequest) => void;
  /**
   * Tira espaço e quebra de linha das pontas do que se cola. Só pra URL: o
   * mesmo componente é senha do Basic Auth, client secret, valor de header —
   * campos onde um espaço nas pontas pode ser de propósito.
   */
  trimOnPaste?: boolean;
}

/**
 * O nome fechado com "}" na busca da lista ("token}}"): quem digita
 * {{token}} de memória continua digitando depois do "{{", e o resto cai na
 * busca. null = ainda não fechou, ou o nome não serve (vazio, espaço, chave).
 */
export function closedVariableName(search: string): string | null {
  const end = search.indexOf('}');
  if (end < 0) return null;
  const name = search.slice(0, end).trim();
  return /^[^\s{}]+$/.test(name) ? name : null;
}

/** A key existe no environment, mas nenhuma entrada dela está habilitada. */
function onlyDisabled(values: { key: string; enabled: boolean }[], key: string): boolean {
  return !values.some(v => v.key === key && v.enabled) && values.some(v => v.key === key);
}

/** É um comando cURL (o que o "Copy as cURL" do navegador copia)? */
export function looksLikeCurl(text: string): boolean {
  // "$ curl …": como vem de documentação, com o prompt na frente.
  return /^\s*(\$\s+)?curl(\.exe)?\s/i.test(text);
}

export const UrlInputWithVariables: React.FC<UrlInputProps> = ({
  value,
  onChange,
  params = [],
  onPathParamsChange,
  placeholder = 'Enter URL or paste text',
  className = '',
  onPasteCurl,
  trimOnPaste = false,
}) => {
  const {
  activeEnv,
  updateEnvironment,
  setVariableValue,
  markEnvironmentSynced,
  getPreviousVariableValue,
  recordPreviousVariableValue,
  seedPreviousVariableValueIfMissing,
  getVariableValueHistory,
  removeVariableValueFromHistory,
  clearVariableValueHistory,
} = useEnvironment();
  const visualLayerRef  = useRef<HTMLDivElement>(null);
  const containerRef    = useRef<HTMLDivElement>(null);
  const inputRef        = useRef<HTMLInputElement>(null);
  const suggestionsRef  = useRef<HTMLDivElement>(null);
  const editModalRef    = useRef<HTMLDivElement>(null);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isSelectingRef  = useRef(false);
  const commitDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeValues = activeEnv?.values || [];

  const [popoverCoords, setPopoverCoords] = useState({ x: 0, y: 0 });
  const [showSuggestions, setShowSuggestions]     = useState(false);
  const [suggestionsCoords, setSuggestionsCoords] = useState({ x: 0, y: 0 });
  const [suggestionQuery, setSuggestionQuery]     = useState('');
  const [suggestionIndex, setSuggestionIndex]     = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  // Sessão de popover aberto: começa sempre escondido, mesmo reabrindo a
  // mesma variável secret de novo.
  const [revealedEditing, setRevealedEditing] = useState(false);
  const suggestionSearchRef = useRef<HTMLInputElement>(null);
  // "token}}" digitado rápido: o 1º "}" já insere {{token}} e devolve o foco
  // à URL, e o 2º caía nela ({{token}}}). Até este instante (relógio dos
  // eventos, e.timeStamp), um "}" na URL é descartado — uma vez.
  const swallowBraceUntilRef = useRef(0);

  // Filtra pelo campo de busca dedicado do dropdown, não mais pelo texto
  // digitado direto na URL (que fica livre pra edição normal enquanto o
  // menu está aberto).
  // Uma linha por nome: com duas entradas habilitadas, a que vale é a
  // primeira (buildEnvMap) — as duas na lista pareciam duas variáveis. As
  // dinâmicas ({{$guid}}…) vêm no fim, salvo se o environment tiver uma com o
  // mesmo nome, que ganha no envio.
  const query = suggestionQuery.toLowerCase();
  const envMapForList = buildEnvMap(activeValues);
  const filteredVars: { key: string; value: string; dynamic?: boolean }[] = [
    ...Object.entries(envMapForList).map(([key, value]) => ({ key, value })),
    ...[...DYNAMIC_VARIABLES]
      .filter(key => !(key in envMapForList))
      .map(key => ({ key, value: 'dynamic', dynamic: true })),
  ].filter(v => v.key.toLowerCase().includes(query));
  // O nome buscado, quando não existe: vira a última opção ("Create …").
  // Uma dinâmica já existe — criar "$guid" no environment a esconderia.
  const createName = DYNAMIC_VARIABLES.has(suggestionQuery.trim())
    ? null
    : creatableVariableName(suggestionQuery, activeValues, !!activeEnv);
  const optionCount = filteredVars.length + (createName ? 1 : 0);

  const [hoveredToken, setHoveredToken] = useState<{
    type: 'env' | 'path';
    key: string;
    value: string;
    found: boolean;
  } | null>(null);

  const [editingToken, setEditingToken] = useState<{
    type: 'env' | 'path';
    key: string;
    // O trecho clicado: é ele que a escolha na lista troca.
    target: TokenTarget;
  } | null>(null);
  const [editCoords, setEditCoords]     = useState({ x: 0, y: 0 });
  // Token que a próxima escolha na lista deve SUBSTITUIR — preenchido ao
  // trocar do popover para a lista. Vazio = a escolha insere no cursor, que
  // é o comportamento de quando se digita "{{".
  const replaceTargetRef = useRef<TokenTarget | null>(null);
  const [tempVarValue, setTempVarValue] = useState('');

  const [originalTokenValue, setOriginalTokenValue] = useState<string | undefined>(undefined);
  const [copiedCurrent, setCopiedCurrent] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  // Índice da entrada do histórico que acabou de ser copiada (mostra o
  // ícone de "copiado" só naquela linha, já que agora há até 5 entradas).
  const [copiedHistoryIndex, setCopiedHistoryIndex] = useState<number | null>(null);

  // ── Lista de duplicatas (Ctrl/Cmd+Click) — mesmo componente e mesma
  // lógica usados no HttpBodyEditor.tsx (só se aplica a variáveis de
  // environment {{...}}, não a path params — path params não têm o
  // conceito de "múltiplas entradas com a mesma key").
  const [duplicatePickerKey, setDuplicatePickerKey] = useState<string | null>(null);
  const [duplicatePickerCoords, setDuplicatePickerCoords] = useState({ x: 0, y: 0 });

  // Valor anterior de cada path param (o "histórico" dele no popover), a
  // partir do que a aba tinha ao abrir. Um componente por aba (key na
  // AppLayout), então não há troca de aba a acompanhar aqui.
  const [initialPathHistory] = useState<Record<string, string>>(
    () => Object.fromEntries((params || []).map(p => [p.key.trim(), p.value || '']))
  );
  const pathHistoryRef = useRef(initialPathHistory);

  const sessionOpenValueRef = useRef<string>('');
  // Esc desfaz o que se digitou, mas a marca de "Unsaved changes" do
  // environment só acende: depois de voltar ao valor de antes ela ficava
  // acesa. Se ele estava sem alterações ao abrir, volta a ficar.
  const envCleanAtOpenRef = useRef(false);
  const hasEditedInSessionRef = useRef(false);

  // Rect do token clicado — guardado à parte de `editCoords` pra dar pra
  // reposicionar o popover (inclusive "virando" pra cima do token) sempre
  // que o tamanho dele mudar (ex: abrir o histórico), sem perder a
  // referência de onde o token realmente está na tela.
  const editAnchorRectRef = useRef<{ top: number; bottom: number; left: number; right: number } | null>(null);

  const setSelectingVisuals = useCallback((selecting: boolean) => {
    if (visualLayerRef.current) {
      visualLayerRef.current.style.opacity    = selecting ? '0' : '1';
      visualLayerRef.current.style.visibility = selecting ? 'hidden' : 'visible';
    }
    if (inputRef.current) {
      inputRef.current.style.color  = selecting ? '#d4d4d4' : 'transparent';
      inputRef.current.style.zIndex = selecting ? '50' : '30';
      // Controla a cor do texto SELECIONADO (ver URL_INPUT_SELECTION_CSS):
      // fora do arraste a camada visual volta por cima, e o
      // texto selecionado do input não pode aparecer por baixo dela — com o
      // respiro em volta das variáveis os dois não coincidem mais e surgiam
      // "//" duplicadas.
      inputRef.current.dataset.selecting = selecting ? 'true' : 'false';
    }
  }, []);


  const pathParamsMap = useMemo(
    () => new Map((params || []).map(p => [p.key.trim().replace(/\s+/g, ''), p.value || ''])),
    [params]
  );

  // A camada desenhada precisa estar rolada EXATAMENTE como o <input> por
  // baixo dela, senão o texto visível se descola do cursor real.
  //
  // Antes isso só acontecia no evento `scroll` do input — só que o Chromium
  // rola o input sozinho em vários casos sem disparar esse evento: ao apagar
  // do fim de uma URL longa (o conteúdo encolhe e a rolagem é recortada), ao
  // mudar o valor por fora (colar, inserir variável pelo dropdown), ao perder
  // o foco (volta pro início) e quando o painel muda de largura. Em qualquer
  // um desses a camada ficava com a rolagem antiga e o cursor aparecia longe
  // do texto — o "às vezes" do bug.
  //
  // Lê sempre do input em vez do evento, pra poder ser chamada de qualquer
  // lugar.
  const syncScroll = useCallback(() => {
    const input = inputRef.current;
    const layer = visualLayerRef.current;
    if (!input || !layer) return;
    if (layer.scrollLeft !== input.scrollLeft) {
      layer.scrollLeft = input.scrollLeft;
    }
  }, []);

  // O navegador ajusta a rolagem do input DEPOIS de revelar o cursor, que
  // pode vir depois do commit do React — por isso o segundo sync num frame
  // seguinte, além do imediato.
  const syncScrollSoon = useCallback(() => {
    syncScroll();
    requestAnimationFrame(syncScroll);
  }, [syncScroll]);

  // Todo render pode ter mudado o conteúdo da camada (valor novo, variável
  // que passou de "faltando" pra "encontrada"...), então sincroniza sempre.
  // É só uma comparação de número quando nada mudou.
  useLayoutEffect(() => {
    syncScroll();
    const frame = requestAnimationFrame(syncScroll);
    return () => cancelAnimationFrame(frame);
  });

  // Largura do input mudou (painel redimensionado, janela, zoom): o
  // navegador recorta a rolagem sem avisar.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncScroll());
    observer.observe(input);
    return () => observer.disconnect();
  }, [syncScroll]);

  const clearHoverTimeout = useCallback(() => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
  }, []);

  

  useEffect(() => () => clearHoverTimeout(), [clearHoverTimeout]);

  useEffect(() => {
    const onMouseUp = () => {
      setTimeout(() => {
        isSelectingRef.current = false;
        setSelectingVisuals(false);
      }, 200);
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [setSelectingVisuals]);

  const handleMouseEnter = (
    e: React.MouseEvent<HTMLSpanElement>,
    type: 'env' | 'path',
    key: string,
    tokenValue: string,
    found: boolean
  ) => {
    if (editingToken || isSelectingRef.current) return;
    clearHoverTimeout();

    const rect = e.currentTarget.getBoundingClientRect();
    hoverTimeoutRef.current = setTimeout(() => {
      if (isSelectingRef.current) return;
      setPopoverCoords({ x: rect.left, y: rect.bottom + 6 });
      setHoveredToken({ type, key, value: tokenValue, found });
    }, 350);
  };

  const handleMouseLeave = useCallback(() => {
    clearHoverTimeout();
    setHoveredToken(null);
  }, [clearHoverTimeout]);

  // Avança o histórico em um passo — só na PRIMEIRA edição real de cada
// sessão de abertura do editor. Chamadas subsequentes na mesma sessão
// não fazem nada (o "anterior" fica congelado até a próxima abertura+edição).
const markEditIfNeeded = useCallback((newValue: string) => {
  if (!editingToken) return;
  if (hasEditedInSessionRef.current) return;
  if (newValue === sessionOpenValueRef.current) return;

  hasEditedInSessionRef.current = true;

  if (editingToken.type === 'env' && activeEnv) {
    recordPreviousVariableValue(editingToken.key, sessionOpenValueRef.current);
  } else {
    pathHistoryRef.current[editingToken.key] = sessionOpenValueRef.current;
  }
  setOriginalTokenValue(sessionOpenValueRef.current);
}, [editingToken, activeEnv, recordPreviousVariableValue]);

// Troca qual das entradas duplicadas (mesma key) do environment ativo está
// "ativa" — desabilita as outras com a mesma key e habilita a escolhida.
// Mesma lógica/semântica do HttpBodyEditor.tsx (a escolha é uma propriedade
// do environment, não algo local desse input — então fica consistente em
// qualquer editor que resolva {{variavel}}).
const handleSelectDuplicate = (key: string, index: number) => {
  if (!activeEnv) return;
  const chosen = activeValues[index];
  if (!chosen || chosen.key !== key) return;

  const nextValues = activeValues.map((v, i) => {
    if (v.key !== key) return v;
    return { ...v, enabled: i === index };
  });
  updateEnvironment({ ...activeEnv, values: nextValues });

  // Se o popover normal de edição também estiver aberto pra essa mesma
  // variável, sincroniza ele com a entrada recém-escolhida.
  if (editingToken?.type === 'env' && editingToken.key === key) {
    const newValue = chosen.value ?? '';
    setTempVarValue(newValue);
    sessionOpenValueRef.current = newValue;
    hasEditedInSessionRef.current = false;
    setOriginalTokenValue(getPreviousVariableValue(key) ?? newValue);
    setShowHistory(false);
    setConfirmClearHistory(false);
  }
};

const openDuplicatePickerForKey = (key: string, clientX: number, clientY: number) => {
  clearHoverTimeout();
  setHoveredToken(null);
  setDuplicatePickerCoords({ x: clientX, y: clientY + 16 });
  setDuplicatePickerKey(key);
};

const handleTokenClick = (
  e: React.MouseEvent,
  type: 'env' | 'path',
  key: string,
  currentValue: string,
  target: TokenTarget
) => {
  e.preventDefault();
  e.stopPropagation();

  // {{$guid}} e as outras dinâmicas não têm valor pra editar: digitar ali
  // criava "$guid" no environment, que passava a valer no lugar da dinâmica
  // em todo envio. O hover já explica o que ela é.
  if (type === 'env' && DYNAMIC_VARIABLES.has(key) && !activeValues.some(v => v.key === key)) return;

  // Ctrl/Cmd+Click numa variável de environment abre a lista de duplicatas
  // em vez do popover normal de edição — só faz sentido pra 'env' (path
  // params não têm múltiplas entradas com a mesma key).
  if (type === 'env' && (e.ctrlKey || e.metaKey)) {
    openDuplicatePickerForKey(key, e.clientX, e.clientY);
    return;
  }

  openTokenEditor(e.currentTarget.getBoundingClientRect(), type, key, currentValue, target);
};

// Abre o editor rápido de um token ancorado num retângulo — o do token
// clicado, ou o da lista de variáveis (variável recém-criada por ela).
const openTokenEditor = (
  rect: { top: number; bottom: number; left: number; right: number },
  type: 'env' | 'path',
  key: string,
  currentValue: string,
  target: TokenTarget
) => {
  clearHoverTimeout();
  setHoveredToken(null);

  editAnchorRectRef.current = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
  setEditCoords({ x: rect.left, y: rect.bottom + 6 });
  setEditingToken({ type, key, target });

  // Variável só com entradas desabilitadas: mostra o valor guardado (o
  // campo fica travado até habilitar) — abrir vazio fazia a primeira tecla
  // sobrescrever esse valor e habilitar a entrada sem aviso.
  const disabledEntry = type === 'env' && !activeValues.some(v => v.key === key && v.enabled)
    ? activeValues.find(v => v.key === key)
    : undefined;
  const initialValue = disabledEntry ? disabledEntry.value ?? '' : currentValue || '';

  setTempVarValue(initialValue);
  sessionOpenValueRef.current = initialValue;
  hasEditedInSessionRef.current = false;
  envCleanAtOpenRef.current = type === 'env' && !!activeEnv && !activeEnv.isDirty;

  if (type === 'env' && activeEnv) {
    seedPreviousVariableValueIfMissing(key, initialValue);
    setOriginalTokenValue(getPreviousVariableValue(key) ?? initialValue);
  } else {
    if (!(key in pathHistoryRef.current)) {
      pathHistoryRef.current[key] = initialValue;
    }
    setOriginalTokenValue(pathHistoryRef.current[key]);
  }

  setCopiedHistoryIndex(null);
  setShowHistory(false);
  setConfirmClearHistory(false);
  setRevealedEditing(false);
};

  // ── Commit / debounce / flush ───────────────────────────────────────────
  // Ordem importante: commitEditingValue -> scheduleCommit -> flushPendingCommit
  // precisam existir ANTES de qualquer useEffect/handler que os referencie.

  const commitEditingValue = useCallback((newValue: string) => {
    if (!editingToken) return;

    if (editingToken.type === 'env') {
      if (!activeEnv) return;
      // Desabilitada: só grava depois de habilitar (ver editingDisabled).
      if (onlyDisabled(activeEnv.values, editingToken.key)) return;
      // setVariableValue, e não updateEnvironment com o array
      // remontado aqui. O jeito antigo tinha dois furos:
      //
      //   - `activeValues.map(v => v.key === key ? ...)` gravava em TODAS as
      //     entradas da key, inclusive nas desabilitadas — que existem
      //     justamente pra guardar o valor do outro ambiente;
      //   - este commit roda 250ms depois da tecla, com o `activeValues` do
      //     render de então. Mandar o environment inteiro a partir desse
      //     retrato desfazia qualquer coisa gravada nesse intervalo (um
      //     script do Runner, o painel de Environment, a outra variável da
      //     mesma URL).
      //
      // E não patchEnvironmentVariables: aquele é o caminho dos scripts e não
      // marca o environment como alterado — a edição feita aqui não acendia o
      // "Unsaved changes". É o mesmo que o popover do body usa.
      setVariableValue(activeEnv.id, editingToken.key, newValue);
    } else {
      if (!onPathParamsChange) return;
      const exists = params.some(p => p.key.trim() === editingToken.key.trim());
      const nextParams = exists
        ? params.map(p => (p.key.trim() === editingToken.key.trim() ? { ...p, value: newValue } : p))
        : [
            ...params,
            { id: crypto.randomUUID(), key: editingToken.key, value: newValue, enabled: true },
          ];
      onPathParamsChange(nextParams);
    }
  }, [editingToken, activeEnv, onPathParamsChange, params, setVariableValue]);

  const cancelPendingCommit = useCallback(() => {
    if (commitDebounceRef.current) clearTimeout(commitDebounceRef.current);
    commitDebounceRef.current = null;
  }, []);

  // Salva conforme digita, com debounce de 250ms.
  const scheduleCommit = useCallback((newValue: string) => {
    cancelPendingCommit();
    commitDebounceRef.current = setTimeout(() => {
      commitEditingValue(newValue);
      commitDebounceRef.current = null;
    }, 250);
  }, [commitEditingValue, cancelPendingCommit]);

  // Força o commit imediato do que estiver pendente (Enter, clique fora, etc).
  const flushPendingCommit = useCallback(() => {
    if (commitDebounceRef.current) {
      clearTimeout(commitDebounceRef.current);
      commitDebounceRef.current = null;
      commitEditingValue(tempVarValue);
    }
  }, [commitEditingValue, tempVarValue]);

  // Saiu da tela com algo por gravar (trocou de aba pelo teclado, que não
  // passa pelo clique fora): grava antes de ir embora.
  const flushRef = useRef(flushPendingCommit);
  useEffect(() => {
    flushRef.current = flushPendingCommit;
  }, [flushPendingCommit]);
  useEffect(() => () => flushRef.current(), []);

  // Copia o nome sem os delimitadores: o que se cola noutro lugar é a chave,
  // e `{{` / `:` variam conforme onde ela vai ser usada.
  const handleCopyKey = useCallback(async () => {
    if (!editingToken) return;
    await navigator.clipboard.writeText(editingToken.key);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1500);
  }, [editingToken]);

  const handleCopyCurrent = useCallback(async () => {
    if (!tempVarValue) return;
    await navigator.clipboard.writeText(tempVarValue);
    setCopiedCurrent(true);
    setTimeout(() => setCopiedCurrent(false), 1500);
  }, [tempVarValue]);

  const handleCopyHistoryValue = useCallback(async (histValue: string, index: number) => {
    await navigator.clipboard.writeText(histValue);
    setCopiedHistoryIndex(index);
    setTimeout(() => setCopiedHistoryIndex(current => (current === index ? null : current)), 1500);
  }, []);

const handleRestoreHistoryValue = useCallback((histValue: string) => {
  cancelPendingCommit();
  markEditIfNeeded(histValue);
  setTempVarValue(histValue);
  commitEditingValue(histValue);
}, [commitEditingValue, markEditIfNeeded, cancelPendingCommit]);

// Limpar histórico só existe pra variável de environment: o "histórico" de
// path param é só o valor anterior mantido localmente, sem lista pra apagar.
const canEditHistory = editingToken?.type === 'env' && !!activeEnv;

const handleRemoveHistoryValue = useCallback((histValue: string) => {
  if (!editingToken || editingToken.type !== 'env' || !activeEnv) return;
  removeVariableValueFromHistory(editingToken.key, histValue);
}, [editingToken, activeEnv, removeVariableValueFromHistory]);

const handleClearHistory = useCallback(() => {
  if (!editingToken || editingToken.type !== 'env' || !activeEnv) return;
  clearVariableValueHistory(editingToken.key);
  setConfirmClearHistory(false);
}, [editingToken, activeEnv, clearVariableValueHistory]);

// Últimas atualizações da variável (mais recente primeiro, no máximo 5) —
// path params não passam pelo histórico compartilhado do EnvironmentContext,
// então caem de volta pro único valor anterior que já era guardado localmente.
const tokenHistoryList = useMemo(() => {
  if (!editingToken) return [];
  if (editingToken.type === 'env' && activeEnv) {
    return getVariableValueHistory(editingToken.key);
  }
  return originalTokenValue !== undefined ? [originalTokenValue] : [];
}, [editingToken, activeEnv, getVariableValueHistory, originalTokenValue]);

// Mantém o popover dentro da viewport — reposiciona (inclusive virando pra
// cima do token, quando não cabe embaixo) sempre que o conteúdo dele muda
// de tamanho (ex: abrir/fechar o histórico), em vez de deixar o popover
// vazar pra fora da tela perto das bordas.
useLayoutEffect(() => {
  if (!editingToken || !editModalRef.current || !editAnchorRectRef.current) return;

  const modalEl = editModalRef.current;
  const anchor = editAnchorRectRef.current;
  const margin = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const modalRect = modalEl.getBoundingClientRect();

  let top = anchor.bottom + 6;
  if (top + modalRect.height > vh - margin) {
    const above = anchor.top - modalRect.height - 6;
    top = above >= margin ? above : Math.max(margin, vh - modalRect.height - margin);
  }

  let left = anchor.left;
  if (left + modalRect.width > vw - margin) {
    left = Math.max(margin, vw - modalRect.width - margin);
  }

  setEditCoords(prev => (prev.x === left && prev.y === top ? prev : { x: left, y: top }));
}, [editingToken, showHistory, tokenHistoryList.length]);

  // Abre o dropdown de variáveis com o campo de busca focado — usado tanto
  // ao digitar "{{" quanto pelo atalho Ctrl+Space.
  const openSuggestionsAt = (initialQuery: string, target: TokenTarget | null = null) => {
    replaceTargetRef.current = target;
    setSuggestionQuery(initialQuery);
    setSuggestionIndex(0);
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect();
      setSuggestionsCoords({ x: r.left + 12, y: r.bottom + 4 });
    }
    setShowSuggestions(true);
    requestAnimationFrame(() => suggestionSearchRef.current?.focus());
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    const isDeletion = text.length < value.length;
    onChange(text);

    // Dropdown já aberto — digitação continua indo pro campo de busca, não
    // pra URL. Apagar texto (ex: removendo "}}" de uma variável já
    // existente) também não deve reabrir o menu.
    if (showSuggestions || isDeletion) return;

    // Abre só quando ESTA mudança acabou de formar o "{{". Antes abria a
    // cada tecla enquanto houvesse um "{{" sem fechar antes do cursor: quem
    // fechava a lista (Esc) pra escrever o nome à mão tinha a lista de volta,
    // roubando o foco, na tecla seguinte. Pra reabrir ali: Ctrl+Space.
    const sel    = e.target.selectionStart || 0;
    const before = text.slice(0, sel);
    if (before.endsWith('{{')) {
      openSuggestionsAt('');
    }
  };

  // Esc na lista: fecha e devolve o foco à URL, com o cursor onde estava —
  // antes o foco ia pro <body> e era preciso clicar de novo na barra.
  const dismissSuggestions = () => {
    replaceTargetRef.current = null;
    setShowSuggestions(false);
    const input = inputRef.current;
    if (!input) return;
    const { selectionStart, selectionEnd } = input;
    requestAnimationFrame(() => {
      input.focus();
      if (selectionStart !== null && selectionEnd !== null) input.setSelectionRange(selectionStart, selectionEnd);
    });
  };

  // Devolve onde a variável ficou na URL.
  const selectSuggestion = (key: string): number => {
    const caret = inputRef.current?.selectionStart ?? value.length;
    const inserted = insertVariable(value, caret, key, replaceTargetRef.current);
    replaceTargetRef.current = null;
    if (inserted.value !== value) onChange(inserted.value);
    setShowSuggestions(false);
    requestAnimationFrame(() => {
      if (!inputRef.current) return;
      inputRef.current.focus();
      inputRef.current.setSelectionRange(inserted.end, inserted.end);
    });
    return inserted.start;
  };

  /**
   * Do popover de volta para a lista — mesma ideia do editor de corpo.
   * A escolha troca o trecho clicado, seja {{variável}} ou `:param`.
   */
  const switchToVariableList = () => {
    if (!editingToken) return;
    setEditingToken(null);
    openSuggestionsAt('', editingToken.target);
  };

  // Ctrl+Space (Cmd+Space no macOS) — abre a lista de variáveis: depois de um
  // "{{" ainda não fechado completa ele; em outro ponto, insere no cursor.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Shift (e AltGr) vêm antes do "}" em vários teclados: não contam.
    if (swallowBraceUntilRef.current && !['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Dead'].includes(e.key)) {
      const swallow = e.key === '}' && e.timeStamp < swallowBraceUntilRef.current;
      swallowBraceUntilRef.current = 0;
      if (swallow) { e.preventDefault(); return; }
    }
    if (showSuggestions) return;
    if (!(e.ctrlKey || e.metaKey) || e.code !== 'Space') return;

    const sel      = inputRef.current?.selectionStart ?? value.length;
    const before   = value.slice(0, sel);
    const openIdx  = before.lastIndexOf('{{');
    const closeIdx = before.lastIndexOf('}}');

    e.preventDefault();
    // Depois de um "{{" aberto, completa ele; em qualquer outro ponto, a
    // escolha entra como {{nome}} no cursor (insertVariable).
    openSuggestionsAt(openIdx !== -1 && openIdx > closeIdx ? before.slice(openIdx + 2).trim() : '');
  };

  // Mantém o item destacado visível ao navegar com ↑↓ — sem isso a lista não
  // rolava junto e o destaque sumia abaixo da borda. 'nearest' só rola quando
  // o item está fora da área visível (passar o mouse não faz a lista pular).
  useEffect(() => {
    if (!showSuggestions) return;
    suggestionsRef.current
      ?.querySelector<HTMLElement>(`[data-suggestion-index="${suggestionIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [suggestionIndex, showSuggestions]);

  // "Create …" da lista: cria vazia no environment ativo, insere {{nome}}
  // e abre o campo do valor ancorado onde a lista estava.
  const createVariableAndInsert = (name: string) => {
    if (!activeEnv) return;
    updateEnvironment({ ...activeEnv, values: [...activeEnv.values, newVariable(name)] });
    const { x, y } = suggestionsCoords;
    const start = selectSuggestion(name);
    openTokenEditor({ top: y, bottom: y, left: x, right: x }, 'env', name, '', { start, text: `{{${name}}}` });
  };

  const handleSuggestionSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (optionCount === 0) {
      if (e.key === 'Escape') { e.preventDefault(); dismissSuggestions(); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setSuggestionIndex(i => (i + 1) % optionCount); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSuggestionIndex(i => (i - 1 + optionCount) % optionCount); }
    else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const index = Math.min(suggestionIndex, optionCount - 1);
      if (index < filteredVars.length) selectSuggestion(filteredVars[index].key);
      else if (createName) createVariableAndInsert(createName);
    }
    else if (e.key === 'Escape') { e.preventDefault(); dismissSuggestions(); }
  };

  useEffect(() => {
    // A lista de variáveis (suggestionsRef) tem overflow-y-auto, e a barra de
    // rolagem nativa do WebView2 no Windows não conta como um nó do DOM pra
    // `contains` — o clique nela chegava com e.target fora dos três refs.
    const fn = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        !containerRef.current?.contains(t) &&
        !editModalRef.current?.contains(t) &&
        !suggestionsRef.current?.contains(t) &&
        !clickLandsInside(containerRef.current, e) &&
        !clickLandsInside(editModalRef.current, e) &&
        !clickLandsInside(suggestionsRef.current, e)
      ) {
        setShowSuggestions(false);
        if (editingToken) {
          flushPendingCommit();
          setEditingToken(null);
        }
      }
    };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, [editingToken, flushPendingCommit]);

  const formattedUrl = useMemo(() => {
    if (!value) {
      return (
        <span className="select-none font-mono text-[12px] text-pm-text-muted">
          {placeholder}
        </span>
      );
    }

    const parts = splitUrlTokens(value);

    // ── Respiro visual em volta das variáveis ──────────────────────────────
    // Esta camada fica POR CIMA de um <input> transparente, então cada
    // caractere tem que ocupar exatamente a mesma largura que no input —
    // margin/padding de verdade desalinharia o cursor de tudo que vem depois.
    // Em vez disso, o caractere vizinho de cada variável (ex: a "/") é só
    // deslocado alguns px pra longe com position:relative, que não mexe no
    // layout: abre um espaço entre a "/" e o destaque sem tirar nada do lugar.
    // No split com grupo de captura, tokens sempre caem nos índices ímpares.
    const TOKEN_GAP = 2;
    const isPathToken = (i: number) => i % 2 === 1 && parts[i].startsWith('/:');

    const renderText = (text: string, index: number) => {
      const textClass = 'whitespace-pre font-mono text-[12px] text-pm-text-secondary';
      if (!text) return null;

      // Vizinho à esquerda de uma variável {{...}}. (Antes de um path param o
      // vizinho é a própria "/" do token, deslocada lá embaixo.)
      const shiftLast = index + 1 < parts.length && !isPathToken(index + 1) && !!parts[index + 1];
      // Vizinho à direita de qualquer variável.
      const shiftFirst = index > 0 && !!parts[index - 1];

      if (!shiftFirst && !shiftLast) {
        return <span key={index} className={textClass}>{text}</span>;
      }

      const chars = Array.from(text);
      const first = shiftFirst ? chars.shift()! : '';
      const last = shiftLast && chars.length > 0 ? chars.pop()! : '';

      return (
        <span key={index} className={textClass}>
          {first && <span style={{ position: 'relative', left: TOKEN_GAP }}>{first}</span>}
          {chars.join('')}
          {last && <span style={{ position: 'relative', left: -TOKEN_GAP }}>{last}</span>}
        </span>
      );
    };

    return (
      <div className="flex h-full flex-nowrap items-center">
        {parts.map((part, index) => {
          const isEnvVar    = part.startsWith('{{') && part.endsWith('}}');
          const isPathParam = isPathToken(index);
          const start = parts.slice(0, index).join('').length;

          if (isEnvVar) {
            const key      = part.replace(/[{}]/g, '').trim();
            const envVar   = activeValues.find(v => v.key === key && v.enabled);
            const resolved = envVar ? envVar.value : undefined;
            // Cor e tooltip pela regra do envio: dinâmica resolve, valor com
            // outra variável só resolve se a de dentro existir, desabilitada
            // e vazia dizem o que são (ver lib/variableStatus).
            const status   = variableStatus(key, activeValues, activeEnv?.name);
            const hasValue = status.ok;
            // "secret": nem passar o mouse deveria mostrar o valor de verdade
            // no tooltip — isso já bastava pra ver o que marcar a variável
            // como secret devia esconder.
            const tooltipText = status.masked ? '••••••••' : status.text;

            return (
              <span
                key={index}
                onMouseEnter={e => handleMouseEnter(e, 'env', key, tooltipText, hasValue)}
                onMouseLeave={handleMouseLeave}
                onClick={e => handleTokenClick(e, 'env', key, resolved ?? '', { start, text: part })}
                // whitespace-pre, não nowrap: nowrap colapsa espaços repetidos,
                // e "{{  nome  }}" perderia largura do mesmo jeito.
                className={`relative pointer-events-auto mr-0 inline-flex cursor-pointer whitespace-pre rounded-[3px] py-[1px] px-0 font-mono text-[12px] font-semibold leading-[1.0] outline-[1px] transition-colors ${
                  hasValue
                    ? 'bg-[rgba(60,137,224,0.12)] text-[#3c89e0] outline-[rgba(60,137,224,0.35)] hover:bg-[rgba(60,137,224,0.18)]'
                    : 'bg-[rgba(224,108,117,0.12)] text-[#e06c75] outline-[rgba(224,108,117,0.35)] hover:bg-[rgba(224,108,117,0.18)]'
                }`}
              >
                {/* O texto CRU do token, e não "{{" + key + "}}": o key passa
                    por trim() pra achar a variável, e desenhá-lo aparado
                    encolhia o chip em relação ao input por baixo. Com
                    "{{ nome }}" eram 2 caracteres a menos, e tudo depois da
                    variável — inclusive onde o cursor aparece — ficava
                    deslocado. A busca continua usando o key aparado. */}
                {part}
              </span>
            );
          }

          if (isPathParam) {
            const key       = part.replace(/^\/:/, '').trim().replace(/\s+/g, '');
            const pathValue = pathParamsMap.get(key) ?? '';

            // O valor do path param pode conter {{variavel}} de environment
            // (ex: :quoteNumber = {{recordLocator}}) — resolve pra mostrar o
            // valor real no hover, e marca como sem valor se alguma variável
            // não existir no environment ativo.
            // Mesma regra do envio (várias passadas, dinâmicas contam).
            const display = resolveForDisplay(pathValue || '', buildEnvMap(activeValues));
            const resolvedPathValue = display.text;
            const hasValue  = !!resolvedPathValue.trim() && display.missing.length === 0;

            return (
              <div key={index} className="inline-flex items-center">
                <span
                  className="font-mono text-[12px] text-pm-text-secondary"
                  style={{ position: 'relative', left: -TOKEN_GAP }}
                >
                  /
                </span>
                <span
                  onMouseEnter={e => handleMouseEnter(e, 'path', key, resolvedPathValue || `No value for :${key}`, hasValue)}
                  onMouseLeave={handleMouseLeave}
                  onClick={e => handleTokenClick(e, 'path', key, pathValue || '', { start: start + 1, text: part.slice(1) })}
                  className={`relative pointer-events-auto inline-flex cursor-pointer whitespace-nowrap rounded-[3px] py-[1px] px-0 font-mono text-[12px] font-semibold leading-[1.0] outline-[1px] transition-colors ${
                    hasValue
                      ? 'bg-[rgba(209,154,102,0.12)] text-[#3c89e0] outline-[rgba(60,137,224,0.35)] hover:bg-[rgba(209,154,102,0.18)]'
                      : 'bg-[rgba(224,108,117,0.12)] text-[#e06c75] outline-[rgba(224,108,117,0.35)] hover:bg-[rgba(224,108,117,0.18)]'
                  }`}
                >
                  :{key}
                </span>
              </div>
            );
          }

          return renderText(part, index);
        })}
      </div>
    );
  }, [value, activeValues, activeEnv?.name, placeholder, pathParamsMap, editingToken, handleMouseLeave]);

  const hasChangedToken = originalTokenValue !== undefined && originalTokenValue !== tempVarValue;

  // Popover aberto numa variável que só tem entradas desabilitadas: o valor
  // aparece, travado, com um "Enable" — derivado do environment, então
  // habilitar (aqui ou no painel) destrava sozinho.
  const editingDisabled = editingToken?.type === 'env' && !!activeEnv && onlyDisabled(activeValues, editingToken.key);
  // Igual a editingDisabled: deriva do environment, então marcar/desmarcar
  // "secret" no painel de Variables já reflete aqui na próxima renderização.
  const editingIsSecret =
    editingToken?.type === 'env' && activeValues.find(v => v.key === editingToken.key && v.enabled)?.type === 'secret';
  const enableEditingVariable = () => {
    if (!editingToken) return;
    const index = activeValues.findIndex(v => v.key === editingToken.key);
    if (index !== -1) handleSelectDuplicate(editingToken.key, index);
  };

  // Entradas mostradas no DuplicateVariablePicker (aberto via Ctrl+Click),
  // mesmo padrão do HttpBodyEditor.tsx.
  const duplicatePickerEntries: DuplicateVariableEntry[] = duplicatePickerKey
    ? activeValues.reduce<DuplicateVariableEntry[]>((acc, entry, index) => {
        if (entry.key === duplicatePickerKey) {
          acc.push({ index, value: entry.value, enabled: entry.enabled, description: entry.description, type: entry.type });
        }
        return acc;
      }, [])
    : [];

  const duplicatePickerSelectedIndex =
    duplicatePickerEntries.find((e) => e.enabled)?.index
    ?? duplicatePickerEntries[0]?.index
    ?? null;

  return (
    <>
      <style>{URL_INPUT_SELECTION_CSS}</style>
      <div
        ref={containerRef}
        className={`relative flex h-full w-full items-center overflow-hidden ${className}`}
      >
        <div
          ref={visualLayerRef}
          className="absolute inset-0 z-[35] pointer-events-none flex items-center overflow-hidden text-[#3c89e0]"
        >
          <div className="flex h-full min-w-full items-center whitespace-nowrap">
            {formattedUrl}
          </div>
        </div>

        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          // Colar um cURL inteiro na barra virava a URL "curl -X POST '…'".
          // Quem usa decide o que fazer com a request lida (a AppLayout abre
          // numa aba nova, como o Import cURL).
          onPaste={e => {
            const text = e.clipboardData.getData('text');
            if (onPasteCurl && looksLikeCurl(text)) {
              let parsed: ParsedCurlRequest | null = null;
              try { parsed = parseCurl(text); } catch { parsed = null; }
              if (parsed?.url) {
                e.preventDefault();
                onPasteCurl(parsed);
                return;
              }
            }
            // URL copiada de documento ou terminal vem com espaço/quebra nas
            // pontas: o do fim ia pro valor do último query param ("x=1%20").
            if (!trimOnPaste) return;
            const trimmed = text.trim();
            if (trimmed === text || !trimmed) return;
            e.preventDefault();
            const input = e.currentTarget;
            const start = input.selectionStart ?? value.length;
            const end = input.selectionEnd ?? start;
            onChange(value.slice(0, start) + trimmed + value.slice(end));
            const caret = start + trimmed.length;
            requestAnimationFrame(() => inputRef.current?.setSelectionRange(caret, caret));
          }}
          onScroll={syncScroll}
          // Movimentos de cursor que não mudam o valor (setas, Home/End,
          // clique, seleção) também podem rolar o input sem `scroll`.
          onSelect={syncScrollSoon}
          onMouseUp={syncScrollSoon}
          onMouseDown={() => {
            // Clicar na URL com a lista aberta fecha a lista: senão a escolha
            // entrava no ponto novo do cursor e o "{{" digitado ficava solto.
            if (showSuggestions) {
              replaceTargetRef.current = null;
              setShowSuggestions(false);
            }
            isSelectingRef.current = true;
            setSelectingVisuals(true);
            clearHoverTimeout();
            setHoveredToken(null);
          }}
          onFocus={() => {
            isSelectingRef.current = false;
            setSelectingVisuals(false);
            setHoveredToken(null);
            if (inputRef.current) inputRef.current.style.zIndex = '30';
            syncScrollSoon();
          }}
          // Ao perder o foco o Chromium volta a rolagem do input pro início.
          onBlur={syncScrollSoon}
          onKeyUp={e => {
            if (e.key === 'Escape') setEditingToken(null);
            syncScrollSoon();
          }}
          autoComplete="off"
          spellCheck={false}
          className={`url-var-input relative z-[30] h-full w-full border-none bg-transparent px-0 font-mono text-[12px] tracking-normal text-transparent caret-pm-text-muted outline-none ${
            editingToken ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        />
      </div>

      {/* ── Suggestions Dropdown ──────────────────────────────────────────── */}
      {showSuggestions &&
        createPortal(
          <div
            ref={suggestionsRef}
            style={{ left: suggestionsCoords.x, top: suggestionsCoords.y }}
            className="fixed z-[99999] flex max-h-[320px] w-[400px] flex-col overflow-hidden rounded-lg border border-pm-border bg-pm-surface font-sans shadow-[0_12px_36px_rgba(0,0,0,0.55)] animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-pm-border bg-pm-hover/60 px-3 py-2">
              <span className="text-[11px] text-pm-text-muted">Variables</span>
              <span className="text-[11px] font-bold text-[#3c89e0]">
                {activeEnv?.name ?? 'No env'}
              </span>
            </div>

            <div className="shrink-0 border-b border-pm-border p-2">
              <input
                ref={suggestionSearchRef}
                type="text"
                value={suggestionQuery}
                placeholder="Search variable..."
                onChange={e => {
                  // "token}}" digitado de memória: insere {{token}} — existindo
                  // ou não (sem existir, fica vermelho e o clique cria).
                  const closed = closedVariableName(e.target.value);
                  if (closed) {
                    // Fechou com um "}" só: o segundo ainda está a caminho.
                    const rest = e.target.value.slice(e.target.value.indexOf('}'));
                    swallowBraceUntilRef.current = rest === '}' ? e.timeStamp + 1000 : 0;
                    selectSuggestion(closed);
                    return;
                  }
                  setSuggestionQuery(e.target.value);
                  setSuggestionIndex(0);
                }}
                onKeyDown={handleSuggestionSearchKeyDown}
                className="h-7 w-full rounded-md border border-pm-border bg-pm-hover px-2 font-mono text-[12px] text-pm-text outline-none placeholder:text-pm-text-muted focus:border-[#3c89e0]/50"
              />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {filteredVars.length === 0 && (
                <div className="px-3 py-3 text-center text-[11px] text-pm-text-muted">
                  No variables found.
                </div>
              )}
              {filteredVars.map((v, idx) => (
                <button
                  key={`${v.key}-${idx}`}
                  data-suggestion-index={idx}
                  onClick={() => selectSuggestion(v.key)}
                  onPointerMove={() => setSuggestionIndex(idx)}
                  className={`flex w-full cursor-pointer items-center gap-[10px] border-b border-pm-border px-3 py-[9px] text-left border-none transition-colors ${
                    idx === suggestionIndex ? 'bg-[rgba(60,137,224,0.08)]' : 'bg-transparent'
                  }`}
                >
                  {v.dynamic ? (
                    <span
                      title="Dynamic variable — a new value on each send"
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border border-[rgba(198,120,221,0.3)] bg-[rgba(198,120,221,0.12)] text-[10px] font-extrabold text-[#c678dd]"
                    >
                      D
                    </span>
                  ) : (
                    <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border border-[rgba(76,175,80,0.3)] bg-[rgba(76,139,175,0.12)] text-[10px] font-extrabold text-[#4caf70]">
                      E
                    </span>
                  )}

                  <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12px] text-pm-text">
                    {v.key}
                  </span>

                  <span
                    className={`max-w-[110px] overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[11px] font-semibold ${
                      v.value && !v.dynamic ? 'text-[rgb(60,137,224)]' : 'text-pm-text-muted'
                    }`}
                  >
                    {v.value || 'no value'}
                  </span>
                </button>
              ))}
              {createName && (
                <CreateVariableOption
                  name={createName}
                  environmentName={activeEnv?.name ?? ''}
                  index={filteredVars.length}
                  active={suggestionIndex === filteredVars.length}
                  onSelect={() => createVariableAndInsert(createName)}
                  onHover={() => setSuggestionIndex(filteredVars.length)}
                />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3 border-t border-pm-border bg-pm-hover/40 px-3 py-1.5">
              <span className="text-[10px] text-pm-text-muted">↑↓ navigate</span>
              <span className="text-[10px] text-pm-text-muted">↵ select</span>
            </div>
          </div>,
          document.body
        )}

      {/* ── Tooltip ──────────────────────────────────────────── */}
      {hoveredToken &&
        !editingToken &&
        createPortal(
          <div
            style={{ left: popoverCoords.x, top: popoverCoords.y }}
            className="fixed z-[100000] w-fit min-w-[280px] max-w-[90vw] overflow-hidden rounded-lg border border-pm-border bg-pm-surface font-sans shadow-[0_12px_36px_rgba(0,0,0,0.6)] animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex items-center justify-between gap-4 border-b border-pm-border bg-pm-hover/60 px-3 py-2">
              <div className="flex items-center gap-[6px]">
                <span
                  className={`flex h-[18px] w-[18px] items-center justify-center rounded text-[10px] font-extrabold ${
                    hoveredToken.type === 'env'
                      ? 'border border-[rgba(76,175,80,0.3)] bg-[rgba(76,175,80,0.12)] text-[#4caf70]'
                      : 'border border-[rgba(209,154,102,0.3)] bg-[rgba(209,154,102,0.12)] text-[#d19a66]'
                  }`}
                >
                  {hoveredToken.type === 'env' ? 'E' : 'P'}
                </span>

                <span className="text-[11px] text-pm-text-muted">
                  {hoveredToken.type === 'env' ? 'Environment' : 'Path param'}
                </span>
              </div>
            </div>

            <div
              className={`break-all px-3 py-[7px] font-mono text-[12px] leading-[1.5] ${
                hoveredToken.found ? 'text-pm-text' : 'text-[#e06c75]'
              }`}
            >
              {hoveredToken.value || <span className="italic text-pm-text-muted">No value</span>}
            </div>

            {hoveredToken.type === 'env' && activeValues.filter(v => v.key === hoveredToken.key).length > 1 && (
              <div className="border-t border-pm-border px-3 py-[6px] text-[10px] text-amber-400/80">
                {activeValues.filter(v => v.key === hoveredToken.key).length} variables named &ldquo;{hoveredToken.key}&rdquo; — Ctrl+Click to choose which one
              </div>
            )}
          </div>,
          document.body
        )}

      {/* ── Token Quick Editor Modal ──────────────────────────────────────────── */}
      {editingToken &&
        createPortal(
          <div
            ref={editModalRef}
            style={{ left: editCoords.x, top: editCoords.y }}
            className="fixed z-[100000] w-fit min-w-[300px] max-w-[90vw] overflow-hidden rounded-lg border border-pm-border bg-pm-surface font-sans shadow-[0_12px_36px_rgba(0,0,0,0.6)] animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between gap-4 border-b border-pm-border bg-pm-hover/60 px-3 py-2.5">
              <div className="flex items-center gap-2 whitespace-nowrap">
                <span
                  className={`flex h-[18px] w-[18px] items-center justify-center rounded text-[10px] font-extrabold ${
                    editingToken.type === 'env'
                      ? 'border border-[rgba(76,175,80,0.3)] bg-[rgba(76,175,80,0.12)] text-[#4caf70]'
                      : 'border border-[rgba(209,154,102,0.3)] bg-[rgba(209,154,102,0.12)] text-[#d19a66]'
                  }`}
                >
                  {editingToken.type === 'env' ? 'E' : 'P'}
                </span>
                <span className="text-[11px] text-pm-text-muted">
                  {editingToken.type === 'env' ? 'Environment' : 'Path param'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate whitespace-nowrap font-mono text-[11px] font-bold text-pm-text">
                  {editingToken.type === 'env' ? editingToken.key : `:${editingToken.key}`}
                </span>

                {/* Mesmo botão do popover do body (HttpBodyEditor): copia o
                    NOME da variável, que é o que se cola num script ou numa
                    outra request. O valor tem o seu próprio botão abaixo. */}
                <button
                  type="button"
                  onClick={handleCopyKey}
                  title={copiedKey ? 'Copied!' : 'Copy variable name'}
                  className="shrink-0 p-1 rounded text-pm-text-muted hover:text-blue-400 hover:bg-pm-surface transition-colors cursor-pointer"
                >
                  {copiedKey ? (
                    <Check size={11} className="text-green-400" />
                  ) : (
                    <Copy size={11} />
                  )}
                </button>

                {/* Mesmo botão do popover do body — ver HttpBodyEditor. */}
                <button
                  type="button"
                  onClick={switchToVariableList}
                  title="Switch to the variable list — picking one replaces this token"
                  className="shrink-0 p-1 rounded text-pm-text-muted hover:text-blue-400 hover:bg-pm-surface transition-colors cursor-pointer"
                >
                  <List size={11} />
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 p-3">
            {editingDisabled && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
                <span>Disabled in {activeEnv?.name} — not sent</span>
                <button
                  type="button"
                  onClick={enableEditingVariable}
                  className="shrink-0 rounded px-1.5 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  Enable
                </button>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <div className="group/valuefield inline-grid flex-1 min-w-0 grid-cols-1 items-center">
                <span className="col-start-1 row-start-1 h-[32px] w-[290px] overflow-hidden whitespace-nowrap px-2.5 opacity-0 font-mono text-[12px]">
                  {tempVarValue || ' '}
                </span>

                <input
                  type={editingIsSecret && !revealedEditing ? 'password' : 'text'}
                  value={tempVarValue}
                  autoFocus
                  readOnly={editingDisabled}
                  title={editingDisabled ? 'Enable the variable to edit its value' : undefined}
                  onChange={e => {
                    const next = e.target.value;
                    setTempVarValue(next);
                    markEditIfNeeded(next);
                    scheduleCommit(next);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      flushPendingCommit();
                      setEditingToken(null);
                    }
                    if (e.key === 'Escape') {
                      cancelPendingCommit();
                      if (sessionOpenValueRef.current !== tempVarValue) {
                        commitEditingValue(sessionOpenValueRef.current);
                        if (envCleanAtOpenRef.current && activeEnv) markEnvironmentSynced(activeEnv.id);
                      }
                      setEditingToken(null);
                    }
                  }}
                  className={`col-start-1 row-start-1 z-30 h-[32px] w-full rounded-md border border-pm-border bg-pm-hover px-2.5 font-mono text-[12px] text-pm-text caret-pm-text-muted outline-none transition-colors focus:border-[#3c89e0]/50 focus:bg-pm-hover ${
                    editingIsSecret ? (tempVarValue ? 'pr-14' : 'pr-7') : tempVarValue ? 'pr-7' : ''
                  }`}
                  onFocus={() => {
                    isSelectingRef.current = false;
                    setSelectingVisuals(false);
                    setHoveredToken(null);
                    if (inputRef.current) inputRef.current.style.zIndex = '30';
                  }}
                />

                {editingIsSecret && (
                  <button
                    type="button"
                    onClick={() => setRevealedEditing(v => !v)}
                    title={revealedEditing ? 'Hide value' : 'Reveal value'}
                    className={`col-start-1 row-start-1 z-40 h-[18px] w-[18px] shrink-0 justify-self-end rounded text-pm-text-muted transition-colors hover:text-pm-text hover:bg-pm-row-active cursor-pointer flex items-center justify-center ${
                      tempVarValue && !editingDisabled ? 'mr-[30px]' : 'mr-1.5'
                    }`}
                  >
                    {revealedEditing ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                )}

                {tempVarValue && !editingDisabled && (
                  <button
                    type="button"
                    onClick={() => {
                      cancelPendingCommit();
                      markEditIfNeeded('');
                      setTempVarValue('');
                      commitEditingValue('');
                    }}
                    title="Clear value"
                    className="col-start-1 row-start-1 z-40 mr-1.5 h-[18px] w-[18px] shrink-0 justify-self-end rounded text-pm-text-muted opacity-0 transition-opacity hover:text-pm-text hover:bg-pm-row-active cursor-pointer group-hover/valuefield:opacity-100 flex items-center justify-center"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleCopyCurrent}
                title={copiedCurrent ? 'Copied!' : 'Copy value'}
                className="shrink-0 p-1.5 rounded text-pm-text-muted hover:text-blue-400 hover:bg-pm-hover transition-colors cursor-pointer"
              >
                {copiedCurrent ? (
                  <Check size={12} className="text-green-400" />
                ) : (
                  <Copy size={12} />
                )}
              </button>
            </div>

            {/* ── Toggle discreto de histórico (últimas 5 atualizações) ─────────── */}
            {tokenHistoryList.length > 0 && (
              <div className="flex flex-col">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowHistory(v => !v)}
                    className="flex items-center gap-1 px-1 py-0.5 -ml-1 rounded text-[10px] text-pm-text-muted hover:text-pm-text-secondary transition-colors cursor-pointer"
                  >
                    <History size={10} className={hasChangedToken ? 'text-amber-500/70' : ''} />
                    <span>{showHistory ? 'Hide history' : `Show history (${tokenHistoryList.length})`}</span>
                    {hasChangedToken && !showHistory && (
                      <span className="w-1 h-1 rounded-full bg-amber-500 ml-0.5" />
                    )}
                  </button>

                  {/* Limpar tudo só aparece com o histórico aberto: fechado,
                      o clique erraria o alvo (o botão de expandir é logo ao
                      lado) e apagaria sem o usuário ver o que perdeu. */}
                  {showHistory && canEditHistory && (confirmClearHistory ? (
                    <span className="flex items-center gap-1 text-[10px] text-pm-text-muted">
                      Clear all?
                      <button
                        type="button"
                        onClick={handleClearHistory}
                        className="rounded bg-rose-500/80 px-1.5 py-0.5 font-semibold text-white hover:bg-rose-500 cursor-pointer"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearHistory(false)}
                        className="rounded px-1.5 py-0.5 hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(true)}
                      title="Clear this variable's whole history"
                      className="flex items-center gap-1 px-1 py-0.5 rounded text-[10px] text-pm-text-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 size={10} />
                      Clear all
                    </button>
                  ))}
                </div>

                <div
                  className={`grid transition-all duration-200 ease-out ${
                    showHistory ? 'grid-rows-[1fr] opacity-100 mt-1.5' : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden flex flex-col gap-1">
                    {tokenHistoryList.map((histValue, index) => {
                      const isDifferentFromCurrent = histValue !== tempVarValue;
                      return (
                        <div
                          key={index}
                          className="flex items-center gap-1.5 h-[28px] px-2.5 rounded-md bg-pm-hover/60 border border-pm-border"
                        >
                          <span
                            className={`min-w-0 flex-1 truncate font-mono text-[11px] ${
                              index === 0 && isDifferentFromCurrent ? 'text-amber-400/90' : 'text-pm-text-muted'
                            }`}
                            title={editingIsSecret && !revealedEditing ? undefined : histValue}
                          >
                            {editingIsSecret && !revealedEditing
                              ? (histValue ? '••••••••' : <i className="not-italic text-pm-text-muted font-sans">empty</i>)
                              : (histValue || <i className="not-italic text-pm-text-muted font-sans">empty</i>)}
                          </span>

                          <button
                            type="button"
                            onClick={() => handleCopyHistoryValue(histValue, index)}
                            title={copiedHistoryIndex === index ? 'Copied!' : 'Copy value'}
                            className="shrink-0 p-1 rounded text-pm-text-muted hover:text-blue-400 hover:bg-pm-hover transition-colors cursor-pointer"
                          >
                            {copiedHistoryIndex === index ? (
                              <Check size={11} className="text-green-400" />
                            ) : (
                              <Copy size={11} />
                            )}
                          </button>

                          {isDifferentFromCurrent && !editingDisabled && (
                            <button
                              type="button"
                              onClick={() => handleRestoreHistoryValue(histValue)}
                              title="Restore this value"
                              className="shrink-0 p-1 rounded text-pm-text-muted hover:text-amber-400 hover:bg-pm-hover transition-colors cursor-pointer"
                            >
                              <RotateCcw size={11} />
                            </button>
                          )}

                          {canEditHistory && (
                            <button
                              type="button"
                              onClick={() => handleRemoveHistoryValue(histValue)}
                              title="Remove from history"
                              className="shrink-0 p-1 rounded text-pm-text-muted hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
          </div>,
          document.body
        )}

      {/* ── Lista de duplicatas — componente à parte, só abre com Ctrl/Cmd+Click ── */}
      {duplicatePickerKey && duplicatePickerEntries.length > 0 && (
        <DuplicateVariablePicker
          // Mesmo motivo do HttpBodyEditor.tsx: força remontar ao trocar de
          // variável sem fechar antes, senão busca/destaque ficam da anterior.
          key={duplicatePickerKey}
          variableKey={duplicatePickerKey}
          x={duplicatePickerCoords.x}
          y={duplicatePickerCoords.y}
          entries={duplicatePickerEntries}
          selectedIndex={duplicatePickerSelectedIndex}
          onSelect={index => handleSelectDuplicate(duplicatePickerKey, index)}
          onClose={() => setDuplicatePickerKey(null)}
        />
      )}
    </>
  );
};

