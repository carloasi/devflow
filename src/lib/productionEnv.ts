// Environment com cara de produção, pelo nome: rodar ali cria dados reais.
// Usada pelo MCP (a execução pedida por um agente sempre pergunta) e pelo
// "Run again in…" do Runner.

// "envprod" e "PROD2" também; "product" e "produtos" não.
const PRODUCTION_ENV = /(prod|prd)(?![a-zà-ÿ])|produ(ction|[cç][aã]o)|(^|[^a-z])live([^a-z]|$)/i;
// "pre-prod", "non-prod", "não-prod": o nome tem "prod", mas diz justamente
// que NÃO é produção. Barrá-los ensinava o agente a mandar confirmProduction
// sempre — e a trava deixava de valer quando importa.
const NOT_PRODUCTION_ENV = /(pre|non|n[aã]o)[-_ ]?(prod|prd|production|produ[cç][aã]o)/i;

export function looksLikeProduction(name: string): boolean {
  return PRODUCTION_ENV.test(name) && !NOT_PRODUCTION_ENV.test(name);
}
