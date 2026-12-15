import { describe, expect, it, vi } from 'vitest';
import { DYNAMIC_VARIABLES, resolveVariables } from './resolveVariables';
import { replaceWithEnv } from '@/components/CollectionRunner/runCollectionRequest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));


describe('resolveVariables (Send, Runner e OAuth2)', () => {
  it('variável dentro de variável — também no Runner, que antes fazia uma passada só', () => {
    const env = { protocol: 'https', host: 'api.x', baseUrl: '{{protocol}}://{{host}}' };
    expect(resolveVariables('{{baseUrl}}/v1', env)).toBe('https://api.x/v1');
    expect(replaceWithEnv('{{baseUrl}}/v1', env)).toBe('https://api.x/v1');
  });

  it('referência circular não trava; variável desconhecida fica como está', () => {
    expect(resolveVariables('{{a}}', { a: '{{b}}', b: '{{a}}' })).toMatch(/^\{\{[ab]\}\}$/);
    expect(resolveVariables('x={{nada}}', {})).toBe('x={{nada}}');
    expect(resolveVariables('', { a: '1' })).toBe('');
  });

  it('dinâmicas do Postman ganham valor — um novo a cada ocorrência', () => {
    const out = resolveVariables('{{$guid}}|{{$guid}}|{{$randomUUID}}', {});
    const [a, b, c] = out.split('|');
    for (const id of [a, b, c]) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
    expect(Number(resolveVariables('{{$timestamp}}', {}))).toBeGreaterThan(1_700_000_000);
    expect(resolveVariables('{{$isoTimestamp}}', {})).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const n = Number(resolveVariables('{{ $randomInt }}', {}));
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThanOrEqual(1000);
  });

  it('variável do environment com o mesmo nome ganha da dinâmica; dinâmica desconhecida fica literal', () => {
    expect(resolveVariables('{{$guid}}', { $guid: 'fixo' })).toBe('fixo');
    expect(resolveVariables('{{$randomFirstName}}', {})).toBe('{{$randomFirstName}}');
    expect(DYNAMIC_VARIABLES.has('$randomFirstName')).toBe(false);
  });
});
