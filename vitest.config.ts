import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    // Mesmo alias do tsconfig. Sem isto, qualquer módulo que importe
    // '@/app/types/...' quebra na hora de resolver.
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    // Ambiente Node, não jsdom: estes testes cobrem lógica pura. WebCrypto,
    // que o syncCrypto usa, existe no Node global desde a 18 — não precisa
    // de navegador simulado.
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Sem limite, o vitest abre um processo por núcleo e trava o Windows.
    // O mínimo vai junto: o padrão dele é o nº de núcleos e conflita com o máximo.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
