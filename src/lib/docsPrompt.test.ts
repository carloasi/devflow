import { describe, expect, it } from 'vitest';
import { buildDocsPrompt } from './docsPrompt';
import { isClaudeMissing, unwrapMarkdown } from '@/claude/generateText';

describe('pergunta do Write with AI', () => {
  it('leva a request sem segredo: nomes dos headers, body e scripts limpos', () => {
    const prompt = buildDocsPrompt({
      name: '17 - Payments',
      method: 'POST',
      url: '{{urlOrderPayments}}/api/v1/order/payments',
      headerNames: ['Ocp-Apim-Subscription-Key', 'Content-Type'],
      body: '{"account": "{{creditRecordLocator}}", "password": "segredo123"}',
      postResponse: 'pm.environment.set("x", "Bearer abcdefghijklmnop");',
      lastResponse: { status: 400, body: { notifications: [{ code: 'Name.NoMatches' }] } },
      language: 'pt-BR',
    });
    expect(prompt).toContain('POST {{urlOrderPayments}}/api/v1/order/payments');
    expect(prompt).toContain('Headers: Ocp-Apim-Subscription-Key, Content-Type');
    expect(prompt).toContain('{{creditRecordLocator}}');
    expect(prompt).toContain('Name.NoMatches');
    expect(prompt).toContain('português do Brasil');
    expect(prompt).not.toContain('segredo123');
    expect(prompt).not.toContain('abcdefghijklmnop');
  });

  it('com docs atuais, pede revisão', () => {
    expect(buildDocsPrompt({ name: 'X', method: 'GET', url: 'u', headerNames: [], current: 'já tem', language: 'en' })).toMatch(
      /Revise e complete[\s\S]*Write it in English[\s\S]*já tem/
    );
  });

  it('tira a cerca ```markdown; reconhece o CLI ausente', () => {
    expect(unwrapMarkdown('```md\n# T\n```')).toBe('# T');
    expect(unwrapMarkdown('# Sem cerca')).toBe('# Sem cerca');
    expect(isClaudeMissing('Could not start the claude CLI: program not found')).toBe(true);
    expect(isClaudeMissing('Invalid API key')).toBe(false);
  });
});
