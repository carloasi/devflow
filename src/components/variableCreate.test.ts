import { describe, expect, it } from 'vitest';
import { creatableVariableName, newVariable } from './variableCreate';

describe('criar a variável buscada', () => {
  const values = [{ key: 'baseUrl' }, { key: 'token' }];

  it('oferece o nome buscado quando ele não existe', () => {
    expect(creatableVariableName('startDate', values, true)).toBe('startDate');
    expect(creatableVariableName('  startDate  ', values, true)).toBe('startDate');
  });

  it('não oferece sem environment, com busca vazia, nome inválido ou já existente', () => {
    expect(creatableVariableName('startDate', values, false)).toBeNull();
    expect(creatableVariableName('   ', values, true)).toBeNull();
    expect(creatableVariableName('start date', values, true)).toBeNull();
    expect(creatableVariableName('a}}b', values, true)).toBeNull();
    expect(creatableVariableName('token', values, true)).toBeNull();
    // Busca parcial de uma que existe ("toke") ainda pode virar uma nova.
    expect(creatableVariableName('toke', values, true)).toBe('toke');
  });

  it('a variável nova nasce vazia e habilitada', () => {
    expect(newVariable('startDate')).toMatchObject({ key: 'startDate', value: '', enabled: true, type: 'default' });
  });
});
