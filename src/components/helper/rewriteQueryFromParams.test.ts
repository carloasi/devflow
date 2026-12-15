import { describe, expect, it } from 'vitest';
import type { QueryParam } from '@/app/types/QueryParam';
import { mergeParamsFromUrl, rewriteQueryFromParams } from './buildFinalUrl';

const edit = (url: string, key: string, value: string): string => {
  const rows = mergeParamsFromUrl(url, [])!.map(r => (r.key === key ? { ...r, value } : r));
  return rewriteQueryFromParams(url, rows);
};
const p = (key: string, value: string, enabled = true): QueryParam => ({ id: key, key, value, enabled });

describe('rewriteQueryFromParams (editar linha da aba Params)', () => {
  it('"?flag" sem valor continua sem "="', () => {
    expect(edit('http://h/a?flag&x=1', 'x', '2')).toBe('http://h/a?flag&x=2');
  });

  it('dar valor a "flag" põe o "="', () => {
    expect(edit('http://h/a?flag&x=1', 'flag', 'on')).toBe('http://h/a?flag=on&x=1');
  });

  it('o fragmento fica', () => {
    expect(edit('http://h/a?x=1#top', 'x', '2')).toBe('http://h/a?x=2#top');
    expect(rewriteQueryFromParams('http://h/a#top', [p('b', '1')])).toBe('http://h/a?b=1#top');
  });

  it('"#" no começo de um valor é valor, não fragmento', () => {
    expect(edit('http://h/a?cor=#fff&x=1', 'x', '2')).toBe('http://h/a?cor=%23fff&x=2');
  });

  it('desmarcar e remarcar "flag" volta sem "="', () => {
    let url = 'http://h/a?flag&x=1';
    let rows = mergeParamsFromUrl(url, [])!;
    rows = rows.map(r => (r.key === 'flag' ? { ...r, enabled: false } : r));
    url = rewriteQueryFromParams(url, rows);
    expect(url).toBe('http://h/a?x=1');
    rows = mergeParamsFromUrl(url, rows) ?? rows;
    rows = rows.map(r => (r.key === 'flag' ? { ...r, enabled: true } : r));
    expect(rewriteQueryFromParams(url, rows)).toBe('http://h/a?flag&x=1');
  });

  it('a marca acompanha o texto da URL', () => {
    const rows = mergeParamsFromUrl('http://h/a?flag', [])!;
    expect(rows[0].bare).toBe(true);
    const typed = mergeParamsFromUrl('http://h/a?flag=', rows)!;
    expect(typed[0]).not.toHaveProperty('bare');
    expect(mergeParamsFromUrl('http://h/a?x=1', [])![0]).not.toHaveProperty('bare');
  });

  it('linha desmarcada sai da URL', () => {
    expect(rewriteQueryFromParams('http://h/a?x=1&y=2', [p('x', '1'), p('y', '2', false)])).toBe('http://h/a?x=1');
  });
});
