import { describe, expect, it } from 'vitest';
import type { GrpcRequestData } from '@/app/types/Grpc';
import { buildGrpcurlCommand } from './grpcurl';

const command = (over: Partial<GrpcRequestData>, host = 'https://x:443') =>
  buildGrpcurlCommand({ target: '{{h}}', useTls: false, metadata: [], message: '{}', method: 'a.S/M', ...over } as GrpcRequestData, t => t.replace('{{h}}', host));

// A mesma regra da chamada (grpc.rs): o esquema do endereço final vence o botão TLS.
describe('grpcurl: TLS', () => {
  it('https:// vindo de uma variável não leva -plaintext', () => {
    expect(command({})).toBe('grpcurl x:443 a.S/M');
    expect(command({ insecureTls: true })).toBe('grpcurl -insecure x:443 a.S/M');
  });
  it('http:// vai sem TLS mesmo com o botão ligado', () => {
    expect(command({ useTls: true }, 'http://x:80')).toBe('grpcurl -plaintext x:80 a.S/M');
  });
  it('sem esquema vale o botão', () => {
    expect(command({}, 'x:80')).toBe('grpcurl -plaintext x:80 a.S/M');
    expect(command({ useTls: true }, 'x:443')).toBe('grpcurl x:443 a.S/M');
  });
});

describe('grpcurl: mensagem', () => {
  it('compacta sem arredondar id grande nem decimal', () => {
    expect(command({ message: '{\n  "id": 98765432109876543210,\n  "price": 99.90\n}' })).toBe(
      `grpcurl -d '{"id":98765432109876543210,"price":99.90}' x:443 a.S/M`
    );
  });
});
