export interface TestResult {
  name: string;
  passed: boolean;
  message: string;
  /**
   * De qual script veio. Ausente = Post-response (resultados antigos, e o
   * caso comum). Importa pro veredito: só teste do Post-response olhou a
   * resposta, então só ele pode dizer que um 4xx/5xx era o esperado.
   */
  phase?: 'pre-request' | 'post-response';
}
