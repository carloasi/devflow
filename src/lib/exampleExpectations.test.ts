import { describe, expect, it } from 'vitest'
import { errorCodesOf, expectedBehaviorTests, expectedResponseTests, replaceExpectedBehavior, withExpectedBehavior, withExpectedResponse } from './exampleExpectations'

describe('expectedBehaviorTests', () => {
  it('asserts the status and the top-level fields of a JSON object', () => {
    const code = expectedBehaviorTests(201, { id: 'x', "na\"me": 1 })
    expect(code).toContain('pm.response.to.have.status(201);')
    expect(code).toContain('pm.test("Status code is 201"')
    expect(code).toContain('pm.expect(jsonData).to.have.property("id");')
    expect(code).toContain('pm.expect(jsonData).to.have.property("na\\"me");')
    // Valores ficam de fora: mudam a cada chamada.
    expect(code).not.toContain("'x'")
  })

  it('parses a JSON string body', () => {
    expect(expectedBehaviorTests(400, '{"errors": []}')).toContain('to.have.property("errors")')
  })

  it('asserts a list for an array body', () => {
    const code = expectedBehaviorTests(200, [{ a: 1 }])
    expect(code).toContain('to.be.an("array")')
    expect(code).not.toContain('have.property')
  })

  it('only checks the status for text, binary, empty or empty-object bodies', () => {
    for (const [body, binary] of [['plain text', false], ['{"a":1}', true], ['', false], [null, false], [{}, false]] as const) {
      const code = expectedBehaviorTests(204, body, binary)
      expect(code).toContain('have.status(204)')
      expect(code.match(/pm\.test\(/g)).toHaveLength(1)
    }
  })

  it('produces a script that runs and passes against the same response', () => {
    const body = { id: 1, items: [] }
    const results: Record<string, boolean> = {}
    const pm = {
      test(name: string, fn: () => void) {
        try { fn(); results[name] = true } catch { results[name] = false }
      },
      response: {
        json: () => body,
        to: { have: { status: (s: number) => { if (s !== 200) throw new Error('status') } } },
      },
      expect: (v: Record<string, unknown>) => ({
        to: { have: { property: (k: string) => { if (!(k in v)) throw new Error(k) } } },
      }),
    }
    new Function('pm', expectedBehaviorTests(200, body))(pm)
    expect(results).toEqual({ 'Status code is 200': true, 'Response has the expected fields': true })
  })
})

describe('withExpectedBehavior', () => {
  const tests = expectedBehaviorTests(200, {})

  it('appends after the existing script', () => {
    expect(withExpectedBehavior('console.log(1);\n\n', tests)).toBe(`console.log(1);\n\n${tests}`)
  })

  it('uses the tests alone when there is no script', () => {
    expect(withExpectedBehavior(undefined, tests)).toBe(tests)
    expect(withExpectedBehavior('  ', tests)).toBe(tests)
  })

  it('replaces the block of another example instead of keeping its status', () => {
    const next = expectedBehaviorTests(404, {})
    expect(withExpectedBehavior(tests, next)).toBe(next)
    expect(withExpectedBehavior(`a();\n${tests}\nb();`, next)).toBe(`a();\n${next}\nb();`)
  })

  it('a comment of the user that looks like the marker does not block the tests', () => {
    const own = '// Expected behavior: 2 retries'
    expect(withExpectedBehavior(own, tests)).toBe(`${own}\n\n${tests}`)
  })

  // "Add as expected" na aba antes de "Save as example" não pode deixar os
  // dois blocos no example salvo, com pm.test de mesmo nome duplicado.
  it('tira o bloco do "Add as expected" em vez de empilhar em cima dele', () => {
    const addedAsExpected = withExpectedResponse(undefined, expectedResponseTests(201, { a: 1 }))
    expect(withExpectedBehavior(addedAsExpected, tests)).toBe(tests)
    expect(withExpectedBehavior(`x();\n${addedAsExpected}`, tests)).toBe(`x();\n\n${tests}`)
  })
})

describe('expectedResponseTests (botão "Add as expected")', () => {
  const body = '{"notifications":[{"code":"CreditPayment.NotEnabled","message":"Credit payment is not enabled for this organization."}]}'

  it('status, campos e o código de erro — sem a mensagem', () => {
    const code = expectedResponseTests(404, body)
    expect(code).toContain('pm.response.to.have.status(404);')
    expect(code).toContain('to.have.property("notifications")')
    expect(code).toContain('pm.test("Error code is CreditPayment.NotEnabled"')
    expect(code).not.toContain('Credit payment is not enabled')
    expect(code.startsWith('// Expected response (status 404')).toBe(true)
    expect(code.endsWith('// End of expected response')).toBe(true)
  })

  it('acha códigos em "errors" também, sem repetir', () => {
    expect(errorCodesOf({ errors: [{ code: 'A' }, { code: 'A' }, { code: 'B' }, {}] })).toEqual({ list: 'errors', codes: ['A', 'B'] })
    expect(errorCodesOf({ id: 1 })).toBeNull()
    expect(errorCodesOf('texto')).toBeNull()
  })

  it('roda e passa contra a mesma resposta', () => {
    const json = JSON.parse(body)
    const results: Record<string, boolean> = {}
    const pm = {
      test(name: string, fn: () => void) {
        try { fn(); results[name] = true } catch { results[name] = false }
      },
      response: {
        json: () => json,
        to: { have: { status: (s: number) => { if (s !== 404) throw new Error('status') } } },
      },
      expect: (v: unknown) => ({
        to: {
          have: { property: (k: string) => { if (!(k in (v as object))) throw new Error(k) } },
          include: (x: unknown) => { if (!(v as unknown[]).includes(x)) throw new Error(String(x)) },
        },
      }),
    }
    new Function('pm', expectedResponseTests(404, body))(pm)
    expect(results).toEqual({
      'Status code is 404': true,
      'Response has the expected fields': true,
      'Error code is CreditPayment.NotEnabled': true,
    })
  })

  it('clicar de novo troca o bloco; o resto do script fica', () => {
    const first = withExpectedResponse('pm.environment.set("x", 1);', expectedResponseTests(404, body))
    const second = withExpectedResponse(`${first}\n\nconsole.log("depois");`, expectedResponseTests(200, '{"id":1}'))
    expect(second).toContain('pm.environment.set("x", 1);')
    expect(second).toContain('console.log("depois");')
    expect(second).toContain('have.status(200)')
    expect(second).not.toContain('have.status(404)')
    expect(second.match(/\/\/ Expected response/g)).toHaveLength(1)
    expect(withExpectedResponse('', 'B')).toBe('B')
  })
})

describe('replaceExpectedBehavior ("Update example" leva os testes junto)', () => {
  const old = expectedBehaviorTests(200, { id: 1, name: 'x' })
  const fresh = expectedBehaviorTests(404, { notifications: [] })

  it('troca o bloco gerado e mantém o que o usuário escreveu antes e depois', () => {
    const script = `pm.environment.set("a", 1);\n\n${old}\n\nconsole.log("depois");`
    const next = replaceExpectedBehavior(script, fresh)!
    expect(next).toContain('pm.environment.set("a", 1);')
    expect(next).toContain('console.log("depois");')
    expect(next).toContain('have.status(404)')
    expect(next).not.toContain('have.status(200)')
    expect(next).not.toContain('to.have.property("name")')
    expect(next.match(/Expected behavior/g)).toHaveLength(1)
  })

  it('um pm.test do usuário logo depois do bloco não é engolido', () => {
    const script = `${old}\n\npm.test("Meu teste", function () {\n    pm.expect(1).to.equal(1);\n});`
    expect(replaceExpectedBehavior(script, fresh)).toContain('pm.test("Meu teste"')
  })

  it('sem o bloco (o usuário tirou): null — nada é recolocado', () => {
    expect(replaceExpectedBehavior('console.log(1);', fresh)).toBeNull()
    expect(replaceExpectedBehavior(undefined, fresh)).toBeNull()
  })
})

describe('withExpectedResponse não confunde um comentário do usuário com o bloco', () => {
  it('"// Expected response time < 2s" antes do bloco fica intacto, com o código entre eles', () => {
    const body = '{"notifications":[{"code":"A"}]}'
    const block404 = expectedResponseTests(404, body)
    const script = `// Expected response time < 2s\npm.test("tempo", () => {});\n\n${block404}`
    const next = withExpectedResponse(script, expectedResponseTests(200, '{"id":1}'))
    expect(next).toContain('// Expected response time < 2s')
    expect(next).toContain('pm.test("tempo"')
    expect(next).toContain('have.status(200)')
    expect(next).not.toContain('have.status(404)')
  })
})
