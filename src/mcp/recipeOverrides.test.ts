import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { invoke } from '@tauri-apps/api/core';
import { AUTH_BLOCKS, getRawRecipe } from './flowRecipes';
import { hoursFromAnswer, planRecipe } from './flowRecipes/applyRecipe';
import { cancelHttpRequest, stopLoadTest } from './mcpTools';

const GRUPOS = { auth: 'msal', route: 'SDU → GRU', pax: '10', orderUrl: 'Sim' };
const B2B_24H = { payment: 'hold', route: 'VCP → SDU', pax: '1' };

describe('create_flow_from_recipe: overrides', () => {
  it('o número é a posição do plano (a do dryRun), contando o bloco de autenticação', () => {
    const plan = planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, GRUPOS, { overrides: { '4': { body: 'X' } } });
    // Antes: "4" era o 4º passo da receita (o Checkout), não o 4º do plano (o POST Quote).
    expect(plan.steps[3].recipeName).toBe('POST Quote');
    expect(plan.steps[3].spec.body).toBe('X');
    expect(plan.steps.filter(s => s.spec.body === 'X')).toHaveLength(1);
  });

  it('a posição ignora os passos que o "when" tirou', () => {
    // hold: Order v1 e Payments saem; o 7º do plano é o Checkout v1.
    const plan = planRecipe(getRawRecipe('b2b-reserva-partida-24h'), AUTH_BLOCKS, { ...B2B_24H, minHours: '2' }, { overrides: { '7': { body: 'X' } } });
    expect(plan.steps[6].recipeName).toBe('Checkout v1');
    expect(plan.steps[6].spec.body).toBe('X');
  });

  it('vale também nos passos do bloco de autenticação (o blocker manda usar override neles)', () => {
    const plan = planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, GRUPOS, {
      overrides: { '01 - Gerar token MSAL': { duplicateFrom: 'abc' }, '02 - Token Groups v1 (AzulCorp)': { skip: true } },
    });
    expect(plan.steps[0].spec.duplicateFrom).toBe('abc');
    expect(plan.steps.some(s => s.recipeName === '02 - Token Groups v1 (AzulCorp)')).toBe(false);
  });

  it('chave que não é passo do plano é recusada (antes era ignorada sem aviso)', () => {
    expect(() =>
      planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, GRUPOS, { overrides: { 'Post Ordr': { skip: true } } })
    ).toThrow(/Invalid override "Post Ordr".*POST Quote/);
    expect(() => planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, GRUPOS, { overrides: { '99': { skip: true } } })).toThrow(
      /Invalid override "99"/
    );
  });
});

describe('antecedência em horas (<<minHours.hours>>)', () => {
  it('entende minutos, fração e "1h30"', () => {
    expect(hoursFromAnswer('2 horas (Recomendado)')).toBe('2');
    expect(hoursFromAnswer('1 hora')).toBe('1');
    expect(hoursFromAnswer('30 min')).toBe('0.5');
    expect(hoursFromAnswer('90 minutos')).toBe('1.5');
    expect(hoursFromAnswer('1h30')).toBe('1.5');
    expect(hoursFromAnswer('1,5 hora')).toBe('1.5');
    expect(hoursFromAnswer('2h')).toBe('2');
    expect(hoursFromAnswer('outra (digite)')).toBeUndefined();
  });

  it('a receita de 24h usa o valor em horas (antes "30 min" virava MIN_HOURS = 30 e nunca achava voo)', () => {
    const plan = planRecipe(getRawRecipe('b2b-reserva-partida-24h'), AUTH_BLOCKS, { ...B2B_24H, minHours: '30 min' });
    const post = String(plan.steps.find(s => s.recipeName === 'AirSearch v3 (hoje)')!.spec.postResponseScript);
    expect(post).toContain('var MIN_HOURS = 0.5;');
    expect(plan.missingAnswers).toEqual([]);
  });

  it('resposta sem número vira pergunta, não um script quebrado', () => {
    const plan = planRecipe(getRawRecipe('b2b-reserva-partida-24h'), AUTH_BLOCKS, { ...B2B_24H, minHours: 'o mínimo' });
    expect(plan.missingAnswers.map(q => q.id)).toContain('minHours');
  });
});

