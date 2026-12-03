// Comando de gates: node scripts/gates.mjs
// Roda tudo, sem parar na primeira falha, e termina com uma linha "ID arquivo" por violação.
// Ferramenta que quebra ou falha sem apontar arquivo vira uma linha com o arquivo de configuração dela.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)))

// o ambiente do terminal não pode mudar o resultado (AI_MODE=openai faria um teste chamar a OpenAI)
const env = { ...process.env }
for (const nome of ['AI_MODE', 'OPENAI_API_KEY', 'DATABASE_URL', 'NODE_ENV']) delete env[nome]

const relativo = (pasta, arquivo) => path.relative(ROOT, path.resolve(ROOT, pasta, arquivo))

// roda uma ferramenta instalada em <pasta>/node_modules, nunca baixa nada
function rodar(pasta, bin, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, pasta, 'node_modules', bin), ...args], {
    cwd: path.join(ROOT, pasta),
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { ok: r.status === 0, saida: `${r.stdout || ''}${r.stderr || ''}${r.error || ''}`, stdout: r.stdout }
}

// todo arquivo de código de api/ ou web/, ignorando só as dependências e o build da raiz do pacote
function codigo(pasta, dir = pasta) {
  return readdirSync(path.join(ROOT, dir)).flatMap((nome) => {
    const arquivo = path.join(dir, nome)
    if (dir === pasta && (nome === 'node_modules' || nome === 'dist')) return []
    if (statSync(path.join(ROOT, arquivo)).isDirectory()) return codigo(pasta, arquivo)
    return /\.[mc]?[jt]sx?$/i.test(nome) ? [arquivo] : []
  })
}

const TSC = 'typescript/bin/tsc'

// semDependencias: ignora o que é apontado dentro de node_modules (os tipos de terceiros têm erros próprios)
// shortcut: augmentation nossa cujo erro o tsc só aponta em node_modules passa; comparar com os erros de
// terceiros sem os nossos .d.ts se isso virar problema
function compilar(pasta, extra, semDependencias) {
  const r = rodar(pasta, TSC, ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.json', ...extra])
  if (r.ok) return []
  const erros = [...r.saida.matchAll(/^(.+?)\(\d+,\d+\): error TS.*(?:\n .*)*/gm)]
    .map((m) => ({ texto: m[0], arquivo: relativo(pasta, m[1]) }))
    .filter((e) => !semDependencias || !/^(\.\.\/)*((api|web)\/)?node_modules\//.test(e.arquivo))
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

// o oxlint obedece a comentários que desligam regras; aqui eles são violação
function supressoes(pasta) {
  return readdirSync(path.join(ROOT, pasta), { recursive: true })
    .map((nome) => path.join(pasta, nome))
    .filter((arquivo) => {
      const completo = path.join(ROOT, arquivo)
      return statSync(completo).isFile() && /(eslint|oxlint)-disable/.test(readFileSync(completo, 'utf8'))
    })
}

function lint() {
  const arquivos = ['api', 'web'].flatMap((pasta) => {
    const r = rodar(pasta, 'oxlint/bin/oxlint', [
      ...['-c', '../.oxlintrc.json', '--disable-nested-config', '--no-ignore'],
      ...['--deny-warnings', '-f', 'json', '.'],
    ])
    let achados = []
    try {
      achados = JSON.parse(r.stdout).diagnostics
    } catch {
      // sem JSON: a ferramenta quebrou, e a saída crua é impressa abaixo
    }
    for (const d of achados) {
      const posicao = d.labels?.[0]?.span
      console.log(`${pasta}/${d.filename}:${posicao?.line}:${posicao?.column} ${d.message}`)
    }
    if (r.ok) return []
    if (achados.length === 0) process.stdout.write(r.saida)
    const comArquivo = achados.filter((d) => d.filename).map((d) => relativo(pasta, d.filename))
    return comArquivo.length > 0 ? comArquivo : ['.oxlintrc.json']
  })
  return [...arquivos, ...supressoes('api/src'), ...supressoes('web/src')]
}

function testes() {
  const temp = mkdtempSync(path.join(tmpdir(), 'balcao-gates-'))
  const relatorio = path.join(temp, 'vitest.json')
  try {
    const r = rodar('api', 'vitest/vitest.mjs', [
      ...['run', '--allowOnly=false', '--reporter=default'],
      ...['--reporter=json', `--outputFile.json=${relatorio}`],
    ])
    process.stdout.write(r.saida)
    if (r.ok) return []
    let arquivos = []
    try {
      const { testResults } = JSON.parse(readFileSync(relatorio, 'utf8'))
      arquivos = testResults.filter((t) => t.status !== 'passed').map((t) => relativo('api', t.name))
    } catch {
      // sem relatório: a ferramenta quebrou antes de testar
    }
    return arquivos.length > 0 ? arquivos : ['api/vitest.config.mts']
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// um gate novo é uma entrada aqui: [ID, função que devolve os arquivos em violação]
const GATES = [
  ['G1', tipos],
  ['G2', lint],
  ['G3', testes],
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
