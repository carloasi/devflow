import { describe, expect, it } from 'vitest';
import { diffCollection, diffEnvironment, prettySides } from './commitDiff';

describe('commit history — whole-file diff hides what the summary hides', () => {
  const env = (secret: string, url = 'https://x') => ({
    id: 'e',
    name: 'Dev',
    values: [
      { key: 'client_secret', value: secret, type: 'default' },
      { key: 'other', value: 'TYPED-SECRET', type: 'secret' },
      { key: 'url', value: url, type: 'default' },
    ],
  });

  it('environment secrets: hidden, but still shown as changed or not', () => {
    const { beforeText, afterText } = prettySides(env('OLD'), JSON.stringify(env('NEW')));
    expect(`${beforeText}${afterText}`).not.toMatch(/OLD|NEW|TYPED-SECRET/);
    expect(beforeText).toContain('https://x');
    const values = (text: string | null) => JSON.parse(text!).values.map((v: { value: string }) => v.value);
    const [secretBefore, sameBefore] = values(beforeText);
    const [secretAfter, sameAfter] = values(afterText);
    expect(secretBefore).not.toBe(secretAfter);
    expect(sameBefore).toBe(sameAfter);
  });

  it('auth, sensitive headers and saved responses: hidden; references and the rest stay', () => {
    const { afterText } = prettySides(null, {
      id: 'c',
      starred: true,
      auth: { type: 'bearer', bearer: [{ key: 'token', value: 'LEAK1' }] },
      item: [
        {
          id: 'r',
          request: {
            auth: { type: 'basic', username: 'LEAK2', password: 'LEAK3', token: '{{token}}' },
            headers: [{ key: 'Authorization', value: 'LEAK4', enabled: true }, { key: 'X-Api-Key', value: 'LEAK6{{suffix}}' }, { key: 'Accept', value: 'text/plain', enabled: true }],
          },
        },
        { id: 'x', example: { headers: [{ key: 'Set-Cookie', value: 'LEAK5' }], body: 'ok' } },
      ],
    });
    expect(afterText).not.toMatch(/LEAK|starred/);
    for (const kept of ['"basic"', '{{token}}', 'text/plain', '"ok"', 'Set-Cookie']) expect(afterText).toContain(kept);
  });

  it('a side that does not exist stays null', () => {
    expect(prettySides(null, undefined)).toEqual({ beforeText: null, afterText: null });
  });
});

describe('commit history — changes that used to read as "no content changes"', () => {
  it('the description of a variable', () => {
    const env = (description: string) => ({ id: 'e', name: 'Dev', values: [{ key: 'url', value: 'x', description }] });
    expect(diffEnvironment(env('a'), env('b'))[0].fields).toEqual([{ field: 'Description', before: 'a', after: 'b' }]);
    expect(diffEnvironment(env('a'), env('a'))).toEqual([]);
  });

  it('markers on an item, and their notes', () => {
    const node = (markers?: string[], note?: string) => [
      { id: 'r', name: 'r', type: 'request', request: { url: '/' }, ...(markers && { markers }), ...(note && { markerNotes: { m1: note } }) },
    ];
    expect(diffCollection(node(['m1']), node(['m2', 'm3']))[0].fields).toEqual([{ field: 'Markers', after: '2 added, 1 removed' }]);
    expect(diffCollection(node(['m1'], 'old'), node(['m1'], 'new'))[0].fields).toEqual([{ field: 'Marker notes', before: 'old', after: 'new' }]);
    expect(diffCollection(node(['m1', 'm2']), node(['m2', 'm1']))).toEqual([]);
  });
});
