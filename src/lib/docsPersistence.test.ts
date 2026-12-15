import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { buildPushPlan } from '@/lib/sync/pushPlan';
import { mergeTabSave } from '@/lib/sync/tabSaveMerge';
import { applyOverrides } from '@/lib/diffFields';
import { contentPrint } from '@/lib/sync/githubStorage';

// ─────────────────────────────────────────────────────────────────────────
// A documentação (aba Docs) vai pro GitHub e volta: o push leva a
// `description` de requests e pastas no arquivo da collection, a mudança
// dela muda o conteúdo (então conta como alteração a enviar) e o merge do
// salvar junta a doc de um lado com a edição do outro.
// ─────────────────────────────────────────────────────────────────────────

const req = (o: { body?: string; description?: string } = {}): CollectionItem =>
  ({
    id: 'r', name: 'Order', type: 'request', method: 'POST',
    ...(o.description ? { description: o.description } : {}),
    request: { url: '/x', urlexport: { host: [], path: [], raw: '/x' }, headers: [], body: o.body ?? 'b0' },
  }) as CollectionItem;

const collection = (request: CollectionItem, folderDoc?: string) =>
  ({
    id: 'c', name: 'Grupos', type: 'folder',
    item: [{ id: 'f', name: 'Flow 05', type: 'folder', ...(folderDoc ? { description: folderDoc } : {}), item: [request] }],
  }) as unknown as CollectionItem;

describe('Docs no GitHub', () => {
  it('o push leva a documentação da request e da pasta no arquivo da collection', () => {
    const plan = buildPushPlan({
      wsRemotePath: 'ws',
      collections: [collection(req({ description: '## Cria a order' }), 'Objetivo do flow')],
      environments: [],
      markers: null,
      existingPaths: [],
    });
    const content = plan.files[0].content as CollectionItem;
    expect(content.item![0].description).toBe('Objetivo do flow');
    expect(content.item![0].item![0].description).toBe('## Cria a order');
  });

  it('mudar só a documentação muda o conteúdo — o push percebe a alteração', () => {
    expect(contentPrint(collection(req({ description: 'a' })))).not.toBe(contentPrint(collection(req({ description: 'b' }))));
    expect(contentPrint(collection(req(), 'x'))).not.toBe(contentPrint(collection(req())));
  });

  it('salvar a aba: sua doc + o body do colega ficam os dois; doc dos dois lados é conflito', () => {
    const base = req();
    const ok = mergeTabSave({ base, mineBase: base, mine: req({ description: 'minha doc' }), theirs: req({ body: 'colega' }) });
    expect(ok.ok && ok.item.description).toBe('minha doc');
    expect(ok.ok && ok.item.request!.body).toBe('colega');

    const theirsDoc = mergeTabSave({ base, mineBase: base, mine: req({ body: 'meu' }), theirs: req({ description: 'doc do colega' }) });
    expect(theirsDoc.ok && theirsDoc.item.description).toBe('doc do colega');

    const both = mergeTabSave({ base, mineBase: base, mine: req({ description: 'A' }), theirs: req({ description: 'B' }) });
    expect(both.ok).toBe(false);
    expect(!both.ok && both.conflicts).toContain('description');
  });

  it('resolver o conflito pela tela de diff grava (ou apaga) a doc', () => {
    expect(applyOverrides(req(), { description: 'escolhida' }).description).toBe('escolhida');
    expect('description' in applyOverrides(req({ description: 'velha' }), { description: '' })).toBe(false);
  });
});
