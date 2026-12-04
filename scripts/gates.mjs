// Comando de gates: node scripts/gates.mjs
// Roda tudo, sem parar na primeira falha, e termina com uma linha "ID arquivo" por violação.
// Ferramenta que quebra ou falha sem apontar arquivo vira uma linha com o arquivo de configuração dela.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fronteiras } from './gates-fronteiras.mjs'
import { migrationsImutaveis, rotasProtegidas } from './gates-proprias.mjs'

const ROOT = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)))

// o ambiente do terminal não pode mudar o resultado (AI_MODE=openai faria um teste chamar a OpenAI)
const env = { ...process.env }
for (const nome of ['AI_MODE', 'OPENAI_API_KEY', 'DATABASE_URL', 'NODE_ENV']) delete env[nome]

const relativo = (pasta, arquivo) => path.relative(ROOT, path.resolve(ROOT, pasta, arquivo))

// roda uma ferramenta instalada em <pasta>/node_modules, nunca baixa nada
function rodar(pasta, bin, args, extra) {
  const r = spawnSync(process.execPath, [path.join(ROOT, pasta, 'node_modules', bin), ...args], {
    cwd: path.join(ROOT, pasta),
    env: { ...env, ...extra },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { ok: r.status === 0, status: r.status, saida: `${r.stdout || ''}${r.stderr || ''}${r.error || ''}`, stdout: r.stdout }
}

// todo arquivo de código (ou com outro nome pedido) de api/ ou web/, ignorando só as dependências e o build da
// raiz do pacote
function codigo(pasta, nomes = /\.[mc]?[jt]sx?$/i, dir = pasta) {
  return readdirSync(path.join(ROOT, dir)).flatMap((nome) => {
    const arquivo = path.join(dir, nome)
    if (dir === pasta && (nome === 'node_modules' || nome === 'dist')) return []
    if (statSync(path.join(ROOT, arquivo)).isDirectory()) return codigo(pasta, nomes, arquivo)
    return nomes.test(nome) ? [arquivo] : []
  })
}

const TSC = 'typescript/bin/tsc'

// no pre-commit o node_modules é um link para o da cópia, e o tsc aponta o caminho real, fora da raiz
const instalada = (arquivo) =>
  /^(\.\.\/)*((api|web)\/)?node_modules\//.test(arquivo) ||
  ['api', 'web'].some((pasta) =>
    path.resolve(ROOT, arquivo).startsWith(realpathSync.native(path.join(ROOT, pasta, 'node_modules')) + path.sep),
  )

// semDependencias: ignora o que é apontado dentro de node_modules (os tipos de terceiros têm erros próprios)
// shortcut: augmentation nossa cujo erro o tsc só aponta em node_modules passa; comparar com os erros de
// terceiros sem os nossos .d.ts se isso virar problema
function compilar(pasta, extra, semDependencias) {
  const r = rodar(pasta, TSC, ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.json', ...extra])
  if (r.ok) return []
  const erros = [...r.saida.matchAll(/^(.+?)\(\d+,\d+\): error TS.*(?:\n .*)*/gm)]
    .map((m) => ({ texto: m[0], arquivo: relativo(pasta, m[1]) }))
    .filter((e) => !semDependencias || !instalada(e.arquivo))
  const arquivos = erros.map((e) => e.arquivo)
  const geral = /^error TS/m.test(r.saida)
  const quebrou = !/error TS\d/.test(r.saida)
  if (geral || quebrou) arquivos.push(`${pasta}/tsconfig.json`)
  process.stdout.write(semDependencias && !geral && !quebrou ? erros.map((e) => `${e.texto}\n`).join('') : r.saida)
  return arquivos
}

// o tsc pula em silêncio pastas ocultas, jspm_packages, x.tsx ao lado de x.ts etc.
function naoLidos(pasta) {
  const r = rodar(pasta, TSC, ['--listFilesOnly', '-p', 'tsconfig.json'])
  const lidos = new Set(r.stdout?.split('\n').map((linha) => relativo(pasta, linha.trim())))
  const faltam = codigo(pasta).filter((arquivo) => /\.[mc]?tsx?$/i.test(arquivo) && !lidos.has(arquivo))
  for (const arquivo of faltam) console.log(`${arquivo}: o tsc não lê este arquivo`)
  if (r.ok) return faltam
  process.stdout.write(r.saida)
  return [...faltam, `${pasta}/tsconfig.json`]
}

function tipos() {
  return ['api', 'web'].flatMap((pasta) => [
    ...compilar(pasta, [], false),
    // skipLibCheck também pula os nossos .d.ts
    ...compilar(pasta, ['--skipLibCheck', 'false'], true),
    ...naoLidos(pasta),
  ])
}

// os arquivos vão um a um: varrendo a pasta, o oxlint obedece ao .gitignore mesmo com --no-ignore
function oxlint(pasta, arquivos) {
  const r = rodar(pasta, 'oxlint/bin/oxlint', [
    ...['-c', '../.oxlintrc.json', '--disable-nested-config', '--no-ignore'],
    ...['--deny-warnings', '-f', 'json', ...arquivos],
  ])
  try {
    const { diagnostics, number_of_files: lidos } = JSON.parse(r.stdout)
    return { ...r, achados: diagnostics, completo: lidos === arquivos.length }
  } catch {
    return { ...r, achados: [], completo: false } // sem JSON: a ferramenta quebrou
  }
}

// o oxlint não acusa import sem uso em .d.ts; uma cópia com nome .ts faz ele acusar
function importsSemUso(declaracoes) {
  if (declaracoes.length === 0) return []
  const temp = mkdtempSync(path.join(tmpdir(), 'balcao-gates-'))
  try {
    const copias = declaracoes.map((arquivo, i) => {
      const copia = path.join(temp, `${i}.ts`)
      copyFileSync(path.join(ROOT, arquivo), copia)
      return copia
    })
    const r = oxlint('api', copias)
    if (!r.completo) {
      process.stdout.write(r.saida)
      return ['.oxlintrc.json']
    }
    return r.achados
      .filter((d) => d.message.includes('is imported but never used'))
      .map((d) => {
        const arquivo = declaracoes[parseInt(path.basename(d.filename), 10)]
        console.log(`${arquivo} ${d.message}`)
        return arquivo
      })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// o compilador e o lint obedecem a comentários que os desligam; aqui eles são violação
const SUPRESSAO = /(eslint|oxlint)-disable|@ts-(ignore|expect-error|nocheck)/i

function lint() {
  return ['api', 'web'].flatMap((pasta) => {
    const arquivos = codigo(pasta)
    const r = oxlint(pasta, arquivos.map((arquivo) => path.relative(pasta, arquivo)))
    for (const d of r.achados) {
      const posicao = d.labels?.[0]?.span
      console.log(`${pasta}/${d.filename}:${posicao?.line}:${posicao?.column} ${d.message}`)
    }
    const violacoes = r.achados.filter((d) => d.filename).map((d) => relativo(pasta, d.filename))
    if (!r.completo || (!r.ok && violacoes.length === 0)) {
      process.stdout.write(r.saida)
      violacoes.push('.oxlintrc.json')
    }
    const suprimidos = arquivos.filter((arquivo) => SUPRESSAO.test(readFileSync(path.join(ROOT, arquivo), 'utf8')))
    for (const arquivo of suprimidos) console.log(`${arquivo}: comentário de supressão`)
    const declaracoes = arquivos.filter((arquivo) => /\.d(\.[^/]+)?\.[mc]?ts$/i.test(arquivo))
    return [...violacoes, ...suprimidos, ...importsSemUso(declaracoes)]
  })
}

function testes() {
  const temp = mkdtempSync(path.join(tmpdir(), 'balcao-gates-'))
  const relatorio = path.join(temp, 'vitest.json')
  try {
    const reporter = path.join(ROOT, 'scripts/gates-reporter.mjs')
    const r = rodar(
      'api',
      'vitest/vitest.mjs',
      ['run', '--allowOnly=false', '--reporter=default', `--reporter=${reporter}`],
      { GATES_RELATORIO: relatorio },
    )
    process.stdout.write(r.saida)
    let resultado
    try {
      resultado = JSON.parse(readFileSync(relatorio, 'utf8'))
    } catch {
      return ['api/vitest.config.mts'] // sem relatório: a ferramenta quebrou antes de testar
    }
    const rodaram = new Set(resultado.rodaram.map((arquivo) => relativo('api', arquivo)))
    const foraDaRodada = codigo('api').filter(
      (arquivo) => arquivo.startsWith('api/src/') && arquivo.endsWith('.test.ts') && !rodaram.has(arquivo),
    )
    for (const arquivo of foraDaRodada) console.log(`${arquivo}: o vitest não rodou este arquivo`)
    const arquivos = [...resultado.falharam.map((arquivo) => relativo('api', arquivo)), ...foraDaRodada]
    for (const arquivo of arquivos) console.log(`${arquivo}: teste falhou, foi pulado ou não rodou`)
    if (resultado.semOrigem || (!r.ok && arquivos.length === 0)) arquivos.push('api/vitest.config.mts')
    return arquivos
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// o knip obedece a estes marcadores JSDoc e deixa de acusar o export: aqui eles são violação
// shortcut: marcador colado numa palavra ou barra (react@beta, x.com/@beta) é lido como parte de URL ou pacote,
// mas o knip também o obedece; achar os marcadores como o knip e julgar pelo export se alguém se esconder assim.
const MARCADOR = /(\/\/.*|\/\*(?:(?!\*\/)[^])*)((?<![\w/])|(?<=\/\/|\/\*))@(public|beta|alias)\b/
// dependência nestas seções, que o Balcão não usa, é violação: use dependencies ou devDependencies
const SECOES_CEGAS = ['peerDependencies', 'optionalDependencies']
// dependências usadas sem import nem script. O valor é o pacote cujo import justifica a entrada (null: sempre)
const SEM_IMPORT = {
  api: {
    '@types/cors': 'cors', // tipos do cors
    '@types/express': 'express', // tipos do express
    '@types/jsonwebtoken': 'jsonwebtoken', // tipos do jsonwebtoken
    '@types/multer': 'multer', // tipos do multer
    '@types/node': null, // tipos do Node (process, Buffer, node:*)
    knip: null, // G10: chamado por este arquivo
    prisma: '@prisma/client', // CLI de migrate e generate, chamada por scripts/balcao.sh
    typescript: null, // G1: o tsc é chamado por este arquivo
  },
  web: {
    '@types/react': 'react', // tipos do react
    '@types/react-dom': 'react-dom', // tipos do react-dom
    knip: null, // G10: chamado por este arquivo
    typescript: null, // G1: o tsc é chamado por este arquivo
  },
}

// o comando de cada trecho dos scripts ("tsx watch x" chama tsx; watch é só argumento)
// shortcut: compara o nome do pacote com o comando; CLI de nome diferente do pacote vai em SEM_IMPORT
const comandos = (scripts) =>
  Object.values(scripts ?? {}).flatMap((script) =>
    script.split(/[;&|]+/).map((trecho) => trecho.trim().split(/\s+/).find((p) => p !== 'npx' && !p.includes('='))),
  )

// G10, dependências: cada uma precisa de um import, de um script que a chame ou de uma entrada em SEM_IMPORT.
// O knip não serve aqui: para ele, peer (mesmo opcional) de pacote usado e vários @types contam como uso
function dependenciasSemUso(pasta, pacote) {
  const importados = fronteiras(ROOT, codigo).pacotesCitados(pasta)
  const chamados = new Set(comandos(pacote.scripts))
  const dispensada = (nome) => {
    if (!Object.hasOwn(SEM_IMPORT[pasta], nome)) return false
    const justificativa = SEM_IMPORT[pasta][nome]
    return justificativa === null || importados.has(justificativa)
  }
  return Object.keys({ ...pacote.dependencies, ...pacote.devDependencies })
    .filter((nome) => !importados.has(nome) && !chamados.has(nome) && !dispensada(nome))
    .map((nome) => {
      console.log(`${pasta}/package.json: ${nome} sem import nem script (exceção: SEM_IMPORT em scripts/gates.mjs)`)
      return `${pasta}/package.json ${nome}`
    })
}

// o knip.json só pode ter as chaves em uso (ignore, ignoreDependencies etc. calariam o G10), e a chave "knip"
// do package.json, que o knip mistura a ele, não pode existir
const CHAVES_KNIP = { api: ['entry', 'project', 'vitest', 'includeEntryExports'], web: ['entry', 'project', 'includeEntryExports'] }
const PROJETO = ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}', '!dist/**']

function configuracaoKnip(pasta, pacote) {
  const violacoes = []
  if (Object.hasOwn(pacote, 'knip')) {
    console.log(`${pasta}/package.json: a chave "knip" não é permitida: configure em knip.json`)
    violacoes.push(`${pasta}/package.json knip`)
  }
  let valido = false
  try {
    const config = JSON.parse(readFileSync(path.join(ROOT, pasta, 'knip.json'), 'utf8'))
    valido =
      Object.keys(config).every((chave) => CHAVES_KNIP[pasta].includes(chave)) &&
      Object.keys(config.vitest ?? {}).every((chave) => chave === 'entry') &&
      JSON.stringify(config.project) === JSON.stringify(PROJETO) &&
      config.includeEntryExports === true
  } catch {
    // ausente ou ilegível: violação
  }
  if (!valido) {
    console.log(
      `${pasta}/knip.json: só valem as chaves ${CHAVES_KNIP[pasta].join(', ')}, com "project" ` +
        `${JSON.stringify(PROJETO)} e "includeEntryExports": true`,
    )
    violacoes.push(`${pasta}/knip.json`)
  }
  return violacoes
}

// as entradas de cada pacote estão em <pacote>/knip.json. --no-gitignore: um .gitignore não esconde arquivo
// shortcut: o knip não acusa .d.ts global sem uso (declare const X, sem import nem export): o tsc o lê sozinho;
// conferir se os nomes declarados são citados se um desses aparecer.
// shortcut: o knip não acusa "export * as nome from" sem uso em arquivo que é usado por outro export (arquivo
// novo sem uso e o que o módulo reexportado deixa sobrando ele acusa); conferir isso aqui se aparecer.
function knip(pasta) {
  const r = rodar(pasta, 'knip/bin/knip.js', [
    ...['-c', 'knip.json', '--no-gitignore', '--no-progress', '--reporter', 'json'],
    ...['--include', 'files,exports,types,nsExports,nsTypes,enumMembers,namespaceMembers'],
  ])
  let achados = []
  try {
    achados = JSON.parse(r.stdout).issues.flatMap(({ file, ...tipos }) =>
      Object.entries(tipos).flatMap(([tipo, itens]) =>
        [itens].flat().map(({ name }) => {
          console.log(`${pasta}/${file}: sem uso (${tipo}): ${name}`)
          return `${pasta}/${file}`
        }),
      ),
    )
  } catch {
    // sem o JSON esperado: cai na checagem abaixo
  }
  // 0 = limpo, 1 = achou algo; o resto é ferramenta ou configuração quebrada
  if (r.status !== 0 && !(r.status === 1 && achados.length > 0)) {
    process.stdout.write(r.saida)
    achados.push(`${pasta}/knip.json`)
  }
  return achados
}

// tira do resultado do knip o "arquivo sem uso" dos mocks que um vi.mock sem fábrica usa
const semMocks = (violacoes) => {
  const usados = fronteiras(ROOT, codigo).mocksUsados()
  return violacoes.filter((arquivo) => {
    if (!usados.has(arquivo)) return true
    console.log(`${arquivo}: usado por vi.mock, não conta`)
    return false
  })
}

function semUso() {
  return ['api', 'web'].flatMap((pasta) => {
    const marcados = codigo(pasta).filter((arquivo) => MARCADOR.test(readFileSync(path.join(ROOT, arquivo), 'utf8')))
    for (const arquivo of marcados) console.log(`${arquivo}: @public, @beta ou @alias esconde export sem uso`)
    const pacote = JSON.parse(readFileSync(path.join(ROOT, pasta, 'package.json'), 'utf8'))
    const cegas = SECOES_CEGAS.flatMap((secao) =>
      Object.keys(pacote[secao] ?? {}).map((nome) => {
        console.log(`${pasta}/package.json: ${nome} em ${secao}, que não é verificada: use dependencies`)
        return `${pasta}/package.json ${nome}`
      }),
    )
    return [
      ...semMocks(knip(pasta)),
      ...marcados,
      ...cegas,
      ...dependenciasSemUso(pasta, pacote),
      ...configuracaoKnip(pasta, pacote),
    ]
  })
}

// um gate novo é uma entrada aqui: [ID, função que devolve os arquivos em violação]
const GATES = [
  ['G1', tipos],
  ['G2', lint],
  ['G3', testes],
  ['G4', () => fronteiras(ROOT, codigo).httpSemDados()],
  ['G5', () => fronteiras(ROOT, codigo).ambiente()],
  ['G6', () => fronteiras(ROOT, codigo).servicosSemHttp()],
  ['G7', () => fronteiras(ROOT, codigo).pacoteOpenai()],
  ['G8', () => fronteiras(ROOT, codigo).frontSemApi()],
  ['G9', () => fronteiras(ROOT, codigo).ciclos()],
  ['G10', () => [...semUso(), ...fronteiras(ROOT, codigo).soltos()]],
  // regras próprias (scripts/gates-proprias.mjs)
  ['R1', () => rotasProtegidas(ROOT, codigo)],
  ['R2', () => migrationsImutaveis(ROOT)],
]

const violacoes = new Set()
for (const [id, gate] of GATES) {
  console.log(`\n== ${id}`)
  try {
    for (const arquivo of gate()) violacoes.add(`${id} ${arquivo}`)
  } catch (err) {
    console.log(err)
    violacoes.add(`${id} scripts/gates.mjs`)
  }
}

if (violacoes.size === 0) {
  console.log(`\nGates OK (${GATES.map(([id]) => id).join(', ')}).`)
} else {
  console.log(`\nViolações:\n${[...violacoes].join('\n')}`)
  process.exitCode = 1
}
