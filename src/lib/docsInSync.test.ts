import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { diffCollection } from './commitDiff';
import { itemText } from './sync/discardChange';
import { changedFieldLabels } from './unsavedChanges';
import { applyFieldOverride, isEditableField, isJsonField, parseFieldValue } from './diffFields';

// ─────────────────────────────────────────────────────────────────────────
// A documentação (aba Docs) nas telas do GitHub Sync: o histórico de
// commits, o texto completo do item na Central e o aviso de fechar a aba.
// ─────────────────────────────────────────────────────────────────────────

const req = (description?: string): CollectionItem =>
  ({
    id: 'r', name: 'Order', type: 'request', method: 'POST',
    ...(description ? { description } : {}),
    request: { url: '/x', urlexport: { host: [], path: [], raw: '/x' }, headers: [], body: '{}' },
  }) as CollectionItem;
const col = (request: CollectionItem, folderDoc?: string) =>
  ({ id: 'c', name: 'Grupos', type: 'folder', ...(folderDoc ? { description: folderDoc } : {}), item: [request] }) as unknown as CollectionItem;

describe('histórico de commits', () => {
  it('commit só de doc mostra a mudança (não "re-saved with no content changes")', () => {
    const changes = diffCollection(col(req('## Para que serve\nCria a order.')), col(req('## Para que serve\nCria a order paga.')));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'modified', name: 'Order' });
    const docs = changes[0].fields.find(f => f.field === 'Docs')!;
    expect(docs.lines!.some(l => l.type === 'add' && l.text.includes('Cria a order paga.'))).toBe(true);
  });

  it('doc da pasta, doc nova e doc apagada também aparecem', () => {
    const folderChange = diffCollection(col(req(), 'Objetivo antigo'), col(req(), 'Objetivo novo'));
    expect(folderChange[0]).toMatchObject({ itemType: 'collection', fields: [{ field: 'Docs', before: 'Objetivo antigo', after: 'Objetivo novo' }] });
    expect(diffCollection(col(req('Doc')), col(req()))[0].fields).toEqual([{ field: 'Docs', before: 'Doc', after: '' }]);
    const added = diffCollection(col(req()), { ...col(req()), item: [req(), { ...req('## Uso\nReserva.'), id: 'n', name: 'Nova' }] });
    expect(added.find(c => c.name === 'Nova')!.fields).toContainEqual({ field: 'Docs', after: 'Reserva.' });
  });

  it('sem mudança de doc, nada de "Docs"', () => {
    expect(diffCollection(col(req('Igual')), col(req('Igual')))).toEqual([]);
  });
});

describe('Central de sincronização: o item inteiro como texto', () => {
  it('request e pasta trazem a doc', () => {
    expect(itemText(req('Cria a order.'))).toContain('Docs:\nCria a order.');
    expect(itemText(col(req(), 'Objetivo do flow'))).toContain('Docs:\nObjetivo do flow');
    expect(itemText(req())).not.toContain('Docs:');
  });
});

describe('conflito de doc no diff/merge do sync', () => {
  it('a doc é texto editável (merge à mão, como body e scripts) e o valor editado é gravado', () => {
    expect(isEditableField('description')).toBe(true);
    expect(isJsonField('description')).toBe(false);
    expect(parseFieldValue('description', '## Juntei as duas\nTexto')).toEqual({ ok: true, value: '## Juntei as duas\nTexto' });
    const folder = { id: 'f', name: 'Flow', type: 'folder', description: 'minha', item: [] } as unknown as CollectionItem;
    expect(applyFieldOverride(folder, 'description', 'juntada').description).toBe('juntada');
    expect('description' in applyFieldOverride(req('x'), 'description', '')).toBe(false);
  });
});

describe('aviso de fechar a aba', () => {
  it('a doc alterada aparece como "Docs"', () => {
    expect(changedFieldLabels(req('a'), req('b'))).toEqual(['Docs']);
  });
});
