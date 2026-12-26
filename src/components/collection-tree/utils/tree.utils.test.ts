import { describe, it, expect } from 'vitest';
import {
  itemPathText,
  setDescription,
  setRequestScript,
  setRequestUrl,
  moveNode,
  pasteNodesBeside,
  projectSiblingDrop,
  toggleStarNode,
  stripStarredFlags,
  collectStarMarks,
  applyStarMarks,
  duplicateNode,
  moveUp,
  moveDown,
  moveToFirst,
  moveToLast,
  moveOut,
  canMoveUp,
  canMoveDown,
  canMoveOut,
  findRequestsByName,
  partitionExisting,
  stripNumberPrefix,
  numberWidth,
  numberFolderChildren,
  restoreNames,
  filterTreeByChanged,
} from './tree.utils';
import type { CollectionItem } from '@/app/types/CollectionItem';

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;

const find = (items: CollectionItem[], id: string): CollectionItem | undefined => {
  for (const i of items) {
    if (i.id === id) return i;
    const deep = i.item && find(i.item, id);
    if (deep) return deep;
  }
};

const parentOf = (
  items: CollectionItem[],
  id: string,
  parent: CollectionItem | null = null
): CollectionItem | null | undefined => {
  for (const i of items) {
    if (i.id === id) return parent;
    if (i.item) {
      const found = parentOf(i.item, id, i);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const names = (items: CollectionItem[] | undefined) => (items ?? []).map(i => i.name);

describe('moveNode', () => {
  // ColA > X > Y > Z, e ColB solta na raiz.
  const tree = () => [folder('ColA', [folder('X', [folder('Y', [folder('Z')])])]), folder('ColB')];

  it('move uma pasta para dentro de outra', () => {
    const next = moveNode(tree(), 'Y', 'ColB', 'inside');
    expect(parentOf(next, 'Y')?.id).toBe('ColB');
    expect(find(next, 'X')!.item).toHaveLength(0);
  });

  it('move a subárvore junto', () => {
    const next = moveNode(tree(), 'Y', 'ColB', 'inside');
    expect(find(next, 'Z')).toBeDefined();
    expect(parentOf(next, 'Z')?.id).toBe('Y');
  });

  it('reordena irmãos na raiz', () => {
    expect(names(moveNode(tree(), 'ColB', 'ColA', 'before'))).toEqual(['ColB', 'ColA']);
  });

  // Mover uma pasta pra dentro do próprio filho a desconectaria da árvore.
  it('recusa criar ciclo', () => {
    const original = tree();
    expect(moveNode(original, 'X', 'Z', 'inside')).toBe(original);
  });

  it('ignora id inexistente', () => {
    const original = tree();
    expect(moveNode(original, 'naoExiste', 'ColB', 'inside')).toBe(original);
  });
});

describe('pasteNodesBeside', () => {
  const req = (id: string): CollectionItem =>
    ({ id, name: id, type: 'request', method: 'GET' }) as CollectionItem;

  it('insere antes do alvo', () => {
    const items = [folder('Col', [req('a'), req('b'), req('c')])];
    const next = pasteNodesBeside(items, 'b', [req('novo')], 'before');
    expect(names(next[0].item)).toEqual(['a', 'novo', 'b', 'c']);
  });

  it('insere depois do alvo', () => {
    const items = [folder('Col', [req('a'), req('b'), req('c')])];
    const next = pasteNodesBeside(items, 'b', [req('novo')], 'after');
    expect(names(next[0].item)).toEqual(['a', 'b', 'novo', 'c']);
  });

  it('insere vários nós de uma vez, na ordem dada', () => {
    const items = [folder('Col', [req('a'), req('b')])];
    const next = pasteNodesBeside(items, 'a', [req('x'), req('y')], 'after');
    expect(names(next[0].item)).toEqual(['a', 'x', 'y', 'b']);
  });

  it('acha o alvo dentro de uma subpasta', () => {
    const items = [folder('F', [req('a'), req('b')])];
    const next = pasteNodesBeside(items, 'a', [req('novo')], 'after');
    expect(names(find(next, 'F')!.item)).toEqual(['a', 'novo', 'b']);
  });

  it('não altera a árvore quando o alvo não existe', () => {
    const original = [req('a'), req('b')];
    expect(pasteNodesBeside(original, 'naoExiste', [req('novo')], 'after')).toEqual(original);
  });
});

// Converte a posição horizontal do ponteiro em "de quem vou virar irmão".
// É o que permite tirar uma pasta de dentro de outra arrastando pra esquerda.
describe('projectSiblingDrop', () => {
  // Linhas visíveis de ColA > X > Y, com ColB logo depois na raiz.
  const rows = [
    { id: 'ColA', depth: 0 },
    { id: 'X', depth: 1 },
    { id: 'Y', depth: 2 },
    { id: 'ColB', depth: 0 },
  ];
  const belowY = 2;

  it('sem puxar, vira irmão da linha de cima', () => {
    expect(projectSiblingDrop(rows, belowY, 0)).toEqual({ targetId: 'Y', depth: 2 });
  });

  it('cada nível puxado sobe um ancestral', () => {
    expect(projectSiblingDrop(rows, belowY, 1)).toEqual({ targetId: 'X', depth: 1 });
    expect(projectSiblingDrop(rows, belowY, 2)).toEqual({ targetId: 'ColA', depth: 0 });
  });

  it('satura na raiz em vez de passar do limite', () => {
    expect(projectSiblingDrop(rows, belowY, 9)).toEqual({ targetId: 'ColA', depth: 0 });
  });

  // Com irmãos ainda abaixo, subir faria o item pular na frente deles — e o
  // traço na tela estaria mentindo sobre onde ele vai parar.
  it('não sobe além do nível da linha seguinte', () => {
    const comIrmao = [
      { id: 'ColA', depth: 0 },
      { id: 'X', depth: 1 },
      { id: 'Y', depth: 2 },
      { id: 'W', depth: 1 },
    ];
    expect(projectSiblingDrop(comIrmao, 2, 9).depth).toBe(1);
  });
});

describe('toggleStarNode', () => {
  const tree = () => [folder('Col', [folder('A'), folder('B'), folder('C')])];

  // Como a 1.27 e as anteriores deixavam: no topo, com o lugar de volta.
  const antigo = () => [folder('Col', [{ ...folder('C'), starred: true, starredAfterId: 'B' }, folder('A'), folder('B')])];

  it('favoritar não muda a ordem: ela é a do time', () => {
    const next = toggleStarNode(tree(), 'C');
    expect(names(find(next, 'Col')!.item)).toEqual(['A', 'B', 'C']);
    expect(find(next, 'C')!.starred).toBe(true);
    expect(find(next, 'C')!.starredAfterId).toBeUndefined();
  });

  it('desfavoritar um que tinha ido pro topo devolve à posição original', () => {
    const next = toggleStarNode(antigo(), 'C');
    expect(names(find(next, 'Col')!.item)).toEqual(['A', 'B', 'C']);
    expect(find(next, 'C')!.starred).toBeFalsy();
    expect(find(next, 'C')!.starredAfterId).toBeUndefined();
  });

  it('quem já era o primeiro continua no lugar ao desfavoritar', () => {
    const next = toggleStarNode([folder('Col', [{ ...folder('A'), starred: true, starredAfterId: null }, folder('B'), folder('C')])], 'A');
    expect(names(find(next, 'Col')!.item)).toEqual(['A', 'B', 'C']);
  });

  // Sem a âncora, desfavoritar teleportaria a pasta pra um lugar que o
  // usuário já abandonou de propósito.
  it('arrastar esquece a âncora', () => {
    const arrastado = moveNode(antigo(), 'C', 'A', 'after');
    expect(find(arrastado, 'C')!.starredAfterId).toBeUndefined();
    expect(names(find(toggleStarNode(arrastado, 'C'), 'Col')!.item)).toEqual(['A', 'C', 'B']);
  });
});

// A estrela é preferência pessoal: não sobe pro GitHub, e o pull não pode
// apagá-la.
describe('marcas de favorito são locais', () => {
  const comEstrela = () => [folder('Col', [{ ...folder('B'), starred: true, starredAfterId: 'A' }, folder('A')])];

  it('o que vai pro GitHub não leva marca nenhuma', () => {
    const enviado = comEstrela().map(stripStarredFlags);
    const texto = JSON.stringify(enviado);
    expect(texto).not.toContain('starred');
    expect(texto).not.toContain('starredAfterId');
  });

  it('o resto do conteúdo é preservado', () => {
    expect(names(stripStarredFlags(comEstrela()[0]).item)).toEqual(['B', 'A']);
  });

  it('favorito sem âncora continua no lugar depois do pull, e ao desfavoritar', () => {
    const local = toggleStarNode([folder('Col', [folder('A'), folder('B')])], 'B');
    const merged = applyStarMarks(local.map(stripStarredFlags), collectStarMarks(local));
    expect(find(merged, 'B')!.starred).toBe(true);
    expect(names(find(toggleStarNode(merged, 'B'), 'Col')!.item)).toEqual(['A', 'B']);
  });

  it('o pull recoloca as marcas locais', () => {
    const local = comEstrela();
    const doGitHub = local.map(stripStarredFlags);
    const merged = applyStarMarks(doGitHub, collectStarMarks(local));
    expect(find(merged, 'B')!.starred).toBe(true);
    expect(find(merged, 'B')!.starredAfterId).toBe('A');
  });
});

describe('duplicateNode', () => {
  const named = (id: string, name: string, children?: CollectionItem[]): CollectionItem =>
    ({ id, name, type: children ? 'folder' : 'request', ...(children ? { item: children } : {}) }) as CollectionItem;

  const names = (items: CollectionItem[] | undefined) => (items ?? []).map(i => i.name);
  const allIds = (items: CollectionItem[]): string[] =>
    items.flatMap(i => [i.id, ...allIds(i.item ?? [])]);

  it('insere a cópia logo depois do original', () => {
    const result = duplicateNode([named('a', 'Pagamentos'), named('b', 'Reservas')], 'a');
    expect(names(result)).toEqual(['Pagamentos', 'Pagamentos', 'Reservas']);
  });

  // O nome sai idêntico, sem sufixo nenhum — "(Copy)" só sujava a leitura
  // num fluxo, onde o nome da request é o passo ("1 - Gerar token"). Quem
  // quer distinguir as duas usa o rename (F2).
  it('a cópia mantém o nome do original, inclusive nos filhos', () => {
    const tree = [named('f', 'Fluxo', [named('r1', '1 - Gerar token'), named('r2', '2 - Checkout')])];
    const copy = duplicateNode(tree, 'f')[1];
    expect(copy.name).toBe('Fluxo');
    expect(names(copy.item)).toEqual(['1 - Gerar token', '2 - Checkout']);
  });

  it('mantém os nomes também em subpastas', () => {
    const tree = [named('f', 'Fluxo', [named('sub', 'Auth', [named('r', 'Token')])])];
    const copy = duplicateNode(tree, 'f')[1];
    expect(copy.item![0].name).toBe('Auth');
    expect(copy.item![0].item![0].name).toBe('Token');
  });

  // Id repetido faz findNodeById devolver o primeiro, e editar a cópia
  // passaria a editar o original.
  it('troca todos os ids da subárvore', () => {
    const tree = [named('f', 'Fluxo', [named('r1', 'A'), named('r2', 'B')])];
    const result = duplicateNode(tree, 'f');
    const ids = allIds(result);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('duplica um nó aninhado sem tocar nos irmãos', () => {
    const tree = [named('f', 'Fluxo', [named('r1', 'A'), named('r2', 'B')])];
    const result = duplicateNode(tree, 'r1');
    expect(names(result[0].item)).toEqual(['A', 'A', 'B']);
  });

  it('id inexistente não altera nada', () => {
    const tree = [named('f', 'Fluxo', [named('r1', 'A')])];
    expect(names(duplicateNode(tree, 'zzz'))).toEqual(['Fluxo']);
  });
});

describe('mover pelo menu', () => {
  const node = (id: string, children?: CollectionItem[]): CollectionItem =>
    ({ id, name: id, type: children ? 'folder' : 'request', ...(children ? { item: children } : {}) }) as CollectionItem;

  const ids = (items: CollectionItem[] | undefined) => (items ?? []).map(i => i.id);

  // a[ x, y/, z ], b/ — na raiz só pastas (collections); y é pasta pra poder sair de a.
  const tree = () => [node('a', [node('x'), node('y', []), node('z')]), node('b', [])];

  describe('moveUp', () => {
    it('troca com o irmão de cima', () => {
      expect(ids(moveUp(tree(), 'y')[0].item)).toEqual(['y', 'x', 'z']);
    });

    it('não faz nada no primeiro', () => {
      const before = tree();
      expect(ids(moveUp(before, 'x')[0].item)).toEqual(['x', 'y', 'z']);
    });

    it('funciona na raiz', () => {
      expect(ids(moveUp(tree(), 'b'))).toEqual(['b', 'a']);
    });

    it('não tira o nó da pasta', () => {
      expect(ids(moveUp(tree(), 'y'))).toEqual(['a', 'b']);
    });
  });

  describe('moveDown', () => {
    it('troca com o irmão de baixo', () => {
      expect(ids(moveDown(tree(), 'y')[0].item)).toEqual(['x', 'z', 'y']);
    });

    it('não faz nada no último', () => {
      expect(ids(moveDown(tree(), 'z')[0].item)).toEqual(['x', 'y', 'z']);
    });
  });

  describe('moveToFirst', () => {
    it('pula direto pra primeira posição', () => {
      expect(ids(moveToFirst(tree(), 'z')[0].item)).toEqual(['z', 'x', 'y'])
    })

    it('não faz nada em quem já é o primeiro', () => {
      const before = tree()
      expect(moveToFirst(before, 'x')).toBe(before)
    })

    it('funciona na raiz', () => {
      expect(ids(moveToFirst(tree(), 'b'))).toEqual(['b', 'a'])
    })

    it('não tira o nó da pasta', () => {
      expect(ids(moveToFirst(tree(), 'z'))).toEqual(['a', 'b'])
    })

    it('id inexistente não altera nada', () => {
      const before = tree()
      expect(moveToFirst(before, 'zzz')).toBe(before)
    })
  })

  describe('moveToLast', () => {
    it('pula direto pra última posição', () => {
      expect(ids(moveToLast(tree(), 'x')[0].item)).toEqual(['y', 'z', 'x'])
    })

    it('não faz nada em quem já é o último', () => {
      const before = tree()
      expect(moveToLast(before, 'z')).toBe(before)
    })

    it('funciona na raiz', () => {
      expect(ids(moveToLast(tree(), 'a'))).toEqual(['b', 'a'])
    })

    it('não tira o nó da pasta', () => {
      expect(ids(moveToLast(tree(), 'x'))).toEqual(['a', 'b'])
    })

    it('id inexistente não altera nada', () => {
      const before = tree()
      expect(moveToLast(before, 'zzz')).toBe(before)
    })
  })

  describe('moveOut', () => {
    // Depois da pasta, não antes: ele veio de dentro dela.
    it('tira da pasta e põe logo depois dela', () => {
      expect(ids(moveOut(tree(), 'y'))).toEqual(['a', 'y', 'b']);
    });

    it('o nó sai mesmo da pasta', () => {
      expect(ids(moveOut(tree(), 'y')[0].item)).toEqual(['x', 'z']);
    });

    it('não faz nada em quem já está na raiz', () => {
      const before = tree();
      expect(moveOut(before, 'a')).toBe(before);
    });

    it('sobe só um nível por vez', () => {
      const deep = [node('a', [node('f', [node('x')])])];
      const result = moveOut(deep, 'x');
      expect(ids(result[0].item)).toEqual(['f', 'x']);
      expect(ids(result)).toEqual(['a']);
    });

    it('leva os filhos junto', () => {
      const deep = [node('a', [node('f', [node('x'), node('y')])])];
      const result = moveOut(deep, 'f');
      // `f` saiu de `a` e foi pra raiz, logo depois dela.
      expect(ids(result)).toEqual(['a', 'f']);
      expect(ids(result.find(i => i.id === 'f')?.item)).toEqual(['x', 'y']);
    });
  });

  describe('o que o menu habilita', () => {
    it('primeiro não sobe, último não desce', () => {
      expect(canMoveUp(tree(), 'x')).toBe(false);
      expect(canMoveDown(tree(), 'z')).toBe(false);
      expect(canMoveUp(tree(), 'y')).toBe(true);
      expect(canMoveDown(tree(), 'y')).toBe(true);
    });

    it('quem está na raiz não tem de onde sair', () => {
      expect(canMoveOut(tree(), 'a')).toBe(false);
      expect(canMoveOut(tree(), 'y')).toBe(true);
    });

    it('id inexistente não habilita nada', () => {
      expect(canMoveUp(tree(), 'zzz')).toBe(false);
      expect(canMoveDown(tree(), 'zzz')).toBe(false);
      expect(canMoveOut(tree(), 'zzz')).toBe(false);
    });
  });
});

describe('findRequestsByName', () => {
  const req = (id: string, name: string): CollectionItem =>
    ({ id, name, type: 'request', method: 'GET' }) as CollectionItem;
  const dir = (id: string, name: string, children: CollectionItem[]): CollectionItem =>
    ({ id, name, type: 'folder', item: children }) as CollectionItem;

  const tree = [
    dir('c1', 'Portal APIs', [
      dir('f1', 'Flow Tests', [req('r1', 'Quote By Number'), req('r2', 'Order')]),
    ]),
    dir('c2', 'Portal B2B', [
      dir('f2', 'Flow Tests', [req('r3', 'Quote By Number')]),
    ]),
    req('r4', 'Quote By Number'),
  ];

  it('acha as homônimas em outras collections', () => {
    expect(findRequestsByName(tree, 'Quote By Number', 'r1').map(m => m.id)).toEqual(['r3', 'r4']);
  });

  it('exclui a própria request', () => {
    expect(findRequestsByName(tree, 'Quote By Number', 'r1').map(m => m.id)).not.toContain('r1');
  });

  it('devolve o caminho, pra confirmação mostrar onde', () => {
    const match = findRequestsByName(tree, 'Quote By Number', 'r1')[0];
    expect(match.path).toEqual(['Portal B2B', 'Flow Tests']);
  });

  // Falso positivo aqui SOBRESCREVE uma request que ninguém mandou mexer.
  describe('comparação exata', () => {
    it('não ignora maiúsculas', () => {
      expect(findRequestsByName([req('a', 'quote by number')], 'Quote By Number', 'x')).toEqual([]);
    });

    it('não apara espaços', () => {
      expect(findRequestsByName([req('a', 'Quote By Number ')], 'Quote By Number', 'x')).toEqual([]);
    });
  });

  it('não casa pasta com o mesmo nome', () => {
    const comPasta = [dir('f', 'Quote By Number', [req('r', 'outro')])];
    expect(findRequestsByName(comPasta, 'Quote By Number', 'x')).toEqual([]);
  });

  it('nome vazio não casa nada', () => {
    expect(findRequestsByName(tree, '', 'x')).toEqual([]);
  });

  it('sem homônima devolve vazio', () => {
    expect(findRequestsByName(tree, 'Order', 'r2')).toEqual([]);
  });
});

describe('partitionExisting', () => {
  // Gravar uma aba é achar o nó pelo id e trocá-lo. Id que não está na árvore
  // faz a gravação virar no-op silencioso — e antes disto quem chamava
  // limpava o "não salvo" e apagava o rascunho assim mesmo, perdendo a edição.
  const arvore: CollectionItem[] = [
    { id: 'c1', name: 'Coleção', type: 'folder', item: [
      { id: 'f1', name: 'Pasta', type: 'folder', item: [
        { id: 'r1', name: 'Request', type: 'request' },
      ] },
      { id: 'r2', name: 'Solta', type: 'request' },
    ] },
  ]

  it('acha id em qualquer profundidade', () => {
    expect(partitionExisting(arvore, ['r1', 'r2', 'f1', 'c1'])).toEqual({
      present: ['r1', 'r2', 'f1', 'c1'],
      missing: [],
    })
  })

  it('separa o que não existe', () => {
    expect(partitionExisting(arvore, ['r1', 'fantasma'])).toEqual({
      present: ['r1'],
      missing: ['fantasma'],
    })
  })

  // É o caso da sessão restaurada de outro workspace: nenhum id bate.
  it('árvore de outro workspace: tudo ausente', () => {
    expect(partitionExisting(arvore, ['x', 'y']).missing).toEqual(['x', 'y'])
  })

  it('árvore vazia', () => {
    expect(partitionExisting([], ['r1'])).toEqual({ present: [], missing: ['r1'] })
  })

  it('sem ids a verificar', () => {
    expect(partitionExisting(arvore, [])).toEqual({ present: [], missing: [] })
  })

  it('preserva a ordem recebida', () => {
    expect(partitionExisting(arvore, ['r2', 'r1']).present).toEqual(['r2', 'r1'])
  })
})

describe('stripNumberPrefix', () => {
  // Sem isto, renumerar duas vezes empilha: "01 - 01 - Booking Flow".
  it('tira o prefixo que a própria numeração escreve', () => {
    expect(stripNumberPrefix('01 - Booking Flow')).toBe('Booking Flow')
  })

  it('tira também o digitado à mão, sem espaços', () => {
    expect(stripNumberPrefix('3-Consultar histórico')).toBe('Consultar histórico')
  })

  it('não mexe em nome sem prefixo', () => {
    expect(stripNumberPrefix('Booking Flow | 1 ADT')).toBe('Booking Flow | 1 ADT')
  })

  // Hífen no meio do nome não é prefixo.
  it('só no começo', () => {
    expect(stripNumberPrefix('Flow 2 - com infant')).toBe('Flow 2 - com infant')
  })
})

describe('numberWidth', () => {
  it('dois dígitos por padrão', () => {
    expect(numberWidth(3)).toBe(2)
    expect(numberWidth(99)).toBe(2)
  })

  it('alarga quando a pasta exige', () => {
    expect(numberWidth(100)).toBe(3)
  })
})

describe('numberFolderChildren', () => {
  const pasta = (children: CollectionItem[]): CollectionItem[] => [
    { id: 'c1', name: 'Coleção', type: 'folder', item: [
      { id: 'f1', name: 'Flows', type: 'folder', item: children },
      { id: 'outro', name: 'Fora', type: 'request' },
    ] } as CollectionItem,
  ]

  const nomes = (items: CollectionItem[]) =>
    (items[0].item![0].item ?? []).map(c => c.name)

  it('numera na ordem da árvore', () => {
    const { items } = numberFolderChildren(
      pasta([
        { id: 'a', name: 'Criação de reserva 1 ADT', type: 'folder' } as CollectionItem,
        { id: 'b', name: 'Consultar histórico', type: 'folder' } as CollectionItem,
      ]),
      'f1'
    )
    expect(nomes(items)).toEqual(['01 - Criação de reserva 1 ADT', '02 - Consultar histórico'])
  })

  it('renumerar de novo não empilha prefixo', () => {
    const uma = numberFolderChildren(
      pasta([
        { id: 'a', name: '05 - Primeiro', type: 'folder' } as CollectionItem,
        { id: 'b', name: '09 - Segundo', type: 'folder' } as CollectionItem,
      ]),
      'f1'
    )
    expect(nomes(uma.items)).toEqual(['01 - Primeiro', '02 - Segundo'])
  })

  it('numera request e pasta igualmente', () => {
    const { items } = numberFolderChildren(
      pasta([
        { id: 'a', name: 'Token', type: 'request' } as CollectionItem,
        { id: 'b', name: 'Fluxo', type: 'folder' } as CollectionItem,
      ]),
      'f1'
    )
    expect(nomes(items)).toEqual(['01 - Token', '02 - Fluxo'])
  })

  // Descer faria cada subpasta recomeçar do 01, renomeando o que não está
  // à vista.
  it('não desce para os netos', () => {
    const { items } = numberFolderChildren(
      pasta([
        { id: 'a', name: 'Pai', type: 'folder', item: [
          { id: 'neto', name: 'Neto', type: 'request' } as CollectionItem,
        ] } as CollectionItem,
      ]),
      'f1'
    )
    expect(items[0].item![0].item![0].item![0].name).toBe('Neto')
  })

  it('não toca em quem está fora da pasta', () => {
    const { items } = numberFolderChildren(
      pasta([{ id: 'a', name: 'X', type: 'folder' } as CollectionItem]),
      'f1'
    )
    expect(items[0].item![1].name).toBe('Fora')
  })

  it('passa de 99 e alarga', () => {
    const muitos = Array.from({ length: 100 }, (_, i) => ({ id: 'i' + i, name: 'Item', type: 'request' }) as CollectionItem)
    const { items } = numberFolderChildren(pasta(muitos), 'f1')
    expect(nomes(items)[0]).toBe('001 - Item')
    expect(nomes(items)[99]).toBe('100 - Item')
  })

  it('pasta vazia não quebra', () => {
    expect(() => numberFolderChildren(pasta([]), 'f1')).not.toThrow()
  })

  it('pasta inexistente devolve a árvore equivalente', () => {
    const { items, previous } = numberFolderChildren(pasta([]), 'fantasma')
    expect(previous).toEqual([])
    expect(items[0].item![1].name).toBe('Fora')
  })

  // Nome que já estava certo não entra no desfazer — senão "undo" mexeria
  // em quem não mudou.
  it('guarda só os nomes que mudaram', () => {
    const { previous } = numberFolderChildren(
      pasta([
        { id: 'a', name: '01 - Primeiro', type: 'folder' } as CollectionItem,
        { id: 'b', name: 'Segundo', type: 'folder' } as CollectionItem,
      ]),
      'f1'
    )
    expect(previous).toEqual([{ id: 'b', name: 'Segundo' }])
  })
})

describe('restoreNames', () => {
  it('devolve os nomes anteriores', () => {
    const antes: CollectionItem[] = [
      { id: 'c1', name: 'C', type: 'folder', item: [
        { id: 'a', name: '01 - X', type: 'request' } as CollectionItem,
      ] } as CollectionItem,
    ]
    const voltou = restoreNames(antes, [{ id: 'a', name: 'X' }])
    expect(voltou[0].item![0].name).toBe('X')
  })

  it('lista vazia devolve a mesma árvore', () => {
    const arvore: CollectionItem[] = [{ id: 'a', name: 'A', type: 'request' } as CollectionItem]
    expect(restoreNames(arvore, [])).toBe(arvore)
  })
})

describe('setDescription', () => {
  const arvore = (): CollectionItem[] => [
    {
      id: 'c',
      name: 'Collection',
      type: 'folder',
      item: [
        { id: 'f', name: 'Pasta', type: 'folder', item: [{ id: 'r', name: 'Req', type: 'request' }] },
        { id: 'r2', name: 'Outra', type: 'request' },
      ],
    } as CollectionItem,
  ]

  const acha = (items: CollectionItem[], id: string): CollectionItem | undefined => {
    for (const i of items) {
      if (i.id === id) return i
      const hit = i.item && acha(i.item, id)
      if (hit) return hit
    }
    return undefined
  }

  it('grava em qualquer nível, inclusive na pasta', () => {
    const out = setDescription(arvore(), 'f', '  Fluxo de reserva em Hold  ')
    expect(acha(out, 'f')!.description).toBe('Fluxo de reserva em Hold')
  })

  it('texto em branco apaga o campo em vez de guardar string vazia', () => {
    const com = setDescription(arvore(), 'r', 'algo')
    const sem = setDescription(com, 'r', '   ')
    expect('description' in acha(sem, 'r')!).toBe(false)
  })

  it('não toca nos irmãos — mesma referência', () => {
    const antes = arvore()
    const depois = setDescription(antes, 'r', 'algo')
    expect(acha(depois, 'r2')).toBe(acha(antes, 'r2'))
  })

  it('gravar o mesmo texto devolve a mesma árvore', () => {
    const com = setDescription(arvore(), 'r', 'algo')
    expect(setDescription(com, 'r', 'algo')).toBe(com)
  })

  it('id que não existe não muda nada', () => {
    const antes = arvore()
    expect(setDescription(antes, 'fantasma', 'x')).toBe(antes)
  })
})

describe('setRequestScript', () => {
  const arvore = (): CollectionItem[] => [
    {
      id: 'c',
      name: 'Collection',
      type: 'folder',
      item: [
        {
          id: 'r',
          name: 'Req',
          type: 'request',
          request: {
            url: '{{baseUrl}}/x',
            urlexport: { host: [], path: [], raw: '{{baseUrl}}/x' },
            headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
            body: '',
            scripts: { preRequest: 'antigo pre', postResponse: 'antigo post' },
          },
        },
        { id: 'f', name: 'Pasta', type: 'folder', item: [] },
      ],
    } as CollectionItem,
  ]

  const acha = (items: CollectionItem[], id: string): CollectionItem | undefined => {
    for (const i of items) {
      if (i.id === id) return i
      const hit = i.item && acha(i.item, id)
      if (hit) return hit
    }
    return undefined
  }

  it('grava a fase pedida', () => {
    const out = setRequestScript(arvore(), 'r', 'preRequest', 'novo pre')
    expect(acha(out, 'r')!.request!.scripts!.preRequest).toBe('novo pre')
  })

  it('não mexe na OUTRA fase', () => {
    const out = setRequestScript(arvore(), 'r', 'preRequest', 'novo pre')
    expect(acha(out, 'r')!.request!.scripts!.postResponse).toBe('antigo post')
  })

  it('não mexe no resto de `request` — url, headers, body', () => {
    const out = setRequestScript(arvore(), 'r', 'postResponse', 'novo post')
    const req = acha(out, 'r')!.request!
    expect(req.url).toBe('{{baseUrl}}/x')
    expect(req.headers).toEqual([{ key: 'Accept', value: 'application/json', enabled: true }])
  })

  it('funciona em qualquer nível, não só na raiz', () => {
    const tree = [{ id: 'top', name: 'Top', type: 'folder', item: arvore() } as CollectionItem]
    const out = setRequestScript(tree, 'r', 'preRequest', 'fundo do poço')
    expect(acha(out, 'r')!.request!.scripts!.preRequest).toBe('fundo do poço')
  })

  it('pasta (sem `request`) não quebra — devolve a mesma árvore', () => {
    const antes = arvore()
    expect(setRequestScript(antes, 'f', 'preRequest', 'x')).toBe(antes)
  })

  it('gravar o mesmo texto devolve a mesma árvore', () => {
    const com = setRequestScript(arvore(), 'r', 'preRequest', 'novo pre')
    expect(setRequestScript(com, 'r', 'preRequest', 'novo pre')).toBe(com)
  })

  it('não toca nos irmãos — mesma referência', () => {
    const antes = arvore()
    const depois = setRequestScript(antes, 'r', 'preRequest', 'novo pre')
    expect(acha(depois, 'f')).toBe(acha(antes, 'f'))
  })

  it('request sem scripts nenhum ainda ganha o campo certo', () => {
    const tree = [{ id: 'r', name: 'Req', type: 'request', request: { url: 'x' } } as CollectionItem]
    const out = setRequestScript(tree, 'r', 'postResponse', 'primeiro script')
    expect(acha(out, 'r')!.request!.scripts).toEqual({ preRequest: '', postResponse: 'primeiro script' })
  })

  it('id que não existe não muda nada', () => {
    const antes = arvore()
    expect(setRequestScript(antes, 'fantasma', 'preRequest', 'x')).toBe(antes)
  })
})

describe('setRequestUrl', () => {
  const arvore = (): CollectionItem[] => [
    {
      id: 'c',
      name: 'Collection',
      type: 'folder',
      item: [
        {
          id: 'r',
          name: 'Req',
          type: 'request',
          request: {
            url: '{{baseUrl}}/x',
            urlexport: { host: [], path: [], raw: '{{baseUrl}}/x' },
            headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
            body: '',
            scripts: { preRequest: 'pre', postResponse: 'post' },
          },
        },
        { id: 'f', name: 'Pasta', type: 'folder', item: [] },
      ],
    } as CollectionItem,
  ]

  const acha = (items: CollectionItem[], id: string): CollectionItem | undefined => {
    for (const i of items) {
      if (i.id === id) return i
      const hit = i.item && acha(i.item, id)
      if (hit) return hit
    }
    return undefined
  }

  it('grava a URL nova', () => {
    const out = setRequestUrl(arvore(), 'r', '{{otherUrl}}/x')
    expect(acha(out, 'r')!.request!.url).toBe('{{otherUrl}}/x')
  })

  it('não mexe no resto de `request` — headers, body, scripts', () => {
    const out = setRequestUrl(arvore(), 'r', '{{otherUrl}}/x')
    const req = acha(out, 'r')!.request!
    expect(req.headers).toEqual([{ key: 'Accept', value: 'application/json', enabled: true }])
    expect(req.scripts).toEqual({ preRequest: 'pre', postResponse: 'post' })
  })

  it('funciona em qualquer nível, não só na raiz', () => {
    const tree = [{ id: 'top', name: 'Top', type: 'folder', item: arvore() } as CollectionItem]
    const out = setRequestUrl(tree, 'r', '{{otherUrl}}/x')
    expect(acha(out, 'r')!.request!.url).toBe('{{otherUrl}}/x')
  })

  it('pasta (sem `request`) não quebra — devolve a mesma árvore', () => {
    const antes = arvore()
    expect(setRequestUrl(antes, 'f', '{{x}}')).toBe(antes)
  })

  it('gravar a mesma URL devolve a mesma árvore', () => {
    expect(setRequestUrl(arvore(), 'r', '{{baseUrl}}/x')).toEqual(arvore())
    const antes = arvore()
    expect(setRequestUrl(antes, 'r', '{{baseUrl}}/x')).toBe(antes)
  })

  it('não toca nos irmãos — mesma referência', () => {
    const antes = arvore()
    const depois = setRequestUrl(antes, 'r', '{{otherUrl}}/x')
    expect(acha(depois, 'f')).toBe(acha(antes, 'f'))
  })

  it('id que não existe não muda nada', () => {
    const antes = arvore()
    expect(setRequestUrl(antes, 'fantasma', '{{x}}')).toBe(antes)
  })
})

describe('itemPathText', () => {
  it('monta "Collection / Pasta / Request" pelos nomes; null se não existe', () => {
    const tree = [
      { id: 'c', name: 'Grupos', type: 'folder', item: [{ id: 'f', name: '1362051', type: 'folder', item: [{ id: 'r', name: 'Token v1', type: 'request' }] }] },
    ] as unknown as CollectionItem[];
    expect(itemPathText(tree, 'r')).toBe('Grupos / 1362051 / Token v1');
    expect(itemPathText(tree, 'c')).toBe('Grupos');
    expect(itemPathText(tree, 'x')).toBeNull();
  });
});

describe('filterTreeByChanged', () => {
  const req = (id: string, item?: CollectionItem[]) => ({ id, name: id, type: 'request', item }) as CollectionItem;
  const dir = (id: string, item: CollectionItem[]) => ({ id, name: id, type: 'folder', item }) as CollectionItem;
  const example = { id: 'ex', name: 'ex', type: 'example' } as CollectionItem;
  const tree = [
    dir('A', [dir('F', [req('f1'), req('f2')]), req('r1', [example]), req('r2')]),
    dir('B', [req('b1')]),
  ];
  const ids = (list: CollectionItem[]): string[] => list.flatMap(i => [i.id, ...ids(i.item ?? [])]);
  const run = (changed: string[], keep?: string[]) =>
    ids(filterTreeByChanged(tree, new Set(['A']), new Map([['A', { changed: new Set(changed) }]]), keep && new Set(keep)));

  it('traz o item e as pastas no caminho; pasta renomeada não arrasta os filhos', () => {
    expect(run(['f2'])).toEqual(['A', 'F', 'f2']);
    expect(run(['F'])).toEqual(['A', 'F']);
  });

  it('request vem com os examples, mesmo os que não mudaram', () => {
    expect(run(['r1'])).toEqual(['A', 'r1', 'ex']);
  });

  it('só com exclusões a collection fica; sem detalhe (nunca enviada) vem inteira', () => {
    expect(run([])).toEqual(['A']);
    expect(ids(filterTreeByChanged(tree, new Set(['B']), undefined))).toEqual(['B', 'b1']);
  });

  it('o recém-criado fica, até numa collection sem pendência', () => {
    expect(run([], ['b1'])).toEqual(['A', 'B', 'b1']);
  });
});
