import { describe, expect, it } from 'vitest';
import type { Tab } from '@/app/types/Tab';
import { closeSavedStreams } from './grpcStream';
import { sameSessionTabs } from './tabSessions';

const tab = (extra: object) => ({ id: 'x', name: 'n', protocol: 'grpc', response: null, ...extra }) as unknown as Tab;

describe('gRPC nas abas salvas', () => {
  it('stream aberto quando o app fechou volta encerrado', () => {
    const [open, plain] = closeSavedStreams([tab({ grpcStream: { streamId: 's', active: true, events: [1] } }), tab({})]);
    expect(open.grpcStream).toMatchObject({ streamId: 's', active: false, events: [1] });
    expect(plain).toEqual(tab({}));
  });
  it('resposta gRPC não conta como alteração do grupo', () => {
    expect(sameSessionTabs([tab({ grpcResult: { response: 'x' }, grpcStream: { active: false } })], [tab({})])).toBe(true);
  });
});
