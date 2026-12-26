import { describe, it, expect } from 'vitest';
import {
  applySecretActions,
  clearOAuth2ClientIds,
  isLikelySecretValue,
  jwtExpiry,
  maskValue,
  redactAuthForDisplay,
  requestsWithNewTokens,
  scanTree,
  suggestVariableName,
  summarizeFindings,
} from './secretScan';
import type { CollectionItem } from '@/app/types/CollectionItem';

/** JWT de verdade (assinatura falsa) com o `exp` pedido. */
function jwt(expSecondsFromNow: number | null): string {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const payload = expSecondsFromNow === null ? { sub: 'x' } : { sub: 'x', exp: Math.floor(Date.now() / 1000) + expSecondsFromNow };
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.c2ln`;
}

const req = (id: string, name: string, request: Partial<NonNullable<CollectionItem['request']>>): CollectionItem =>
  ({
    id,
    name,
    type: 'request',
    request: { url: '', urlexport: { host: [], path: [], raw: '' }, headers: [], ...request },
  }) as CollectionItem;

describe('maskValue', () => {
  it('mostra as pontas e o tamanho', () => {
    expect(maskValue('abcdefghijklmnopqrst')).toBe('abcdef…qrst (20 chars)');
  });

  // Valor curto não tem ponta que dê pra mostrar sem entregar quase tudo.
  it('valor curto some por inteiro', () => {
    expect(maskValue('senha123')).toBe('••••••••');
  });
});

// Usado pela tela de comparação com o GitHub (SyncDiff/EntryDiffTable.tsx),
// que mostra header/variável em texto puro sempre que há diferença.
describe('isLikelySecretValue', () => {
  it('header com nome de credencial e valor literal', () => {
    expect(isLikelySecretValue('Authorization', 'abcdef123456')).toBe(true);
  });

  it('ignora referência a variável — já está parametrizado', () => {
    expect(isLikelySecretValue('Authorization', '{{token}}')).toBe(false);
  });

  it('ignora valor curto demais pra ser credencial', () => {
    expect(isLikelySecretValue('token', 'abc')).toBe(false);
  });

  it('ignora chave sem nome de credencial', () => {
    expect(isLikelySecretValue('Content-Type', 'application/json')).toBe(false);
  });

  it('sem chave não é segredo', () => {
    expect(isLikelySecretValue(undefined, 'abcdef123456')).toBe(false);
  });
});

describe('redactAuthForDisplay', () => {
  it('mascara o token do bearer', () => {
    const out = redactAuthForDisplay({ type: 'bearer', token: 'abcdef123456' }) as Record<string, unknown>;
    expect(out.token).toBe(maskValue('abcdef123456'));
  });

  it('mascara a senha do basic', () => {
    const out = redactAuthForDisplay({ type: 'basic', username: 'joao', password: 'senhaforte1' }) as Record<string, unknown>;
    expect(out.password).toBe(maskValue('senhaforte1'));
    expect(out.username).toBe('joao');
  });

  it('não mascara referência a variável', () => {
    const out = redactAuthForDisplay({ type: 'bearer', token: '{{token}}' }) as Record<string, unknown>;
    expect(out.token).toBe('{{token}}');
  });

  it('mascara entradas sensíveis do oauth2, preserva o resto', () => {
    const out = redactAuthForDisplay({
      type: 'oauth2',
      oauth2: [
        { key: 'clientSecret', value: 'super-secreto-123' },
        { key: 'tokenName', value: 'meu token' },
      ],
    }) as { oauth2: { key: string; value: string }[] };
    expect(out.oauth2[0].value).toBe(maskValue('super-secreto-123'));
    expect(out.oauth2[1].value).toBe('meu token');
  });

  it('valor não-objeto passa direto', () => {
    expect(redactAuthForDisplay(undefined)).toBeUndefined();
    expect(redactAuthForDisplay(null)).toBeNull();
  });
});

describe('jwtExpiry', () => {
  it('reconhece token expirado e há quantos dias', () => {
    const r = jwtExpiry(jwt(-86400 * 30));
    expect(r).toMatchObject({ expired: true });
    expect(r!.daysAgo).toBe(30);
  });

  it('token ainda válido', () => {
    expect(jwtExpiry(jwt(3600))).toMatchObject({ expired: false });
  });

  // Dizer "não expirou" sem ler o exp seria afirmar o que não se sabe.
  it('sem exp devolve null', () => {
    expect(jwtExpiry(jwt(null))).toBeNull();
  });

  it('texto que não é JWT devolve null', () => {
    expect(jwtExpiry('senha-comum')).toBeNull();
  });
});

describe('suggestVariableName', () => {
  it('header vira camelCase', () => {
    expect(suggestVariableName('X-Api-Key')).toBe('xApiKey');
  });

  it('já em uma palavra', () => {
    expect(suggestVariableName('token')).toBe('token');
  });

  it('nome sem letras cai num padrão', () => {
    expect(suggestVariableName('---')).toBe('secret');
  });
});

describe('scanTree', () => {
  it('acha token literal no auth bearer', () => {
    const found = scanTree([req('r1', 'Login', { auth: { type: 'bearer', token: jwt(-86400) } })]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ requestId: 'r1', kind: 'jwt', expired: true });
  });

  // `{{token}}` é exatamente o que se quer ver no lugar do literal.
  it('referência a variável não é achado', () => {
    expect(scanTree([req('r1', 'x', { auth: { type: 'bearer', token: '{{token}}' } })])).toEqual([]);
  });

  it('campo vazio não é achado', () => {
    expect(scanTree([req('r1', 'x', { auth: { type: 'bearer', token: '' } })])).toEqual([]);
  });

  it('header cujo nome sugere credencial', () => {
    const found = scanTree([
      req('r1', 'x', { headers: [{ key: 'Authorization', value: 'Bearer abc123xyz', enabled: true }] }),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].location).toEqual({ type: 'header', key: 'Authorization', index: 0 });
  });

  // Antes, dois headers com o mesmo nome e valores diferentes: achar só pelo
  // nome fazia a 1ª extração sobrescrever os dois, e a 2ª decisão era pulada
  // (lia de volta "{{...}}" e achava que já estava resolvido) — o segundo
  // segredo se perdia sem nunca virar variável.
  it('dois headers com o mesmo nome e valores diferentes viram achados distintos', () => {
    const found = scanTree([
      req('r1', 'x', {
        headers: [
          { key: 'X-Api-Key', value: 'valor-antigo-123', enabled: false },
          { key: 'X-Api-Key', value: 'valor-novo-456789', enabled: true },
        ],
      }),
    ]);
    expect(found).toHaveLength(2);
    expect(found.map(f => f.location)).toEqual([
      { type: 'header', key: 'X-Api-Key', index: 0 },
      { type: 'header', key: 'X-Api-Key', index: 1 },
    ]);

    const applied = applySecretActions(
      [req('r1', 'x', { headers: [
        { key: 'X-Api-Key', value: 'valor-antigo-123', enabled: false },
        { key: 'X-Api-Key', value: 'valor-novo-456789', enabled: true },
      ] })],
      [
        { finding: found[0], action: { type: 'extract', variable: 'apiKey' } },
        { finding: found[1], action: { type: 'extract', variable: 'apiKey' } },
      ]
    );
    const headers = applied.roots[0].request!.headers!;
    expect(headers[0].value).not.toBe(headers[1].value);
    expect(applied.variables).toEqual(
      expect.arrayContaining([
        { key: 'apiKey', value: 'valor-antigo-123' },
        { key: 'apiKey2', value: 'valor-novo-456789' },
      ])
    );
  });

  // Redigir todo header tiraria Content-Type e Accept sem ganhar segurança.
  it('header comum é ignorado', () => {
    const found = scanTree([
      req('r1', 'x', { headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }] }),
    ]);
    expect(found).toEqual([]);
  });

  it('client_secret do oauth2', () => {
    const found = scanTree([
      req('r1', 'x', {
        auth: { type: 'oauth2', token: '', oauth2: [
          { key: 'clientSecret', value: 's3cr3t-value-aqui', enabled: true },
          { key: 'grantType', value: 'client_credentials', enabled: true },
        ] },
      }),
    ]);
    expect(found.map(f => f.location)).toEqual([{ type: 'oauth2', key: 'clientSecret' }]);
  });

  it('o valor real nunca aparece no achado', () => {
    const segredo = 'super-secreto-que-nao-pode-vazar';
    const found = scanTree([req('r1', 'x', { auth: { type: 'bearer', token: segredo } })]);
    expect(JSON.stringify(found)).not.toContain(segredo);
  });

  it('percorre a árvore e guarda o caminho', () => {
    const tree: CollectionItem[] = [
      { id: 'c1', name: 'Voos', type: 'folder', item: [
        { id: 'f1', name: 'Auth', type: 'folder', item: [
          req('r1', 'Token', { auth: { type: 'bearer', token: 'abc123defg456' } }),
        ] },
      ] } as CollectionItem,
    ];
    expect(scanTree(tree)[0].path).toEqual(['Voos', 'Auth', 'Token']);
  });

  // A cópia da request no example repete o da request; listar os dois
  // dobraria a lista sem acrescentar um lugar pra corrigir.
  it('example com o MESMO valor da request: só a request aparece', () => {
    const tree: CollectionItem[] = [
      { ...req('r1', 'Req', { auth: { type: 'bearer', token: 'abc123defg456' } }),
        item: [{ ...req('e1', 'Example', { auth: { type: 'bearer', token: 'abc123defg456' } }), type: 'example' }],
      } as CollectionItem,
    ];
    expect(scanTree(tree).map(f => f.requestId)).toEqual(['r1']);
  });

  // Request já corrigida, mas a cópia no example ainda tem o token — e ela
  // vai pro export como originalRequest. Antes isto dava [] e o arquivo
  // saía com o token.
  it('request corrigida e example ainda com o token: o example aparece', () => {
    const tree: CollectionItem[] = [
      { ...req('r1', 'Req', { auth: { type: 'bearer', token: '{{t}}' } }),
        item: [{ ...req('e1', 'Example', { auth: { type: 'bearer', token: 'abc123defg456' } }), type: 'example' }],
      } as CollectionItem,
    ];
    const found = scanTree(tree);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ requestId: 'e1', inExampleRequest: true, location: { type: 'auth', field: 'token' } });
  });

  it('árvore vazia', () => {
    expect(scanTree([])).toEqual([]);
    expect(scanTree(null)).toEqual([]);
  });

  // A API ecoou o Authorization de volta na resposta salva — vaza só aqui,
  // nunca na request (que pode até estar parametrizada com {{token}}).
  it('acha header da resposta salva num example', () => {
    const tree: CollectionItem[] = [
      {
        ...req('r1', 'Login', { auth: { type: 'bearer', token: '{{token}}' } }),
        item: [
          {
            id: 'e1',
            name: 'Example',
            type: 'example',
            example: {
              status: 'OK',
              code: 200,
              headers: [{ key: 'Authorization', value: 'Bearer abc123xyz', enabled: true }],
              body: '{}',
            },
          },
        ],
      } as CollectionItem,
    ];
    const found = scanTree(tree);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      requestId: 'e1',
      location: { type: 'exampleHeader', key: 'Authorization' },
    });
  });

  it('header comum na resposta salva é ignorado', () => {
    const tree: CollectionItem[] = [
      {
        id: 'e1',
        name: 'Example',
        type: 'example',
        example: {
          status: 'OK',
          code: 200,
          headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
          body: '{}',
        },
      } as CollectionItem,
    ];
    expect(scanTree(tree)).toEqual([]);
  });
});

describe('summarizeFindings', () => {
  it('separa expirado de ainda válido', () => {
    const found = scanTree([
      req('r1', 'a', { auth: { type: 'bearer', token: jwt(-86400) } }),
      req('r2', 'b', { auth: { type: 'bearer', token: jwt(3600) } }),
      req('r3', 'c', { headers: [{ key: 'X-Api-Key', value: 'chave-literal-aqui', enabled: true }] }),
    ]);
    expect(summarizeFindings(found)).toEqual({ total: 3, expired: 1, live: 2 });
  });
});

describe('applySecretActions', () => {
  const tree = () => [req('r1', 'Login', { auth: { type: 'bearer', token: 'valor-secreto-real' } })];

  it('extrair troca pelo {{nome}} e devolve o valor de verdade', () => {
    const roots = tree();
    const found = scanTree(roots);
    const out = applySecretActions(roots, [{ finding: found[0], action: { type: 'extract', variable: 'tokenLogin' } }]);

    expect(out.roots[0].request!.auth!.token).toBe('{{tokenLogin}}');
    expect(out.variables).toEqual([{ key: 'tokenLogin', value: 'valor-secreto-real' }]);
  });

  it('limpar esvazia sem criar variável', () => {
    const roots = tree();
    const out = applySecretActions(roots, [{ finding: scanTree(roots)[0], action: { type: 'clear' } }]);
    expect(out.roots[0].request!.auth!.token).toBe('');
    expect(out.variables).toEqual([]);
  });

  it('não altera a árvore recebida', () => {
    const roots = tree();
    applySecretActions(roots, [{ finding: scanTree(roots)[0], action: { type: 'clear' } }]);
    expect(roots[0].request!.auth!.token).toBe('valor-secreto-real');
  });

  it('alcança request no fundo da árvore', () => {
    const roots: CollectionItem[] = [
      { id: 'c1', name: 'C', type: 'folder', item: [
        req('r1', 'Deep', { headers: [{ key: 'X-Token', value: 'literal-aqui-123', enabled: true }] }),
      ] } as CollectionItem,
    ];
    const out = applySecretActions(roots, [{ finding: scanTree(roots)[0], action: { type: 'extract', variable: 'xToken' } }]);
    expect(out.roots[0].item![0].request!.headers[0].value).toBe('{{xToken}}');
  });

  // Uma request pode ter vários achados; aplicar um de cada vez sobre a
  // árvore inteira reescreveria o nó e perderia a alteração anterior.
  it('várias decisões na mesma request', () => {
    const roots = [
      req('r1', 'x', {
        auth: { type: 'bearer', token: 'token-literal-aqui' },
        headers: [{ key: 'X-Api-Key', value: 'chave-literal-aqui', enabled: true }],
      }),
    ];
    const found = scanTree(roots);
    const out = applySecretActions(roots, found.map(f => ({ finding: f, action: { type: 'extract' as const, variable: f.suggestedVariable } })));

    expect(out.roots[0].request!.auth!.token).toBe('{{token}}');
    expect(out.roots[0].request!.headers[0].value).toBe('{{xApiKey}}');
    expect(out.variables).toHaveLength(2);
  });

  it('decisão sobre campo já limpo não cria variável vazia', () => {
    const roots = tree();
    const f = scanTree(roots)[0];
    const out = applySecretActions(roots, [
      { finding: f, action: { type: 'clear' } },
      { finding: f, action: { type: 'extract', variable: 'tokenLogin' } },
    ]);
    expect(out.variables).toEqual([]);
  });

  it('sem decisões devolve a árvore equivalente', () => {
    const out = applySecretActions(tree(), []);
    expect(out.roots[0].request!.auth!.token).toBe('valor-secreto-real');
    expect(out.variables).toEqual([]);
  });

  it('extrai header de example', () => {
    const roots: CollectionItem[] = [
      {
        id: 'e1',
        name: 'Example',
        type: 'example',
        example: {
          status: 'OK',
          code: 200,
          headers: [{ key: 'Authorization', value: 'Bearer abc123xyz', enabled: true }],
          body: '{}',
        },
      } as CollectionItem,
    ];
    const found = scanTree(roots);
    const out = applySecretActions(roots, [
      { finding: found[0], action: { type: 'extract', variable: 'authHeader' } },
    ]);
    expect(out.roots[0].example!.headers[0].value).toBe('{{authHeader}}');
    expect(out.variables).toEqual([{ key: 'authHeader', value: 'Bearer abc123xyz' }]);
  });
});

// Os dois recortes abaixo vieram de medir a base real: sem eles o detector
// apontava 3.087 itens, dos quais 2.501 eram ruído — e lista com 80% de
// ruído ninguém olha.
describe('o que NÃO é segredo', () => {
  it('variável com prefixo é a forma correta, não um achado', () => {
    const found = scanTree([
      req('r1', 'x', { headers: [{ key: 'Authorization', value: 'Bearer {{token}}', enabled: true }] }),
    ]);
    expect(found).toEqual([]);
  });

  it('qualquer {{...}} no valor já basta', () => {
    const found = scanTree([
      req('r1', 'x', { headers: [{ key: 'Cookie', value: 'sid={{sessionId}}; path=/', enabled: true }] }),
    ]);
    expect(found).toEqual([]);
  });

  it('valor curto demais não é credencial', () => {
    const found = scanTree([
      req('r1', 'x', { headers: [{ key: 'X-Token', value: 'none', enabled: true }] }),
    ]);
    expect(found).toEqual([]);
  });

  // tokenName é rótulo; authUrl e accessTokenUrl são endereços. Os três casam
  // com /token|auth/ e não autorizam nada.
  it('campos de configuração do oauth2 ficam de fora', () => {
    const found = scanTree([
      req('r1', 'x', {
        auth: { type: 'oauth2', token: '', oauth2: [
          { key: 'tokenName', value: 'Access Token B2B', enabled: true },
          { key: 'authUrl', value: 'https://login.microsoftonline.com/x/oauth2/authorize', enabled: true },
          { key: 'accessTokenUrl', value: 'https://login.microsoftonline.com/x/oauth2/token', enabled: true },
          { key: 'clientId', value: '11111111-2222-3333-4444-555555555555', enabled: true },
          { key: 'clientSecret', value: 'vLI8Q~segredo~de~verdade', enabled: true },
        ] },
      }),
    ]);
    expect(found.map(f => f.location)).toEqual([{ type: 'oauth2', key: 'clientSecret' }]);
  });
});

describe('suggestVariableName — camelCase', () => {
  it('preserva o camelCase de um nome só', () => {
    expect(suggestVariableName('clientSecret')).toBe('clientSecret');
  });

  it('header com hífen continua virando camelCase', () => {
    expect(suggestVariableName('Ocp-Apim-Subscription-Key')).toBe('ocpApimSubscriptionKey');
  });
});

describe('applySecretActions: cópias nos examples', () => {
  it('extrair da request corrige junto a cópia igual nos examples', () => {
    const token = 'abc123defg456';
    const tree: CollectionItem[] = [
      { ...req('r1', 'Req', { auth: { type: 'bearer', token } }),
        item: [
          { ...req('e1', 'Igual', { auth: { type: 'bearer', token } }), type: 'example' },
          { ...req('e2', 'Outro', { auth: { type: 'bearer', token: 'zzz999yyy888' } }), type: 'example' },
        ],
      } as CollectionItem,
    ];
    const [finding] = scanTree(tree);
    const { roots, variables } = applySecretActions(tree, [{ finding, action: { type: 'extract', variable: 'tok' } }]);

    expect(variables).toEqual([{ key: 'tok', value: token }]);
    const [e1, e2] = roots[0].item!;
    expect(e1.request!.auth!.token).toBe('{{tok}}');
    // Valor diferente não é cópia: fica, e segue aparecendo na varredura.
    expect(e2.request!.auth!.token).toBe('zzz999yyy888');
    expect(scanTree(roots).map(f => f.requestId)).toEqual(['e2']);
  });
});

describe('applySecretActions: nome da variável', () => {
  const tree = (...tokens: string[]): CollectionItem[] =>
    tokens.map((t, i) => req(`r${i + 1}`, `R${i + 1}`, { auth: { type: 'bearer', token: t } }));
  const extractAll = (roots: CollectionItem[], existing?: { key: string; value: string }[]) =>
    applySecretActions(
      roots,
      scanTree(roots).map(finding => ({ finding, action: { type: 'extract' as const, variable: 'token' } })),
      existing
    );

  // Antes: a request virava {{token}} apontando pro valor de OUTRA credencial
  // (o environment não sobrescreve variável existente) e o valor sumia.
  it('nome já usado com outro valor ganha sufixo', () => {
    const r = extractAll(tree('aaaa1111bbbb'), [{ key: 'token', value: 'outro-valor-999' }]);
    expect(r.variables).toEqual([{ key: 'token2', value: 'aaaa1111bbbb' }]);
    expect(r.roots[0].request!.auth!.token).toBe('{{token2}}');
  });

  it('nome já usado com o MESMO valor é reaproveitado, sem criar outra', () => {
    const r = extractAll(tree('aaaa1111bbbb'), [{ key: 'token', value: 'aaaa1111bbbb' }]);
    expect(r.variables).toEqual([]);
    expect(r.roots[0].request!.auth!.token).toBe('{{token}}');
  });

  it('no mesmo lote, valores diferentes não dividem o nome; iguais, sim', () => {
    const r = extractAll(tree('aaaa1111bbbb', 'cccc2222dddd', 'aaaa1111bbbb'));
    expect(r.variables).toEqual([
      { key: 'token', value: 'aaaa1111bbbb' },
      { key: 'token2', value: 'cccc2222dddd' },
    ]);
    expect(r.roots.map(n => n.request!.auth!.token)).toEqual(['{{token}}', '{{token2}}', '{{token}}']);
  });
});

describe('scanTree: cópia no example quando a request trocou de auth', () => {
  // Bearer → No Auth deixa o token velho guardado em auth.token, fora do
  // export e fora da lista. A cópia no example era calada por bater com esse
  // resto — e saía no arquivo.
  it('request em No Auth com token velho guardado: o example aparece', () => {
    const token = 'abc123defg456';
    const roots: CollectionItem[] = [
      { ...req('r1', 'Req', { auth: { type: 'none', token } as never }),
        item: [{ ...req('e1', 'Example', { auth: { type: 'bearer', token } }), type: 'example' }],
      } as CollectionItem,
    ];
    expect(scanTree(roots).map(f => f.requestId)).toEqual(['e1']);
  });
});

// clientId não é credencial (ver "o que NÃO é segredo" acima) — mas o
// Postman trava o import de qualquer arquivo que o contenha, sem a vault key
// (confirmado na prática). Só o "Export without secrets" esvazia esse campo.
describe('clearOAuth2ClientIds', () => {
  it('esvazia o clientId, preserva os outros campos do oauth2', () => {
    const roots = [
      req('r1', 'x', {
        auth: { type: 'oauth2', token: '', oauth2: [
          { key: 'clientId', value: 'f77429df-7c6f-44f8-ae3b-1fafbfe99dd2', enabled: true },
          { key: 'clientSecret', value: 'super-secreto', enabled: true },
        ] } as never,
      }),
    ];
    const [out] = clearOAuth2ClientIds(roots);
    const oauth2 = (out.request!.auth as { oauth2: { key: string; value: string }[] }).oauth2;
    expect(oauth2.find(e => e.key === 'clientId')!.value).toBe('');
    expect(oauth2.find(e => e.key === 'clientSecret')!.value).toBe('super-secreto');
  });

  it('request sem oauth2: não quebra, não mexe em nada', () => {
    const roots = [req('r1', 'x', { auth: { type: 'bearer', token: 'abc' } as never })];
    expect(clearOAuth2ClientIds(roots)).toEqual(roots);
  });

  it('desce em subpastas', () => {
    const child = req('r2', 'child', {
      auth: { type: 'oauth2', token: '', oauth2: [{ key: 'clientId', value: 'xyz', enabled: true }] } as never,
    });
    const roots = [{ ...req('f1', 'folder', {}), type: 'folder' as const, item: [child] }];
    const [folder] = clearOAuth2ClientIds(roots);
    const oauth2 = (folder.item![0].request!.auth as { oauth2: { key: string; value: string }[] }).oauth2;
    expect(oauth2[0].value).toBe('');
  });
});

describe('requestsWithNewTokens: o aviso antes do envio', () => {
  const bearer = (id: string, token: string) => req(id, id, { auth: { type: 'bearer', token } });
  const tree = (...item: CollectionItem[]): CollectionItem[] => [{ id: 'c', name: 'API', type: 'folder', item }];

  it('token novo escrito na request, com o caminho dela', () => {
    const oauth2 = req('o', 'o', { auth: { type: 'oauth2', oauth2: [{ key: 'accessToken', value: 'opaque-token-123', enabled: true }] } });
    const header = req('h', 'h', { headers: [{ key: 'Authorization', value: 'Bearer opaque-token-456', enabled: true }] as never });
    expect(requestsWithNewTokens(tree(bearer('b', jwt(3600)), oauth2, header), [])).toEqual(['API / b', 'API / o', 'API / h']);
  });

  it('não pergunta por variável, token vencido, senha ou o que o GitHub já tem', () => {
    const live = jwt(3600);
    const basic = req('p', 'p', { auth: { type: 'basic', username: 'u', password: 'fixed-password' } });
    expect(requestsWithNewTokens(tree(bearer('v', '{{token}}'), bearer('x', jwt(-60)), basic), [])).toEqual([]);
    expect(requestsWithNewTokens(tree(bearer('b', live)), tree(bearer('b', live)))).toEqual([]);
  });
});
