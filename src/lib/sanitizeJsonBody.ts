import { stripComments } from 'jsonc-parser';

// O editor de body (HttpBodyEditor.tsx) configura o Monaco com
// `allowComments: true` e `trailingCommas: 'ignore'` só pra deixar o
// usuário digitar/documentar o JSON mais livremente (comentários "//" e
// "/* */", vírgula sobrando antes de "}"/"]") — mas nada disso é JSON
// válido de verdade. Sem limpar antes de usar, o servidor de destino
// recebia esse texto quebrado no body de verdade, e
// JSON.parse(pm.request.body.raw) nos scripts pre/post-response quebrava
// igual (ver "Expected property name or '}' in JSON at position ...").
//
// stripComments (jsonc-parser) é string-aware — não mexe em "//" que
// apareça DENTRO de um valor de string (ex: "http://exemplo.com"), só
// remove comentário de verdade. A vírgula sobrando sai por um regex que
// primeiro consome os textos entre aspas: sem isso, um valor "[a,b,]" ia pro
// servidor como "[a,b]", sem nenhum aviso.
//
// SÓ quando o body é JSON (tirados os comentários, começa com "{" ou "["):
// antes a limpeza valia pra qualquer body, e o "//" de uma URL fora de aspas
// virava comentário — um XML com <url>http://x</url> saía "<url>http:", um
// form "redirect=http://x" saía "redirect=http:". XML, form e texto passam
// intactos.
const STRING_OR_TRAILING_COMMA = /"(?:\\.|[^"\\\r\n])*"|,(\s*[}\]])/g;

export function sanitizeJsonBodyForSend(rawBody: string): string {
  if (!rawBody) return rawBody;
  const withoutComments = stripComments(rawBody);
  const start = withoutComments.trimStart()[0];
  if (start !== '{' && start !== '[') return rawBody;
  return withoutComments.replace(STRING_OR_TRAILING_COMMA, (match, tail?: string) => tail ?? match);
}
