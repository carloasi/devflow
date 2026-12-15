import { describe, expect, it } from 'vitest';
import type { EnvironmentValue } from '@/app/types/Environment';
import type { QueryParam } from '@/app/types/QueryParam';
import { urlToCopy } from './copyUrl';

const env = [
  { key: 'base', value: 'https://api.x', enabled: true },
  { key: 'secret', value: 's3', enabled: true },
] as EnvironmentValue[];
const tab = {
  urlInput: '{{base}}/users/:id?key={{secret}}',
  params: [{ id: '1', key: 'id', value: '7', enabled: true }] as QueryParam[],
};

describe('urlToCopy', () => {
  it('clique: a URL como o Send manda', () => {
    expect(urlToCopy(tab, env, false)).toBe('https://api.x/users/7?key=s3');
  });

  it('Shift+clique: o texto da barra, com as {{variáveis}} e sem o segredo', () => {
    expect(urlToCopy(tab, env, true)).toBe('{{base}}/users/:id?key={{secret}}');
  });
});
