import { CollectionItem } from '@/app/types/CollectionItem'
import { sanitizeJsonBodyForSend } from '@/lib/sanitizeJsonBody'
import { curlDataFlag, curlHeader, curlMethodFlag, redactSecretValue } from '@/lib/codeSnippets'
import { replacePathParams } from '@/lib/pathParams'
import { buildGrpcurlCommand } from '@/components/Grpc/grpcurl'
import { emptyGrpcRequest } from '@/app/types/Grpc'
import { getItemUrl } from './tree.utils'

// "Copy URL" / "Copy as cURL" direto da árvore, a partir da request SALVA
// (não da aba aberta — o generateCurl do AppLayout depende da aba ativa).
// Resolve path params (:id) e variáveis {{env}} do environment ativo, igual
// ao que é enviado de verdade; variável sem valor fica como {{nome}}.

function replaceEnv(text: string, env: Record<string, string>): string {
  let result = text
  // Várias passadas: variável cujo valor referencia outra variável.
  for (let i = 0; i < 10; i++) {
    let changed = false
    result = result.replace(/\{\{(.*?)\}\}/g, (match, key: string) => {
      const k = key.trim()
      if (!(k in env)) return match
      changed = true
      return env[k]
    })
    if (!changed) break
  }
  return result
}

/** A URL da request, ou o endereço do servidor quando ela é gRPC. */
export function buildItemUrl(item: CollectionItem, env: Record<string, string>): string {
  if (item.protocol === 'grpc') return replaceEnv(item.grpc?.target ?? '', env).trim()
  const pathVars = item.request?.urlexport?.variable ?? []
  const withPath = replacePathParams(getItemUrl(item), (name) =>
    pathVars.find((v) => v.key === name && v.enabled !== false)?.value || undefined
  )
  return replaceEnv(withPath, env)
}

/** "Copy as grpcurl": o cURL não fala gRPC (saía `curl ''`). */
export function buildItemGrpcurl(item: CollectionItem, env: Record<string, string>): string {
  return buildGrpcurlCommand({ ...emptyGrpcRequest(), ...item.grpc }, text => replaceEnv(text, env))
}

const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`

export function buildItemCurl(
  item: CollectionItem,
  env: Record<string, string>,
  redactSecrets = false
): string {
  const req = item.request
  const method = item.method || 'GET'
  const bodyType = req?.bodyType ?? (req?.body ? 'raw' : 'none')
  const withBody = bodyType !== 'none' && !!req?.body?.trim()
  const methodFlag = curlMethodFlag(method, withBody)
  const parts = [`curl --location${methodFlag ? ` ${methodFlag}` : ''} ${shellQuote(buildItemUrl(item, env))}`]

  let hasAuthorizationHeader = false
  for (const h of req?.headers ?? []) {
    const key = replaceEnv(h.key ?? '', env).trim()
    if (h.enabled === false || !key) continue
    if (key.toLowerCase() === 'authorization') hasAuthorizationHeader = true
    const value = replaceEnv(h.value ?? '', env)
    parts.push(`--header ${shellQuote(curlHeader(key, redactSecrets ? redactSecretValue(value) : value))}`)
  }

  // Um Authorization escrito à mão na tabela de Headers continua valendo:
  // sem isso, Bearer/Basic entravam DE NOVO aqui, e o cURL saía com dois
  // --header Authorization — um com o valor editado, outro com o token
  // antigo da aba Authorization (mesma regra do Send, em defaultHeaders.ts).
  const auth = req?.auth
  if (hasAuthorizationHeader) {
    // nada: o header já foi escrito acima.
  } else if (auth?.type === 'bearer' && auth.token?.trim()) {
    const token = replaceEnv(auth.token, env)
    parts.push(`--header ${shellQuote(`Authorization: Bearer ${redactSecrets ? redactSecretValue(token) : token}`)}`)
  } else if (auth?.type === 'basic' && (auth.username || auth.password)) {
    parts.push(`--user ${shellQuote(`${replaceEnv(auth.username ?? '', env)}:${replaceEnv(auth.password ?? '', env)}`)}`)
  } else if (auth?.type === 'apikey' && auth.key?.trim()) {
    const value = replaceEnv(auth.value ?? '', env)
    parts.push(`--header ${shellQuote(curlHeader(auth.key, redactSecrets ? redactSecretValue(value) : value))}`)
  }

  if (withBody) {
    const body = sanitizeJsonBodyForSend(replaceEnv(req!.body!, env))
    parts.push(`${curlDataFlag(body)} ${shellQuote(body)}`)
  }

  return parts.join(' \\\n')
}