describe('cancelamento: o pedido de corte nunca lança', () => {
  it('invoke que não devolve Promise ou que lança na hora', () => {
    vi.mocked(invoke).mockReturnValueOnce(undefined as never);
    expect(() => cancelHttpRequest('r1')).not.toThrow();
    vi.mocked(invoke).mockImplementationOnce(() => {
      throw new Error('not in Tauri');
    });
    expect(() => cancelHttpRequest('r2')).not.toThrow();
    vi.mocked(invoke).mockRejectedValueOnce(new Error('gone'));
    expect(() => cancelHttpRequest('r3')).not.toThrow();
  });

  it('parar o teste de carga também nunca lança (o listener de abort do run_load_test)', () => {
    vi.mocked(invoke).mockReturnValueOnce(undefined as never);
    expect(() => stopLoadTest('t1')).not.toThrow();
    vi.mocked(invoke).mockImplementationOnce(() => {
      throw new Error('not in Tauri');
    });
    expect(() => stopLoadTest('t2')).not.toThrow();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('stop_load_test', { testId: 't2' });
  });
});

describe('respostas que o app não entende viram pergunta, nunca um flow errado', () => {
  const quotePre = (route: string, pax = '10') =>
    planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, { ...GRUPOS, route, pax });
  const originOf = (plan: ReturnType<typeof planRecipe>) =>
    String(plan.steps.find(s => s.recipeName === 'POST Quote')!.spec.preRequestScript).match(/flowOrigin", "([^"]*)"/)?.[1];
  const destinationOf = (plan: ReturnType<typeof planRecipe>) =>
    String(plan.steps.find(s => s.recipeName === 'POST Quote')!.spec.preRequestScript).match(/flowDestination", "([^"]*)"/)?.[1];

  it('resposta de "when" fora das opções bloqueia (antes o flow saía sem nenhum Order)', () => {
    for (const payment of ['reserva paga', 'pagar', 'sim, paga']) {
      const plan = planRecipe(getRawRecipe('b2b-reserva-partida-24h'), AUTH_BLOCKS, { ...B2B_24H, payment, minHours: '2' });
      const ask = plan.missingAnswers.find(q => q.id === 'payment');
      expect(ask, payment).toBeDefined();
      expect(ask!.question).toMatch(new RegExp(`"${payment}".*hold.*paga`));
    }
  });

  it('as respostas das opções continuam valendo (inclusive "Não, …")', () => {
    for (const payment of ['hold', 'Paga', 'hold (Recomendado)']) {
      const plan = planRecipe(getRawRecipe('b2b-reserva-partida-24h'), AUTH_BLOCKS, { ...B2B_24H, payment, minHours: '2' });
      expect(plan.missingAnswers, payment).toEqual([]);
    }
    const plan = planRecipe(getRawRecipe('grupos-cotacao-pedido'), AUTH_BLOCKS, { ...GRUPOS, orderUrl: 'Não, vou criar urlOrderGroupsApi no app' });
    expect(plan.missingAnswers).toEqual([]);
  });

  it('rota: códigos IATA dentro do texto valem; pedaço de nome de cidade não', () => {
    expect([originOf(quotePre('São Paulo (GRU) → Recife (REC)')), destinationOf(quotePre('São Paulo (GRU) → Recife (REC)'))]).toEqual(['GRU', 'REC']);
    expect([originOf(quotePre('SDU x GRU')), destinationOf(quotePre('SDU x GRU'))]).toEqual(['SDU', 'GRU']);
    expect([originOf(quotePre('vcp para sdu')), destinationOf(quotePre('vcp para sdu'))]).toEqual(['VCP', 'SDU']);
    expect([originOf(quotePre('SDU → GRU (Recomendado)')), destinationOf(quotePre('SDU → GRU (Recomendado)'))]).toEqual(['SDU', 'GRU']);
    // Antes: NTE → RIO (o fim de "Horizonte").
    expect(quotePre('Belo Horizonte a Rio').missingAnswers.map(q => q.id)).toContain('route');
  });

  it('número: o que está entre parênteses é rótulo da opção, não a resposta', () => {
    // Antes: "outro (digite, ≥ 10)" virava 10 passageiros.
    expect(quotePre('SDU → GRU', 'outro (digite, ≥ 10)').missingAnswers.map(q => q.id)).toContain('pax');
    expect(quotePre('SDU → GRU', '10 (Recomendado)').missingAnswers).toEqual([]);
  });
});

describe('texto livre continua aceito onde a receita aceita', () => {
  it('pós-venda: ação digitada ("remarcação") não é bloqueada como resposta fora das opções', () => {
    const plan = planRecipe(getRawRecipe('b2b-pos-venda'), AUTH_BLOCKS, { route: 'VCP → SDU', pax: '1', action: 'remarcação' });
    expect(plan.missingAnswers).toEqual([]);
  });
});
