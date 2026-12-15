export interface QueryParam {
  id: string
  key: string
  value: string
  enabled: boolean
  /**
   * Veio na URL sem "=" ("?flag"): enquanto continuar sem valor, a tabela
   * devolve "flag", e não "flag=" — muitas APIs leem os dois diferente.
   * Só existe quando true.
   */
  bare?: boolean
}
