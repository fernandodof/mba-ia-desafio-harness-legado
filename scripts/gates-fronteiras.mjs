// G5, G7 e G8 do comando de gates, lidos na árvore sintática do TypeScript: comentário e texto não contam.
// shortcut: não segue caminho montado só em tempo de execução (import(nome), eval) nem arquivo fora de api/ e web/
// que reexporte; seguir o grafo de imports se isso aparecer.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export function fronteiras(ROOT, codigo) {
  const ts = createRequire(path.join(ROOT, 'api/package.json'))('typescript')

  function ler(arquivo) {
    return ts.createSourceFile(arquivo, readFileSync(path.join(ROOT, arquivo), 'utf8'), ts.ScriptTarget.Latest, true)
  }

  function percorrer(no, visitar) {
    visitar(no)
    ts.forEachChild(no, (filho) => percorrer(filho, visitar))
  }

  // parênteses, "as", "!" e afins não mudam o valor
  const envolve = (no) =>
    ts.isParenthesizedExpression(no) ||
    ts.isAsExpression(no) ||
    ts.isNonNullExpression(no) ||
    ts.isSatisfiesExpression(no) ||
    ts.isTypeAssertionExpression(no)

  // [acesso, nome] quando o nó só é usado para ler um membro de nome fixo: x.nome, x?.['nome'], typeof x.nome
  function membro(no) {
    while (envolve(no.parent)) no = no.parent
    const pai = no.parent
    if (ts.isPropertyAccessExpression(pai) && pai.expression === no) return [pai, pai.name.text]
    if (ts.isElementAccessExpression(pai) && pai.expression === no && ts.isStringLiteralLike(pai.argumentExpression)) {
      return [pai, pai.argumentExpression.text]
    }
    if (ts.isQualifiedName(pai) && pai.left === no) return [pai, pai.right.text]
    return []
  }

  // o identificador usa o valor, ou é só o nome de uma declaração, propriedade etc.?
  function referencia(no) {
    const pai = no.parent
    if (ts.isShorthandPropertyAssignment(pai)) return true
    if (ts.isQualifiedName(pai)) return pai.left === no
    return pai.name !== no && pai.propertyName !== no
  }

  // parte fixa de um caminho: 'a', `a/${x}`, 'a/' + x
  function texto(no) {
    if (!no) return ''
    if (envolve(no)) return texto(no.expression)
    if (ts.isStringLiteralLike(no)) return no.text
    if (ts.isTemplateExpression(no)) return no.head.text
    if (ts.isBinaryExpression(no) && no.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return texto(no.left) + texto(no.right)
    }
    return ''
  }

  // todo módulo citado: import, export from, require, import(), tipos import(), declare module, /// <reference>
  function imports(sf) {
    const carregadores = new Set(['require'])
    percorrer(sf, (no) => {
      if (!ts.isVariableDeclaration(no) || !no.initializer || !ts.isIdentifier(no.name)) return
      if (/^(require$|([\w$]+\.)?createRequire\()/.test(no.initializer.getText())) carregadores.add(no.name.text)
    })
    const carrega = (alvo) =>
      alvo.kind === ts.SyntaxKind.ImportKeyword ||
      carregadores.has(alvo.getText()) ||
      /^((module|globalThis)\.require|require\.resolve|import\.meta\.glob|(vi|jest)\.(mock|doMock|importActual|importMock|requireActual|requireMock))$|createRequire\(.*\)$/s.test(
        alvo.getText(),
      )
    const achados = []
    const citar = (no, alvo) => {
      if (texto(alvo)) achados.push({ no, modulo: texto(alvo) })
    }
    percorrer(sf, (no) => {
      if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no)) citar(no, no.moduleSpecifier)
      else if (ts.isExternalModuleReference(no)) citar(no, no.expression)
      else if (ts.isImportTypeNode(no) && ts.isLiteralTypeNode(no.argument)) citar(no, no.argument.literal)
      else if (ts.isModuleDeclaration(no) && ts.isStringLiteral(no.name)) citar(no, no.name)
      else if (ts.isCallExpression(no) && carrega(no.expression)) {
        const [primeiro] = no.arguments
        const alvos = primeiro && ts.isArrayLiteralExpression(primeiro) ? primeiro.elements : [primeiro]
        for (const alvo of alvos) citar(no, alvo)
      }
    })
    for (const ref of sf.typeReferenceDirectives) achados.push({ modulo: ref.fileName })
    for (const ref of sf.referencedFiles) achados.push({ modulo: `./${ref.fileName}` })
    return achados
  }

  // process.env em api/src: o objeto process só pode ser usado para ler um membro fixo que não seja env.
  // Assim apelido, desestruturação e chave calculada caem sem precisar seguir variáveis.
  function lerProcessEnv(sf) {
    const achados = []
    const conferirProcess = (no) => {
      const [, nome] = membro(no)
      if (nome === undefined || nome === 'env') achados.push(no)
    }
    percorrer(sf, (no) => {
      if (!ts.isIdentifier(no) || !referencia(no)) return
      if (no.text === 'process') conferirProcess(no)
      else if (no.text === 'globalThis' || no.text === 'global') {
        const [acesso, nome] = membro(no)
        if (nome === 'process') conferirProcess(acesso)
        else if (nome === undefined) achados.push(no)
      }
    })
    // o mesmo objeto importado como módulo: só nomes que não sejam env nem default
    for (const { no, modulo } of imports(sf)) {
      if (!/^(node:)?process$/.test(modulo)) continue
      const lista =
        no && ts.isImportDeclaration(no) && !no.importClause?.name
          ? no.importClause?.namedBindings
          : no && ts.isExportDeclaration(no)
            ? no.exportClause
            : undefined
      const nomes = lista?.elements?.map((e) => (e.propertyName ?? e.name).text)
      if (!nomes || nomes.includes('env') || nomes.includes('default')) achados.push(no ?? sf)
    }
    return achados
  }

  function lerImportMetaEnv(sf) {
    const achados = []
    percorrer(sf, (no) => {
      if (!ts.isMetaProperty(no) || no.keywordToken !== ts.SyntaxKind.ImportKeyword) return
      const [, nome] = membro(no)
      if (nome === undefined || nome === 'env') achados.push(no)
    })
    return achados
  }

  const opcoes = {}
  function opcoesDe(pasta) {
    const tsconfig = path.join(ROOT, pasta, 'tsconfig.json')
    // tsconfig quebrado é violação do G1; aqui vale o que der para ler
    opcoes[pasta] ??= ts.parseJsonConfigFileContent(
      ts.readConfigFile(tsconfig, ts.sys.readFile).config ?? {},
      ts.sys,
      path.dirname(tsconfig),
    ).options
    return opcoes[pasta]
  }

  // para onde o módulo aponta: caminho relativo, ou resolução do TypeScript (paths, baseUrl, imports, pacotes)
  function destinos(arquivo, modulo) {
    const pasta = arquivo.split(path.sep)[0]
    const origem = path.join(ROOT, arquivo)
    const limpo = modulo.replace(/(?<=.)[?#].*$/, '').replace(/^\/@fs(?=\/)/, '')
    let alvos
    if (/^(\.\.?(\/|$)|\/)/.test(limpo)) {
      // no Vite, "/x" é relativo à raiz do pacote
      alvos = [path.resolve(path.dirname(origem), limpo)]
      if (limpo.startsWith('/')) alvos.push(path.join(ROOT, pasta, limpo))
    } else {
      const achado = ts.resolveModuleName(limpo, origem, opcoesDe(pasta), ts.sys).resolvedModule
      alvos = achado ? [achado.resolvedFileName] : []
    }
    return alvos.flatMap((alvo) => (existsSync(alvo) ? [alvo, realpathSync.native(alvo)] : [alvo]))
  }

  // roda a regra nos arquivos e devolve os que a violam, dizendo a linha
  function conferir(arquivos, regra, mensagem) {
    return arquivos.filter((arquivo) => {
      const sf = ler(arquivo)
      const achados = regra(sf, arquivo)
      for (const no of achados) {
        const linha = no && sf.getLineAndCharacterOfPosition(no.getStart(sf)).line + 1
        console.log(`${arquivo}${linha ? `:${linha}` : ''}: ${mensagem}`)
      }
      return achados.length > 0
    })
  }

  const dentro = (arquivos, pasta) => arquivos.filter((arquivo) => arquivo.startsWith(pasta))
  const fora = (arquivos, pasta) => arquivos.filter((arquivo) => !arquivo.startsWith(pasta))

  return {
    ambiente: () => [
      ...conferir(
        fora(dentro(codigo('api'), 'api/src/'), 'api/src/config/'),
        lerProcessEnv,
        'process.env só em api/src/config/ (não copie, desestruture nem repasse o process)',
      ),
      ...conferir(
        fora(dentro(codigo('web'), 'web/src/'), 'web/src/config/'),
        lerImportMetaEnv,
        'import.meta.env só em web/src/config/ (não copie nem desestruture o import.meta)',
      ),
    ],

    pacoteOpenai: () =>
      conferir(
        fora([...codigo('api'), ...codigo('web')], 'api/src/integrations/'),
        (sf, arquivo) =>
          imports(sf)
            .filter(
              ({ modulo }) =>
                /^(@types\/)?openai(\/|$)/.test(modulo) ||
                destinos(arquivo, modulo).some((alvo) => /\/node_modules\/(@types\/)?openai(\/|$)/.test(alvo)),
            )
            .map(({ no }) => no),
        'o pacote openai só é importado em api/src/integrations/',
      ),

    frontSemApi: () => {
      // o macOS aceita qualquer caixa no caminho
      const api = `${path.join(ROOT, 'api')}/`.toLowerCase()
      return conferir(
        codigo('web'),
        (sf, arquivo) =>
          imports(sf)
            .filter(
              ({ modulo }) =>
                /^balcao-api(\/|$)/.test(modulo) ||
                destinos(arquivo, modulo).some((alvo) => `${alvo}/`.toLowerCase().startsWith(api)),
            )
            .map(({ no }) => no),
        'web/ não importa nada de api/, nem só tipos',
      )
    },
  }
}
