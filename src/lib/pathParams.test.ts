import { describe, expect, it } from 'vitest';
import { buildRequestUrl } from '@/components/helper/buildFinalUrl';
import { buildItemUrl } from '@/components/collection-tree/utils/requestCopy';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { pathParamNames, splitUrlTokens } from './pathParams';

const p = (key: string, value: string) => ({ id: key, key, value, enabled: true });

describe('path variable com hífen', () => {
  it('é trocada pelo valor no envio e no Copy URL', () => {
    expect(buildRequestUrl('http://x/:journey-key/b', [p('journey-key', '7')], [])).toBe('http://x/7/b');
    const item = { id: 'i', name: 'i', type: 'request', request: { urlexport: { raw: 'http://x/:journey-key/b', variable: [p('journey-key', '7')] } } };
    expect(buildItemUrl(item as unknown as CollectionItem, {})).toBe('http://x/7/b');
  });
  it('hífen entre duas variáveis não é do nome', () => {
    expect(pathParamNames('/:from-:to/:id-')).toEqual(['from', 'id']);
    expect(buildRequestUrl('http://x:80/:from-:to', [p('from', 'SDU'), p('to', 'REC')], [])).toBe('http://x:80/SDU-REC');
  });
  it('o destaque da barra cobre o nome inteiro', () => {
    expect(splitUrlTokens('{{u}}/:journey-key/b')).toEqual(['', '{{u}}', '', '/:journey-key', '/b']);
  });
});
