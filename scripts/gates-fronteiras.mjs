// G4 a G9 (e os arquivos soltos do G10) do comando de gates, lidos na árvore sintática do TypeScript:
// comentário e texto não contam.
// shortcut: não segue caminho montado só em tempo de execução (import(nome), eval), arquivo fora de api/ e web/
// que reexporte, @import ou url() escrito em HTML, o process devolvido por um método dele (process.on(...).env)
// nem createRequire obtido sem import nomeado; seguir o grafo de imports e os valores se isso aparecer.
// shortcut: no CSS, a G8 não decodifica escape (\75rl, ..\2f api), não lê "from" de CSS Modules (composes, @value)
// nem .less, .sass, .scss, .styl e .sss; usar um parser de CSS se algum deles aparecer.
// shortcut: G4 e G6 seguem repasse por export (export ... from, ou importar e exportar o mesmo nome), mas não
// valor ou tipo derivado (export const db = prisma, export type R = Request) nem o que uma função devolve;
// seguir os tipos exportados se isso aparecer.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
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

  // em .js o JSDoc dá tipo ao código, então o que está dentro dele também conta
  function percorrerComDoc(sf, visitar) {
    const js = /\.[mc]?jsx?$/i.test(sf.fileName)
    const comDoc = (no) => {
      if (js) for (const doc of no.jsDoc ?? []) percorrer(doc, comDoc)
      visitar(no)
    }
    percorrer(sf, comDoc)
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
    // em "export { x as y }" sem from, quem usa o valor é o x
    if (ts.isExportSpecifier(pai)) return !pai.parent.parent.moduleSpecifier && no === (pai.propertyName ?? pai.name)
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
    const fabricas = ['createRequire']
    percorrer(sf, (no) => {
      if (ts.isImportSpecifier(no) && no.propertyName?.text === 'createRequire') fabricas.push(no.name.text)
    })
    const fabrica = `(?:${fabricas.join('|').replaceAll('$', '\\$')})`
    const criaRequire = new RegExp(`^(require$|([\\w$]+\\.)?${fabrica}\\()`)
    const requireNaHora = new RegExp(`(?<![\\w$])${fabrica}\\(.*\\)$`, 's')
    const carregadores = new Set(['require'])
    percorrer(sf, (no) => {
      if (!ts.isVariableDeclaration(no) || !no.initializer || !ts.isIdentifier(no.name)) return
      if (criaRequire.test(no.initializer.getText())) carregadores.add(no.name.text)
    })
    const carrega = (alvo) =>
      alvo.kind === ts.SyntaxKind.ImportKeyword ||
      carregadores.has(alvo.getText()) ||
      /^((module|globalThis)\.require|require\.resolve|import\.meta\.glob|(vi|jest)\.(mock|doMock|importActual|importMock|requireActual|requireMock))$/.test(
        alvo.getText(),
      ) ||
      requireNaHora.test(alvo.getText())
    const achados = []
    const citar = (no, alvo) => {
      if (texto(alvo)) achados.push({ no, modulo: texto(alvo) })
    }
    const visitar = (no) => {
      if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no) || ts.isJSDocImportTag(no)) citar(no, no.moduleSpecifier)
      else if (ts.isExternalModuleReference(no)) citar(no, no.expression)
      else if (ts.isImportTypeNode(no) && ts.isLiteralTypeNode(no.argument)) citar(no, no.argument.literal)
      else if (ts.isModuleDeclaration(no) && ts.isStringLiteral(no.name)) citar(no, no.name)
      else if (ts.isCallExpression(no) && carrega(no.expression)) {
        const [primeiro] = no.arguments
        const alvos = primeiro && ts.isArrayLiteralExpression(primeiro) ? primeiro.elements : [primeiro]
        for (const alvo of alvos) citar(no, alvo)
      } else if (ts.isNewExpression(no) && no.expression.getText() === 'URL') {
        // new URL(x, import.meta.url): o Vite empacota o arquivo, e sem "./" o caminho também é relativo
        const [alvo, base] = no.arguments ?? []
        const caminho = texto(alvo)
        if (base?.getText() !== 'import.meta.url' || !caminho || /^[a-z][\w+.-]*:/i.test(caminho)) return
        achados.push({ no, modulo: /^[./]/.test(caminho) ? caminho : `./${caminho}` })
      }
    }
    percorrerComDoc(sf, visitar)
    for (const ref of sf.typeReferenceDirectives) achados.push({ modulo: ref.fileName })
    for (const ref of sf.referencedFiles) achados.push({ modulo: `./${ref.fileName}` })
    return achados
  }

  // usos que não entregam o objeto a ninguém: typeof (valor ou tipo) e 'x' in objeto
  function inofensivo(no) {
    while (envolve(no.parent)) no = no.parent
    const pai = no.parent
    if (ts.isTypeQueryNode(pai) || ts.isTypeOfExpression(pai)) return true
    return ts.isBinaryExpression(pai) && pai.operatorToken.kind === ts.SyntaxKind.InKeyword && pai.right === no
  }

  // o nome, quando o objeto só é guardado em "const g = ..." (com ou sem cast) sem export
  function apelido(no) {
    while (envolve(no.parent)) no = no.parent
    const decl = no.parent
    if (!ts.isVariableDeclaration(decl) || decl.initializer !== no || !ts.isIdentifier(decl.name)) return
    if (!(ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Export)) return decl.name.text
  }

  // membros que devolvem o próprio objeto
  const PROPRIO = new Set(['valueOf', 'default', 'globalThis', 'global'])

  // process.env em api/src: o objeto process só pode ser usado para ler um membro fixo que não seja env.
  // Assim desestruturação, repasse e chave calculada caem sem precisar seguir variáveis. A exceção é um apelido
  // local de globalThis (o singleton do Prisma), que segue as mesmas regras, pelo nome, no arquivo todo.
  function lerProcessEnv(sf) {
    const achados = []
    const conferirProcess = (no) => {
      if (inofensivo(no)) return
      const [, nome] = membro(no)
      if (nome === undefined || nome === 'env' || PROPRIO.has(nome)) achados.push(no)
    }
    const conferirGlobal = (no) => {
      if (inofensivo(no)) return
      const [acesso, nome] = membro(no)
      if (nome === 'process') conferirProcess(acesso)
      else if (nome === undefined || PROPRIO.has(nome)) achados.push(no)
    }
    const apelidos = new Set()
    percorrer(sf, (no) => {
      if (!ts.isIdentifier(no) || !referencia(no)) return
      if (no.text === 'process') conferirProcess(no)
      else if (no.text === 'globalThis' || no.text === 'global') {
        const nome = apelido(no)
        if (nome) apelidos.add(nome)
        else conferirGlobal(no)
      }
    })
    percorrer(sf, (no) => {
      if (ts.isIdentifier(no) && apelidos.has(no.text) && referencia(no)) conferirGlobal(no)
    })
    // o mesmo objeto importado como módulo: o default chamado process (conferido acima) ou nomes que não sejam env
    for (const { no, modulo } of imports(sf)) {
      if (!/^(node:)?process$/.test(modulo)) continue
      const clausula = no && ts.isImportDeclaration(no) ? no.importClause : undefined
      const lista = clausula?.namedBindings ?? (no && ts.isExportDeclaration(no) ? no.exportClause : undefined)
      const padrao = clausula?.name?.text
      const nomes = lista ? lista.elements?.map((e) => (e.propertyName ?? e.name).text) : padrao && []
      if ((padrao && padrao !== 'process') || !nomes || nomes.includes('env') || nomes.includes('default')) {
        achados.push(no ?? sf)
      }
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

  // os arquivos do mesmo pacote (api/ ou web/, fora das dependências) que o módulo carrega
  function arquivosDe(arquivo, modulo) {
    const pasta = arquivo.split(path.sep)[0]
    const opcoesJs = { ...opcoesDe(pasta), allowJs: true }
    const achado = ts.resolveModuleName(modulo, path.join(ROOT, arquivo), opcoesJs, ts.sys).resolvedModule
    return [achado?.resolvedFileName, ...destinos(arquivo, modulo)]
      .filter((alvo) => alvo && /\.[mc]?[jt]sx?$/i.test(alvo) && existsSync(alvo) && statSync(alvo).isFile())
      .map((alvo) => path.relative(ROOT, realpathSync.native(alvo))) // a caixa é a do disco
      .filter((alvo) => alvo.startsWith(`${pasta}/`) && !alvo.includes('node_modules'))
  }

  // as citações do arquivo que repassam o módulo a quem o importa
  function repasses(sf) {
    const exportados = new Set()
    for (const s of sf.statements) {
      if (ts.isExportDeclaration(s) && !s.moduleSpecifier) {
        for (const e of s.exportClause?.elements ?? []) exportados.add((e.propertyName ?? e.name).text)
      } else if (ts.isExportAssignment(s)) {
        let valor = s.expression
        while (envolve(valor)) valor = valor.expression
        if (ts.isIdentifier(valor)) exportados.add(valor.text)
      }
    }
    return imports(sf).filter(({ no }) => {
      if (!no) return false
      if (ts.isExportDeclaration(no)) return true
      if (ts.isImportDeclaration(no)) {
        const { name, namedBindings: lista } = no.importClause ?? {}
        const nomes = [name, lista?.name, ...(lista?.elements?.map((e) => e.name) ?? [])]
        return nomes.some((n) => n && exportados.has(n.text))
      }
      if (!ts.isExternalModuleReference(no)) return false
      const decl = no.parent // import x = require('y')
      return exportados.has(decl.name.text) || Boolean(ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Export)
    })
  }

  // camada proibida: os pacotes e a pasta de api/src/, citados direto ou por um arquivo que os repassa.
  // Devolve null se não chega lá; senão, os arquivos que repassam até lá (nenhum quando a citação é direta)
  function alcanca(arquivo, modulo, { pacotes, pasta }, vistos = new Set()) {
    const alvos = destinos(arquivo, modulo)
    const proibida = `${path.join(ROOT, 'api/src', pasta)}/`.toLowerCase() // o macOS aceita qualquer caixa
    if (
      new RegExp(`^(${pacotes})(/|$)`).test(modulo) ||
      alvos.some((alvo) => new RegExp(`/node_modules/(${pacotes})(/|$)`).test(alvo)) ||
      alvos.some((alvo) => `${alvo}/`.toLowerCase().startsWith(proibida))
    ) {
      return []
    }
    for (const alvo of arquivosDe(arquivo, modulo)) {
      if (vistos.has(alvo)) continue
      vistos.add(alvo)
      for (const r of repasses(ler(alvo))) {
        const resto = alcanca(alvo, r.modulo, { pacotes, pasta }, vistos)
        if (resto) return [alvo, ...resto]
      }
    }
    return null
  }

  const importsProibidos = (regra) => (sf, arquivo) =>
    imports(sf)
      .map(({ no, modulo }) => ({ no, via: alcanca(arquivo, modulo, regra) }))
      .filter(({ via }) => via)

  // os tipos do Express e do Multer também são globais (Express.Request, Express.Multer.File), sem import
  function usaExpressGlobal(sf) {
    const achados = []
    percorrerComDoc(sf, (no) => {
      if (!ts.isIdentifier(no) || no.text !== 'Express') return
      const pai = no.parent
      if (
        (ts.isQualifiedName(pai) && (pai.left === no || /^(globalThis|global)$/.test(pai.left.getText()))) ||
        (ts.isPropertyAccessExpression(pai) && pai.expression === no) || // interface X extends Express.Request
        (ts.isModuleDeclaration(pai) && pai.name === no)
      ) {
        achados.push(no)
      }
    })
    return achados
  }

  // roda a regra nos arquivos e devolve os que a violam, dizendo a linha. Cada achado é o nó ou { no, via }
  function conferir(arquivos, regra, mensagem) {
    return arquivos.filter((arquivo) => {
      const sf = ler(arquivo)
      const achados = regra(sf, arquivo)
      for (const achado of achados) {
        const { no, via = [] } = achado?.via ? achado : { no: achado }
        const linha = no && sf.getLineAndCharacterOfPosition(no.getStart(sf)).line + 1
        const repasse = via.length ? ` [repasse: ${via.join(' -> ')}]` : ''
        console.log(`${arquivo}${linha ? `:${linha}` : ''}: ${mensagem}${repasse}`)
      }
      return achados.length > 0
    })
  }

  // G9: o caminho mais curto de um arquivo de volta a ele mesmo, por qualquer forma de import, inclusive só de
  // tipo, import() e export from.
  // shortcut: import.meta.glob não é expandido; expandir se alguém passar a carregar módulos por curinga.
  function ciclos() {
    const grafo = new Map()
    const vizinhos = (arquivo) => {
      if (!grafo.has(arquivo)) {
        grafo.set(arquivo, imports(ler(arquivo)).flatMap(({ modulo }) => arquivosDe(arquivo, modulo)))
      }
      return grafo.get(arquivo)
    }
    const volta = (inicio) => {
      const fila = [[inicio]]
      const vistos = new Set()
      for (const caminho of fila) {
        for (const alvo of vizinhos(caminho.at(-1))) {
          if (alvo === inicio) return [...caminho, alvo]
          if (!vistos.has(alvo)) {
            vistos.add(alvo)
            fila.push([...caminho, alvo])
          }
        }
      }
    }
    return [...codigo('api'), ...codigo('web')].filter((arquivo) => {
      const ciclo = /^(api|web)\/src\//.test(arquivo) && volta(arquivo)
      if (ciclo) console.log(`${arquivo}: import circular: ${ciclo.join(' -> ')}`)
      return Boolean(ciclo)
    })
  }

  // os testes que leem arquivos, com os textos que citam
  function leitores(fontes) {
    return fontes
      .filter((arquivo) => /\.test\.[mc]?[jt]sx?$/i.test(arquivo))
      .map((arquivo) => {
        const sf = ler(arquivo)
        const textos = []
        let le = false
        percorrer(sf, (no) => {
          if (ts.isIdentifier(no) && /^(readFile(Sync)?|createReadStream)$/.test(no.text)) le = true
          if (ts.isStringLiteralLike(no)) textos.push(no.text)
        })
        return { pasta: `${path.dirname(arquivo)}/`, textos: le ? textos : [] }
      })
  }

  // __snapshots__/x.test.ts.snap vale enquanto x.test.ts existir ao lado de __snapshots__ e usar snapshot
  function snapshotDeTeste(arquivo) {
    const pasta = path.dirname(arquivo)
    if (path.basename(pasta) !== '__snapshots__' || !/\.test\.[mc]?[jt]sx?\.snap$/.test(arquivo)) return false
    const teste = path.join(ROOT, path.dirname(pasta), path.basename(arquivo, '.snap'))
    return existsSync(teste) && /toMatchSnapshot|toThrowErrorMatchingSnapshot/.test(readFileSync(teste, 'utf8'))
  }

  // G10: o knip só olha código; aqui o resto de src/ (CSS, JSON, imagem) precisa de um import, de ser citado
  // pelo nome num CSS ou HTML, ou num teste que lê arquivos e está na mesma pasta ou acima. Snapshot de um teste
  // que existe e README.md também valem. Arquivo oculto não conta.
  // shortcut: o teste é julgado por citar o nome, não por abrir aquele arquivo; seguir o caminho lido se um
  // arquivo morto escapar assim.
  function soltos() {
    return ['api', 'web'].flatMap((pasta) => {
      const todos = readdirSync(path.join(ROOT, pasta, 'src'), { recursive: true })
        .map((nome) => path.join(pasta, 'src', nome))
        .filter((arquivo) => statSync(path.join(ROOT, arquivo)).isFile() && !path.basename(arquivo).startsWith('.'))
      const fontes = codigo(pasta)
      const importados = new Set(
        fontes.flatMap((arquivo) => imports(ler(arquivo)).flatMap(({ modulo }) => destinos(arquivo, modulo))),
      )
      const paginas = [...todos, path.join(pasta, 'index.html')]
        .filter((arquivo) => /\.(css|html)$/i.test(arquivo) && existsSync(path.join(ROOT, arquivo)))
        .map((arquivo) => readFileSync(path.join(ROOT, arquivo), 'utf8'))
        .join('\n')
      const testes = leitores(fontes)
      const lido = (arquivo) => {
        const nome = path.basename(arquivo)
        return testes.some(
          (t) => arquivo.startsWith(t.pasta) && t.textos.some((x) => x === nome || x.endsWith(`/${nome}`)),
        )
      }
      return todos.filter((arquivo) => {
        const solto =
          !fontes.includes(arquivo) &&
          !importados.has(path.join(ROOT, arquivo)) &&
          !paginas.includes(path.basename(arquivo)) &&
          path.basename(arquivo) !== 'README.md' &&
          !snapshotDeTeste(arquivo) &&
          !lido(arquivo)
        if (solto) console.log(`${arquivo}: arquivo que ninguém importa`)
        return solto
      })
    })
  }

  // G10: os pacotes que o código e as configurações de <pasta> importam. "declare module" não é uso, e módulo
  // do próprio Node (path, events) não justifica a dependência de mesmo nome
  function pacotesCitados(pasta) {
    return new Set(
      codigo(pasta)
        .flatMap((arquivo) => imports(ler(arquivo)))
        .filter(({ no, modulo }) => !(no && ts.isModuleDeclaration(no)) && !/^[./]/.test(modulo) && !isBuiltin(modulo))
        .map(({ modulo }) => modulo.split('/').slice(0, modulo.startsWith('@') ? 2 : 1).join('/')),
    )
  }

  // G10: os __mocks__/x ao lado de um módulo x que um vi.mock sem fábrica troca por eles. O knip não vê esse uso
  // shortcut: não cobre o __mocks__ da raiz para pacotes (vi.mock('openai')), e o export sem uso dentro do mock
  // usado passa; conferir os exports contra os do módulo real se isso aparecer.
  function mocksUsados() {
    return new Set(
      [...codigo('api'), ...codigo('web')].flatMap((arquivo) =>
        imports(ler(arquivo))
          .filter(
            ({ no, modulo }) =>
              no && ts.isCallExpression(no) && /^vi\.(mock|doMock)$/.test(no.expression.getText()) &&
              no.arguments.length === 1 && modulo.startsWith('.'),
          )
          .flatMap(({ modulo }) => arquivosDe(arquivo, modulo))
          .map((alvo) => path.join(path.dirname(alvo), '__mocks__', path.basename(alvo))),
      ),
    )
  }

  const dentro = (arquivos, pasta) => arquivos.filter((arquivo) => arquivo.startsWith(pasta))
  const fora = (arquivos, pasta) => arquivos.filter((arquivo) => !arquivo.startsWith(pasta))

  return {
    ciclos,
    mocksUsados,
    pacotesCitados,
    soltos,

    httpSemDados: () =>
      conferir(
        dentro(codigo('api'), 'api/src/http/'),
        importsProibidos({ pacotes: '@prisma/client|\\.prisma', pasta: 'repositories' }),
        'api/src/http/ não importa @prisma/client nem api/src/repositories/, nem por um arquivo que os repasse ' +
          '(use um serviço montado em api/src/container.ts)',
      ),

    servicosSemHttp: () => {
      const proibidos = importsProibidos({
        pacotes: '(@types/)?(express|multer|express-serve-static-core)',
        pasta: 'http',
      })
      return conferir(
        dentro(codigo('api'), 'api/src/services/'),
        (sf, arquivo) => [...proibidos(sf, arquivo), ...usaExpressGlobal(sf)],
        'api/src/services/ não importa express, multer nem api/src/http/, nem só tipos, nem por um arquivo que ' +
          'os repasse, e não usa os tipos globais Express.*',
      )
    },

    ambiente: () => [
      ...conferir(
        fora(dentro(codigo('api'), 'api/src/'), 'api/src/config/'),
        lerProcessEnv,
        'process.env só em api/src/config/. Fora dela, process e globalThis só servem para ler um membro fixo que ' +
          "não seja env (process.exit, import process from 'node:process'): não copie, desestruture, reexporte nem " +
          'passe como argumento, nem em once(process, ...)',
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
      // curinga logo abaixo da raiz (import.meta.glob('../../*/src/*')) pode alcançar api/
      const alcancaApi = (alvo) =>
        `${alvo}/`.toLowerCase().startsWith(api) || /^[^/]*[*{[]/.test(path.relative(ROOT, alvo))
      const proibido = (arquivo, modulo) => /^balcao-api(\/|$)/.test(modulo) || destinos(arquivo, modulo).some(alcancaApi)
      const mensagem = 'web/ não importa nada de api/, nem só tipos'
      // CSS também carrega arquivo: @import, url() e os textos de image-set(); neles, caminho sem "./" é relativo
      // ao próprio CSS. Comentário vira espaço; texto, url() sem aspas e "\x" ficam: "/*" neles não é comentário
      const comentario = /("(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|url\(\s*[^"'()\s]*\s*\)|\\[^])|\/\*[^]*?(?:\*\/|$)/gi
      const citacao = /(?:url\(\s*|@import(?!\s*url\()\s*)(?:"([^"]*)"|'([^']*)'|([^"'()\s;]+))/gi
      const conjunto = /image-set\((?:"[^"]*"|'[^']*'|[^"';{}])*/gi // até o fim da declaração
      const citados = (texto) => [
        ...[...texto.matchAll(citacao)].map((m) => m[1] ?? m[2] ?? m[3]),
        ...(texto.match(conjunto) ?? []).flatMap((c) => [...c.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2])),
      ]
      const css = codigo('web', /\.(css|pcss|postcss)$/i).filter((arquivo) => {
        const texto = readFileSync(path.join(ROOT, arquivo), 'utf8').replace(comentario, (_, fica) => fica ?? ' ')
        const achou = citados(texto)
          .filter((caminho) => caminho && !/^([a-z][\w+.-]*:|#)/i.test(caminho))
          .some((caminho) => proibido(arquivo, /^([./]|balcao-api(\/|$))/.test(caminho) ? caminho : `./${caminho}`))
        if (achou) console.log(`${arquivo}: ${mensagem}`)
        return achou
      })
      return [
        ...conferir(
          codigo('web'),
          (sf, arquivo) =>
            imports(sf)
              .filter(({ modulo }) => proibido(arquivo, modulo))
              .map(({ no }) => no),
          mensagem,
        ),
        ...css,
      ]
    },
  }
}
