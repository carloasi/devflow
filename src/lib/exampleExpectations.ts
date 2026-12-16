// "Save as example" no painel de resposta: além de guardar a resposta, o
// example ganha no Post-response testes que dizem que AQUELE é o
// comportamento esperado — o status que veio e, se o body é JSON, o formato
// dele (os campos do topo, ou que é uma lista). Assim o "Try" do example
// já valida se a API continua respondendo do mesmo jeito.
//
// Só a estrutura, nunca os valores: ids, datas e tokens mudam a cada chamada,
// e um teste que compara o body inteiro falharia sempre.

/** Quantos campos do topo viram assert, no máximo. */
const MAX_FIELDS = 30

const MARKER = '// Expected behavior'

function jsonOf(body: unknown): unknown {
  if (typeof body !== 'string') return body
  const text = body.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Os pm.test(...) do comportamento esperado para uma resposta. */
export function expectedBehaviorTests(
  status: number,
  body: unknown,
  isBinary = false
): string {
  const tests = [
    `pm.test(${JSON.stringify(`Status code is ${status}`)}, function () {\n    pm.response.to.have.status(${status});\n});`,
  ]

  const json = isBinary ? undefined : jsonOf(body)
  if (Array.isArray(json)) {
    tests.push(
      'pm.test("Response is a list", function () {\n    pm.expect(pm.response.json()).to.be.an("array");\n});'
    )
  } else if (json && typeof json === 'object') {
    const keys = Object.keys(json).slice(0, MAX_FIELDS)
    if (keys.length > 0) {
      const lines = keys.map(k => `    pm.expect(jsonData).to.have.property(${JSON.stringify(k)});`)
      tests.push(
        `pm.test("Response has the expected fields", function () {\n    const jsonData = pm.response.json();\n${lines.join('\n')}\n});`
      )
    }
  }

  return `${MARKER} (saved with this example)\n${tests.join('\n\n')}`
}

/**
 * Junta os testes ao Post-response que a request já tinha. Um script que já
 * traz o bloco (a request nasceu do Try de outro example) tem o bloco trocado:
 * o antigo exigia o status do outro example.
 */
export function withExpectedBehavior(script: string | undefined, tests: string): string {
  // Sem isto, ter clicado "Add as expected" na aba antes de "Save as example"
  // deixava os dois blocos no example salvo, com pm.test de mesmo nome
  // duplicado — expectedBehaviorTests já cobre status e campos; esta junta
  // nunca sabia trocar o bloco do outro mecanismo (marcador diferente).
  const current = stripExpectedResponseBlock((script ?? '').trimEnd())
  const replaced = replaceExpectedBehavior(current, tests)
  if (replaced !== null) return replaced
  return current ? `${current}\n\n${tests}` : tests
}

const BEHAVIOR_HEADER = `${MARKER} (saved with this example)`
/** Os pm.test que o próprio expectedBehaviorTests escreve — e só eles. */
const GENERATED_BEHAVIOR_TEST = /^pm\.test\("(Status code is \d+|Response is a list|Response has the expected fields)"/

/**
 * "Update example": a resposta do example muda, então os testes dele têm que
 * mudar junto — senão o próximo Try falha no status antigo. Troca o bloco
 * gerado por outro, sem tocar no que o usuário escreveu antes ou depois: o
 * bloco termina no último pm.test que tem a cara exata dos gerados.
 * null = o script não tem o bloco (o usuário tirou, ou nunca teve).
 */
export function replaceExpectedBehavior(script: string | undefined, tests: string): string | null {
  const lines = (script ?? '').split(/\r?\n/)
  const start = lines.findIndex(line => line.trim() === BEHAVIOR_HEADER)
  if (start === -1) return null
  let end = start + 1
  for (;;) {
    let next = end
    while (next < lines.length && lines[next].trim() === '') next++
    if (next >= lines.length || !GENERATED_BEHAVIOR_TEST.test(lines[next])) break
    let close = next
    while (close < lines.length && lines[close] !== '});') close++
    if (close >= lines.length) break
    end = close + 1
  }
  return [...lines.slice(0, start), ...tests.split('\n'), ...lines.slice(end)].join('\n')
}

// ── "Add as expected" no painel de resposta ──
//
// A mesma ideia, direto no Post-response da aba (sem salvar example): a
// resposta que acabou de chegar vira o esperado. Além de status e campos,
// leva o CÓDIGO de erro do body ("notifications"/"errors" com "code", ex.
// CreditPayment.NotEnabled) — ao contrário de ids e datas, ele é estável e é
// justamente o que diz qual cenário de erro aconteceu.
//
// Fica entre um marcador de início e um de fim: clicar de novo (a API mudou,
// ou o cenário era outro) troca o bloco em vez de empilhar outro.

const RESPONSE_START = '// Expected response'
const RESPONSE_END = '// End of expected response'
const MAX_CODES = 10

/** Os códigos de erro do body, e em que lista eles estão. */
export function errorCodesOf(body: unknown): { list: string; codes: string[] } | null {
  const json = jsonOf(body)
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  for (const list of ['notifications', 'errors']) {
    const items = (json as Record<string, unknown>)[list]
    if (!Array.isArray(items)) continue
    const codes = [
      ...new Set(
        items
          .map(i => (i && typeof i === 'object' ? (i as Record<string, unknown>).code : undefined))
          .filter((c): c is string => typeof c === 'string' && c.length > 0)
      ),
    ].slice(0, MAX_CODES)
    if (codes.length) return { list, codes }
  }
  return null
}

/** O bloco de testes "esta resposta é a esperada": status, campos do topo e códigos de erro. */
export function expectedResponseTests(status: number, body: unknown, isBinary = false): string {
  const structure = expectedBehaviorTests(status, body, isBinary).split('\n').slice(1).join('\n')
  const tests = [structure]
  const errors = isBinary ? null : errorCodesOf(body)
  if (errors) {
    tests.push(
      `var __codes = ((pm.response.json() || {})[${JSON.stringify(errors.list)}] || []).map(function (x) { return x && x.code; });`
    )
    for (const code of errors.codes) {
      tests.push(
        `pm.test(${JSON.stringify(`Error code is ${code}`)}, function () {\n    pm.expect(__codes).to.include(${JSON.stringify(code)});\n});`
      )
    }
  }
  return `${RESPONSE_START} (status ${status}, captured from a real response)\n${tests.join('\n\n')}\n${RESPONSE_END}`
}

// O cabeçalho inteiro do bloco — um comentário do usuário que só COMEÇA
// igual ("// Expected response time < 2s") não pode ser confundido com ele.
const RESPONSE_HEADER = /\/\/ Expected response \(status \d+, captured from a real response\)/

/** Põe o bloco no Post-response: troca o anterior, se houver; senão, no fim. */
export function withExpectedResponse(script: string | undefined, block: string): string {
  const current = (script ?? '').trimEnd()
  const start = current.search(RESPONSE_HEADER)
  const end = start === -1 ? -1 : current.indexOf(RESPONSE_END, start)
  if (start !== -1 && end !== -1) {
    return `${current.slice(0, start)}${block}${current.slice(end + RESPONSE_END.length)}`.trimEnd()
  }
  return current ? `${current}\n\n${block}` : block
}

/** Tira o bloco do "Add as expected" (ver withExpectedResponse) — usado por withExpectedBehavior. */
function stripExpectedResponseBlock(script: string): string {
  const start = script.search(RESPONSE_HEADER)
  if (start === -1) return script
  const end = script.indexOf(RESPONSE_END, start)
  if (end === -1) return script
  return (script.slice(0, start) + script.slice(end + RESPONSE_END.length)).trim()
}
