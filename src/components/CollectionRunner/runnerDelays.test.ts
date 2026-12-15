// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { loadStepDelays, saveStepDelays } from './runnerOptions';

// Espera por passo: por request, e as antigas (por pasta) continuam valendo.
describe('espera por passo', () => {
  beforeEach(() => localStorage.clear());

  it('vale em qualquer pasta que contenha o passo', () => {
    saveStepDelays({ checkout: 3000 });
    expect(loadStepDelays()).toEqual({ checkout: 3000 });
  });

  it('as guardadas por pasta entram na leitura e migram na gravação', () => {
    localStorage.setItem('devflow_runner_delays:f1', JSON.stringify({ checkout: 3000, ruim: 'x' }));
    localStorage.setItem('devflow_runner_delays:f2', JSON.stringify({ status: 500 }));
    expect(loadStepDelays()).toEqual({ checkout: 3000, status: 500 });
    saveStepDelays(loadStepDelays());
    expect(localStorage.getItem('devflow_runner_delays:f1')).toBeNull();
    expect(JSON.parse(localStorage.getItem('devflow_runner_delays')!)).toEqual({ checkout: 3000, status: 500 });
    saveStepDelays({});
    expect(localStorage.getItem('devflow_runner_delays')).toBeNull();
  });
});
