import { describe, expect, it } from 'vitest';
import { buildGraphQLRequestBody, extractGraphQLParts } from './graphqlBody';

// O formato do editor (variables em texto) → o que vai na rede.
describe('body GraphQL', () => {
  it('variables em texto viram objeto, com as {{variáveis}} resolvidas', () => {
    const raw = JSON.stringify({ query: '{ me { id } }', variables: '{ "id": "{{x}}" }' });
    expect(JSON.parse(buildGraphQLRequestBody(raw, { x: '7' }))).toEqual({ query: '{ me { id } }', variables: { id: '7' } });
  });

  it('texto que não é o JSON do editor vira a própria query', () => {
    expect(extractGraphQLParts('{ me { id } }')).toEqual({ query: '{ me { id } }', variables: '{}' });
  });

  it('variables inválidas lançam erro', () => {
    expect(() => buildGraphQLRequestBody(JSON.stringify({ query: 'q', variables: '{' }), {})).toThrow(/invalid JSON/);
  });
});
