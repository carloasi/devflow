import { describe, expect, it } from 'vitest';
import { insertVariable } from './variableInsert';

describe('insertVariable', () => {
  it('fecha o "{{" que está aberto antes do cursor', () => {
    expect(insertVariable('http://x/{{to', 13, 'token').value).toBe('http://x/{{token}}');
  });
  it('sem "{{" aberto insere no cursor, sem apagar nada', () => {
    const url = '{{baseUrl}}/users/';
    expect(insertVariable(url, url.length, 'token')).toEqual({ value: '{{baseUrl}}/users/{{token}}', start: 18, end: 27 });
    expect(insertVariable('http://x/', 9, 'token').value).toBe('http://x/{{token}}');
  });
  it('cursor no meio de uma variável troca a variável inteira', () => {
    expect(insertVariable('{{name}}/a', 4, 'token').value).toBe('{{token}}/a');
    expect(insertVariable('{{/a/{{id}}', 2, 'token').value).toBe('{{token}}/a/{{id}}');
  });
  it('com alvo troca aquele trecho, mesmo que o texto se repita', () => {
    expect(insertVariable('{{a}}/{{a}}', 0, 'b', { start: 6, text: '{{a}}' }).value).toBe('{{a}}/{{b}}');
  });
  it('o alvo não está mais lá: não mexe no texto', () => {
    expect(insertVariable('http://novo', 0, 'b', { start: 6, text: '{{a}}' }).value).toBe('http://novo');
  });
});
