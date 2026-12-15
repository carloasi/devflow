import { describe, expect, it } from 'vitest';
import { responseFile } from './responseFile';

const name = (headers: Record<string, string>, isBinary = false, url = 'http://h/orders/report') => responseFile(headers, url, isBinary).name;
const cd = (value: string, type = 'application/pdf') => ({ 'content-disposition': value, 'content-type': type });

describe('responseFile', () => {
  it('filename* sozinho: o nome decodificado, e ele vence o filename', () => {
    expect(name(cd("attachment; filename*=UTF-8''relat%C3%B3rio.pdf"))).toBe('relatório.pdf');
    expect(name(cd("attachment; filename=a.pdf; filename*=UTF-8''%C3%A1.pdf"))).toBe('á.pdf');
    expect(name(cd("attachment; filename*=ISO-8859-1''caf%E9.pdf"))).toBe('café.pdf');
  });
  it('nome entre aspas com apóstrofo e ponto e vírgula', () => {
    expect(name(cd(`attachment; filename="copo d'agua; 1.pdf"`))).toBe("copo d'agua; 1.pdf");
  });
  it('nome sem extensão ganha a do tipo, e não vira a extensão', () => {
    expect(responseFile(cd('attachment; filename=report'), '', true)).toMatchObject({ name: 'report.pdf', ext: 'pdf' });
  });
  it('sem caminho nem caractere que o Windows recusa', () => {
    expect(name(cd('attachment; filename="..\\..\\a:b?.pdf"'))).toBe('a_b_.pdf');
  });
  it('sem Content-Disposition: fim da URL e o tipo da resposta', () => {
    expect(name({ 'content-type': 'application/json; charset=utf-8' })).toBe('report.json');
    expect(name({ 'content-type': 'application/octet-stream' }, true)).toBe('report.bin');
    expect(name({}, false, '{{base}}/x')).toBe('response.txt');
  });
});
