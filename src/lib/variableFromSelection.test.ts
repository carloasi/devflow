import { describe, expect, it } from 'vitest';
import { variableFromSelection } from './variableFromSelection';

describe('variableFromSelection', () => {
  it('um par vira a variável com o valor', () => {
    expect(variableFromSelection('  "token": "abc",')).toEqual({ name: 'token', value: 'abc', replacement: '  "token": "{{token}}",' });
    expect(variableFromSelection('"n": 12')).toEqual({ name: 'n', value: '12', replacement: '"n": {{n}}' });
    expect(variableFromSelection('"o": {\n "x": 1\n}')?.replacement).toBe('"o": {{o}}');
  });
  it('um nome, com ou sem aspas, nasce sem valor', () => {
    expect(variableFromSelection('SDU')).toEqual({ name: 'SDU', value: null, replacement: '{{SDU}}' });
    expect(variableFromSelection('"SDU"')?.replacement).toBe('"{{SDU}}"');
  });
  it('duas propriedades, várias linhas ou um objeto não viram variável', () => {
    for (const text of ['"a": 1, "b": 2', '"a": "x", "b": "y"', '"a": 1,\n"b": 2', '{"a":1}', 'a\nb', '"a", "b"', ' ']) {
      expect(variableFromSelection(text), text).toBeNull();
    }
  });
  it('vírgula do JSON pega junto na seleção (arrastou um caractere a mais) não vira parte do nome', () => {
    expect(variableFromSelection('SDU,')).toBeNull();
    expect(variableFromSelection('"SDU",')).toBeNull();
  });
});
