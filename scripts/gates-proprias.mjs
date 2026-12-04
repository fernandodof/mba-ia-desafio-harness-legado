// Regras próprias do comando de gates (motivação no README, seção Gates):
//   R1 handler async do Express protegido; R2 migration imutável.
// Migration nova: node scripts/gates-proprias.mjs registrar-migration
// shortcut (R1): não segue handler que chega por parâmetro ou é atribuído depois (let h; h = ..., lista com
// push), router.get renomeado, nem função aninhada num handler (setTimeout(async () => ...)); dentro do
// try/catch, o que o catch chama de forma síncrona (res.json) não é julgado. Ampliar se um desses aparecer.
// shortcut (R2): quem edita a migration e também a lista passa; a lista só torna a mudança visível na revisão.
// Comparar com o histórico do Git se isso acontecer.
import { createHash } from 'node:crypto'
import { appendFileSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MIGRATIONS = 'api/prisma/migrations'
const LISTA = 'api/prisma/migrations.sha256'

const sha256 = (arquivo) => createHash('sha256').update(readFileSync(arquivo)).digest('hex')

// arquivos de api/prisma/migrations (menos o .DS_Store do Finder) e as linhas "hash  caminho" da lista
function lerMigrations(ROOT) {
  const existentes = readdirSync(path.join(ROOT, MIGRATIONS), { recursive: true, withFileTypes: true })
    .filter((item) => !item.isDirectory() && item.name !== '.DS_Store')
    .map((item) => path.relative(ROOT, path.join(item.parentPath ?? item.path, item.name)))
    .sort()
  let texto
  try {
    texto = readFileSync(path.join(ROOT, LISTA), 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  const linhas = (texto ?? '').split('\n').filter((linha) => linha.trim())
  return { existentes, texto, linhas }
}

export function migrationsImutaveis(ROOT) {
  const { existentes, texto, linhas } = lerMigrations(ROOT)
  const violacoes = []
  const acusar = (arquivo, mensagem) => {
    console.log(`${arquivo}: ${mensagem}`)
    violacoes.push(arquivo)
  }
  if (texto === undefined) acusar(LISTA, 'falta a lista das migrations: recupere-a do Git')
  const registradas = new Map()
  for (const linha of linhas) {
    const [, hash, arquivo] = linha.match(/^([0-9a-f]{64}) {2}(.+)$/) ?? []
    if (!arquivo) acusar(LISTA, `linha fora do formato "hash  caminho": ${linha}`)
    else if (registradas.has(arquivo)) acusar(LISTA, `entrada repetida: ${arquivo}`)
    else registradas.set(arquivo, hash)
  }
  for (const [arquivo, hash] of registradas) {
    if (!existentes.includes(arquivo)) acusar(arquivo, `está em ${LISTA} e não existe: migration não se apaga`)
    else if (sha256(path.join(ROOT, arquivo)) !== hash) {
      acusar(arquivo, 'foi editada (conteúdo ou fim de linha): migration não se edita; desfaça e crie uma nova')
    }
  }
  for (const arquivo of existentes) {
    if (!registradas.has(arquivo)) {
      acusar(arquivo, `não está em ${LISTA}. Se é nova: node scripts/gates-proprias.mjs registrar-migration`)
    }
  }
  return violacoes
}

// só acrescenta o que ainda não está na lista: nunca regrava o hash de uma migration registrada
function registrarMigrations(ROOT) {
  const { existentes, texto, linhas } = lerMigrations(ROOT)
  if (texto === undefined) throw new Error(`falta ${LISTA}: recupere-a do Git`)
  const registradas = new Set(linhas.map((linha) => linha.slice(66)))
  const novas = existentes.filter((arquivo) => !registradas.has(arquivo))
  const novasLinhas = novas.map((arquivo) => `${sha256(path.join(ROOT, arquivo))}  ${arquivo}\n`).join('')
  appendFileSync(path.join(ROOT, LISTA), `${texto && !texto.endsWith('\n') ? '\n' : ''}${novasLinhas}`)
  console.log(novas.length ? `Registradas em ${LISTA}:\n${novas.join('\n')}` : 'Nenhuma migration nova.')
}

// R1: no Express 4 a promise rejeitada de um handler não chega ao errorHandler: o Node derruba o processo.
// Vale para todo handler ou middleware registrado em app, router ou route() de api/src (fora os testes): ou vem
// de asyncHandler, ou, se é async, o corpo é só try/catch, e nenhuma promise fica sem await ou .catch.
export function rotasProtegidas(ROOT, codigo) {
  const ts = createRequire(path.join(ROOT, 'api/package.json'))('typescript')
  const relativo = (sf) => path.relative(ROOT, sf.fileName)
  const arquivos = codigo('api').filter((a) => a.startsWith('api/src/') && !/\.test\.[mc]?[jt]sx?$/i.test(a))
  const tsconfig = path.join(ROOT, 'api/tsconfig.json')
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(tsconfig, ts.sys.readFile).config ?? {},
    ts.sys,
    path.dirname(tsconfig),
  )
  const programa = ts.createProgram(
    arquivos.map((arquivo) => path.join(ROOT, arquivo)),
    { ...options, allowJs: true, noEmit: true },
  )
  const checker = programa.getTypeChecker()

  const partes = (tipo) => (tipo.isUnionOrIntersection() ? tipo.types.flatMap(partes) : [tipo])
  const promessa = (no) => partes(checker.getTypeAtLocation(no)).some((t) => t.getProperty('then'))
  const devolvePromessa = (no) =>
    partes(checker.getTypeAtLocation(no)).some((t) =>
      t.getCallSignatures().some((s) => partes(s.getReturnType()).some((r) => r.getProperty('then'))),
    )
  const ehAsync = (no) => Boolean(ts.getCombinedModifierFlags(no) & ts.ModifierFlags.Async)

  function simbolo(no) {
    let s = checker.getSymbolAtLocation(no)
    if (s && no.parent && ts.isShorthandPropertyAssignment(no.parent)) {
      s = checker.getShorthandAssignmentValueSymbol(no.parent)
    }
    return s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s
  }

  const envolve = (no) =>
    ts.isParenthesizedExpression(no) ||
    ts.isAsExpression(no) ||
    ts.isNonNullExpression(no) ||
    ts.isSatisfiesExpression(no) ||
    ts.isTypeAssertionExpression(no)
  const semCasca = (no) => (envolve(no) ? semCasca(no.expression) : no)

  // router.get, app.use, route().post, router.param: o tipo do que é chamado vem dos tipos do Express
  function registro(chamada) {
    const alvo = chamada.expression
    const doExpress = (s) =>
      s?.declarations?.some((d) => d.getSourceFile().fileName.includes('/express-serve-static-core/'))
    const matchers = partes(checker.getTypeAtLocation(alvo)).some(
      (t) => /^(IRouterMatcher|IRouterHandler|ApplicationRequestHandler)$/.test(t.symbol?.name) && doExpress(t.symbol),
    )
    if (matchers) return true
    return ts.isPropertyAccessExpression(alvo) && alvo.name.text === 'param' && doExpress(simbolo(alvo.name))
  }

  const asyncHandler = (alvo) => {
    const s = simbolo(ts.isPropertyAccessExpression(alvo) ? alvo.name : alvo)
    return (
      s?.name === 'asyncHandler' &&
      s.declarations.some((d) => relativo(d.getSourceFile()) === 'api/src/http/errors.ts')
    )
  }

  // await, throw ou for await que escapa: fora de um try com catch (funções aninhadas não contam)
  function escapa(no, achados = []) {
    if (ts.isFunctionLike(no)) return achados
    if (ts.isTryStatement(no) && no.catchClause) {
      escapa(no.catchClause.block, achados)
      if (no.finallyBlock) escapa(no.finallyBlock, achados)
      return achados
    }
    if (ts.isAwaitExpression(no) || ts.isThrowStatement(no) || (ts.isForOfStatement(no) && no.awaitModifier)) {
      achados.push(no)
    }
    ts.forEachChild(no, (filho) => void escapa(filho, achados))
    return achados
  }

  // o que um nome vale na declaração dele (nada para parâmetro e para o que vem de node_modules)
  function valores(no) {
    if (!ts.isIdentifier(no) && !ts.isPropertyAccessExpression(no)) return []
    const s = simbolo(ts.isIdentifier(no) ? no : no.name)
    return (s?.declarations ?? [])
      .filter((d) => !d.getSourceFile().fileName.includes('/node_modules/'))
      .map((d) => (ts.isFunctionLike(d) ? d.body && d : ts.isExportAssignment(d) ? d.expression : d.initializer))
      .filter(Boolean)
  }

  // o h de .catch(h) não lança nem devolve promise (async inclusive); passado por nome, vale a declaração
  function seguro(h) {
    h = semCasca(h)
    if (devolvePromessa(h)) return false
    if (ts.isFunctionLike(h)) return !h.body || !contem(h.body, ts.isThrowStatement)
    return valores(h).every(seguro)
  }

  // a cadeia termina tratando a rejeição: .catch(h) ou .then(a, h), com um h seguro
  function tratada(no) {
    no = semCasca(no)
    if (!ts.isCallExpression(no) || !ts.isPropertyAccessExpression(no.expression)) return false
    const nome = no.expression.name.text
    if (nome === 'finally') return tratada(no.expression.expression)
    const h = nome === 'catch' ? no.arguments[0] : nome === 'then' ? no.arguments[1] : undefined
    return Boolean(h) && seguro(h)
  }
  const contem = (no, teste) => teste(no) || Boolean(ts.forEachChild(no, (f) => contem(f, teste) || undefined))

  // promises do corpo que ninguém espera nem trata: rejeitam fora de qualquer try
  function soltas(funcao) {
    const achados = []
    const consumida = (no) => {
      while (envolve(no.parent)) no = no.parent
      const pai = no.parent
      if (ts.isAwaitExpression(pai)) return true
      // elo de uma cadeia que termina tratada
      if (ts.isPropertyAccessExpression(pai) && pai.expression === no && ts.isCallExpression(pai.parent)) return true
      // await Promise.all([a(), b()]): quem é julgado é o Promise.all
      const lista = ts.isArrayLiteralExpression(pai) ? pai : no
      const chamada = lista.parent
      return ts.isCallExpression(chamada) && /^Promise\.(all|allSettled|race|any)$/.test(chamada.expression.getText())
    }
    const visitar = (no) => {
      if (ts.isFunctionLike(no)) return
      if (ts.isCallExpression(no) && promessa(no) && !tratada(no) && !consumida(no)) achados.push(no)
      else if (ts.isReturnStatement(no) && no.expression) devolvida(no.expression)
      ts.forEachChild(no, visitar)
    }
    // return de uma variável com promise (a chamada já é julgada acima)
    const devolvida = (no) => {
      const valor = semCasca(no)
      if (!ts.isCallExpression(valor) && !ts.isAwaitExpression(valor) && promessa(valor) && !tratada(valor)) {
        achados.push(valor)
      }
    }
    if (!ts.isBlock(funcao.body)) devolvida(funcao.body)
    visitar(funcao.body)
    return achados
  }

  function problemas(funcao) {
    const achados = []
    if (ehAsync(funcao)) {
      const corpo = ts.isBlock(funcao.body) ? funcao.body.statements : [funcao.body]
      const foraDoTry = corpo.find((s) => !(ts.isTryStatement(s) && s.catchClause) && !ts.isEmptyStatement(s))
      if (foraDoTry) achados.push([foraDoTry, 'handler async com código fora de try/catch'])
      for (const s of corpo) {
        if (ts.isTryStatement(s) && s.catchClause) {
          for (const no of escapa(s)) achados.push([no, 'await ou throw no catch/finally sem try em volta'])
        }
      }
    }
    for (const no of soltas(funcao)) achados.push([no, 'promise sem await nem .catch'])
    return achados
  }

  const violacoes = new Set()
  const acusar = (no, mensagem, origem) => {
    const sf = no.getSourceFile()
    const linha = (n) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1
    console.log(
      `${relativo(sf)}:${linha(no)}: ${mensagem} (registrado em ${relativo(origem.getSourceFile())}:${linha(origem)}). ` +
        'Envolva o handler em asyncHandler (api/src/http/errors.ts)',
    )
    violacoes.add(relativo(sf))
  }

  // o que está numa posição de handler (ou foi alcançado a partir dela)
  function conferir(no, origem, vistos) {
    if (vistos.has(no)) return
    vistos.add(no)
    const seguir = (outro) => conferir(outro, origem, vistos)
    const peloTipo = () => {
      if (devolvePromessa(no)) acusar(origem, `não dá para ver se ${no.getText()} trata a rejeição`, origem)
    }
    if (ts.isFunctionLike(no)) {
      if (!no.body) return
      for (const [onde, mensagem] of problemas(no)) acusar(onde, mensagem, origem)
    } else if (envolve(no) || ts.isSpreadElement(no)) seguir(no.expression)
    else if (ts.isArrayLiteralExpression(no)) no.elements.forEach(seguir)
    else if (ts.isConditionalExpression(no)) [no.whenTrue, no.whenFalse].forEach(seguir)
    else if (ts.isBinaryExpression(no)) [no.left, no.right].forEach(seguir)
    else if (ts.isCallExpression(no)) {
      const alvo = no.expression
      if (asyncHandler(alvo)) return
      if (ts.isPropertyAccessExpression(alvo) && alvo.name.text === 'bind') return seguir(alvo.expression)
      // fábrica nossa (requireRole): vale o que ela devolve. Outro envoltório: valem as funções que ele recebe
      const s = simbolo(ts.isPropertyAccessExpression(alvo) ? alvo.name : alvo)
      for (const d of s?.declarations ?? []) {
        const fabrica = ts.isVariableDeclaration(d) && d.initializer ? semCasca(d.initializer) : d
        if (!ts.isFunctionLike(fabrica) || !fabrica.body || d.getSourceFile().fileName.includes('/node_modules/')) continue
        if (!ts.isBlock(fabrica.body)) seguir(fabrica.body)
        else devolvidos(fabrica.body).forEach(seguir)
      }
      no.arguments.forEach(seguir)
      peloTipo()
    } else if (ts.isElementAccessExpression(no)) {
      // hs[0]: confere a lista inteira; o['h'], pelo tipo
      seguir(no.expression)
      peloTipo()
    } else if (ts.isIdentifier(no) || ts.isPropertyAccessExpression(no)) {
      const declarados = valores(no)
      declarados.forEach(seguir)
      if (!declarados.length) peloTipo()
    }
  }

  // as expressões dos return de um bloco, sem entrar em funções aninhadas
  function devolvidos(bloco) {
    const achados = []
    const visitar = (no) => {
      if (ts.isFunctionLike(no)) return
      if (ts.isReturnStatement(no) && no.expression) achados.push(no.expression)
      ts.forEachChild(no, visitar)
    }
    visitar(bloco)
    return achados
  }

  for (const arquivo of arquivos) {
    const visitar = (no) => {
      if (ts.isCallExpression(no) && registro(no)) {
        const vistos = new Set()
        for (const argumento of no.arguments) conferir(argumento, argumento, vistos)
      }
      ts.forEachChild(no, visitar)
    }
    visitar(programa.getSourceFile(path.join(ROOT, arquivo)))
  }
  return [...violacoes]
}

if (process.argv[1] && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === 'registrar-migration') {
    registrarMigrations(fileURLToPath(new URL('..', import.meta.url)))
  } else {
    console.error('Uso: node scripts/gates-proprias.mjs registrar-migration')
    process.exitCode = 2
  }
}
