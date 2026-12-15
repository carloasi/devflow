import { describe, expect, it } from 'vitest';
import { diagnoseError, validateResolvedUrl } from './resolvedUrl';

describe('validateResolvedUrl', () => {
  it('aceita host sem ponto: rede interna, Docker, IPv6', () => {
    for (const url of ['http://intranet/api', 'http://api:8080/x', 'http://[::1]:5000/', 'http://localhost:3000', 'https://api.com/x']) {
      expect(validateResolvedUrl(url), url).toBeNull();
    }
  });
  it('recusa o que não dá pra enviar', () => {
    for (const url of ['', '  ', '/api/x', 'api.com/x', 'localhost:3000/x', 'ftp://api.com/x', 'https://{{host}}/x']) {
      expect(validateResolvedUrl(url), url).toContain('Invalid URI');
    }
  });
  it('host vazio não vira o primeiro trecho do caminho', () => {
    expect(validateResolvedUrl('http:///api/x')).toContain('Invalid URI');
  });
});

describe('diagnoseError', () => {
  it('diz qual variável falta, mesmo não sendo a primeira', () => {
    const text = diagnoseError('{{base}}/x/{{id}}', 'Invalid URI', { base: 'https://a.com' });
    expect(text).toContain('{{id}}');
    expect(text).not.toContain('{{base}}');
  });
  it('cita todas as que faltam, uma vez cada', () => {
    const text = diagnoseError('{{a}}/{{b}}/{{a}}', 'x', { b: ' ' });
    expect(text.match(/\{\{a\}\}/g)).toHaveLength(1);
    expect(text).toContain('{{b}}');
  });
  it('variável dinâmica não é variável que falta', () => {
    expect(diagnoseError('https://a.com/{{$guid}}', 'boom', {})).not.toContain('$guid');
  });
});
