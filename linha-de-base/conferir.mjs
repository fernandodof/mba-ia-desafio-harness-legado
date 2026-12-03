// Linha de base do que a suíte blackbox/ não cobre: status e corpo da API.
//   node linha-de-base/conferir.mjs           compara com esperado.txt (sai com 1 se mudou)
//   node linha-de-base/conferir.mjs --gravar  regrava esperado.txt (só no código original)
// Exige a API (API_URL, padrão http://localhost:4000) e o worker no ar. Grava dados no banco.
// Os casos de banco fora sobem uma segunda API, deste checkout, apontada para um banco que não existe.
//
// Gravada no código original (f3df920), junto com a suíte blackbox/: 8 arquivos, 51 de 51 testes passando.
// Os casos acrescentados na issue 07 foram gravados em d6396b0, antes da refatoração das camadas.
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const apiDir = path.join(here, '..', 'api')
try {
  process.loadEnvFile(path.join(apiDir, '.env'))
} catch {
  // sem .env: valem as variáveis do ambiente
}

let base = process.env.API_URL || 'http://localhost:4000'
const run = crypto.randomBytes(4).toString('hex')
const names = new Map() // id -> nome estável
const blocks = []

function normalize(text) {
  for (const [id, name] of names) text = text.replaceAll(id, `<${name}>`)
  return text
    .replaceAll(run, '<run>')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<data>')
}

const sortKeys = (_key, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v

async function call(method, url, { token, json, raw, type, file, headers: extra } = {}) {
  const headers = { ...extra }
  if (token) headers.Authorization = `Bearer ${token}`
  let body = raw
  if (json !== undefined) body = JSON.stringify(json)
  if (json !== undefined || raw !== undefined) headers['Content-Type'] = type || 'application/json'
  if (file) {
    body = new FormData()
    for (const { field = 'file', content = 'conteudo', mime = 'text/plain', name = 'nota.txt' } of file) {
      body.append(field, new Blob([content], { type: mime }), name)
    }
  }
  const res = await fetch(base + url, { method, headers, body, signal: AbortSignal.timeout(15000) })
  const text = await res.text()
  let data = text
  try {
    data = JSON.parse(text)
  } catch {
    // corpo que não é JSON fica como texto
  }
  return { status: res.status, body: data, headers: res.headers }
}

// Faz a chamada e grava o bloco na saída.
async function rec(label, method, url, options, tweak = (b) => b) {
  const res = await call(method, url, options)
  const body = JSON.stringify(tweak(res.body), sortKeys)
  blocks.push(normalize(`## ${label}\n${method} ${url}\n${res.status} ${body}`))
  return res
}

// Grava os cabeçalhos de CORS. A URL liberada vira <origem> (muda de ambiente para ambiente); "*",
// a ausência do cabeçalho e a devolução da origem de quem pediu continuam aparecendo.
async function recCors(label, method, url, headers = {}) {
  const asking = 'http://outra.exemplo'
  const res = await call(method, url, { headers: { Origin: asking, ...headers } })
  const allowed = String(res.headers.get('access-control-allow-origin'))
    .replace(asking, '<origem de quem pediu>')
    .replace(/^https?:\/\/[^<,\s]+$/, '<origem>')
  const methods = res.headers.get('access-control-allow-methods')
  blocks.push(`## ${label}\n${method} ${url}\n${res.status}\naccess-control-allow-origin: ${allowed}\naccess-control-allow-methods: ${methods}`)
}

async function login(email, password) {
  const res = await call('POST', '/api/auth/login', { json: { email, password } })
  if (res.status !== 200) throw new Error(`login falhou para ${email}: ${res.status} (a seed foi carregada?)`)
  return res.body
}

function signToken(sub, role) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const data = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub, role })}`
  const secret = process.env.JWT_SECRET || 'dev-secret'
  return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`
}

async function waitTriage(token, id) {
  for (let i = 0; i < 60; i++) {
    const res = await call('GET', `/api/tickets/${id}`, { token })
    if (res.body.triageStatus !== 'pending') return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('chamado continua em triagem: o worker está no ar?')
}

const NONE = '00000000-0000-0000-0000-000000000000'

async function apiUp() {
  const admin = await login('admin@balcao.dev', 'Admin@123')
  const agent = await login('agente@balcao.dev', 'Agente@123')
  const seed = await login('cliente@balcao.dev', 'Cliente@123')
  names.set(admin.user.id, 'admin').set(agent.user.id, 'agente').set(seed.user.id, 'cliente-seed')

  await rec('health com banco no ar', 'GET', '/api/health')
  await recCors('CORS: preflight', 'OPTIONS', '/api/tickets', { 'Access-Control-Request-Method': 'POST' })
  await recCors('CORS: resposta comum', 'GET', '/api/health')

  // JSON, rotas e tamanho
  await rec('JSON inválido', 'POST', '/api/auth/login', { raw: '{"email":' })
  await rec('JSON que não é objeto nem lista', 'POST', '/api/auth/login', { raw: '"texto"' })
  await rec('JSON acima do limite do express', 'POST', '/api/auth/login', { json: { email: 'x'.repeat(200000) } })
  await rec('rota inexistente', 'GET', '/api/nao-existe')
  await rec('rota fora de /api', 'GET', '/nao-existe')
  await rec('método sem rota, autenticado', 'DELETE', '/api/tickets', { token: admin.token })
  await rec('método sem rota, sem token', 'DELETE', '/api/tickets')

  // cadastro e login
  const email = `base-${run}@teste.dev`
  const person = { name: 'Base', email, password: 'senha-forte-123' }
  const created = await call('POST', '/api/auth/register', { json: person })
  names.set(created.body.id, 'cliente')
  blocks.push(normalize(`## cadastro\nPOST /api/auth/register\n${created.status} ${JSON.stringify(created.body, sortKeys)}`))
  await rec('e-mail repetido', 'POST', '/api/auth/register', { json: person })
  await rec('cadastro vazio', 'POST', '/api/auth/register', { json: {} })
  await rec('cadastro sem Content-Type JSON', 'POST', '/api/auth/register', { raw: 'oi', type: 'text/plain' })
  await rec('cadastro sem nome', 'POST', '/api/auth/register', { json: { ...person, name: '  ' } })
  await rec('cadastro com e-mail inválido', 'POST', '/api/auth/register', { json: { ...person, email: 'x' } })
  await rec('cadastro com senha curta', 'POST', '/api/auth/register', { json: { ...person, password: '123' } })
  await rec('cadastro sem e-mail', 'POST', '/api/auth/register', { json: { name: 'A', password: '12345678' } })
  await rec('login vazio', 'POST', '/api/auth/login', { json: {} })
  await rec('login sem senha', 'POST', '/api/auth/login', { json: { email } })
  await rec('senha errada', 'POST', '/api/auth/login', { json: { email, password: 'errada-123' } })
  await rec('e-mail inexistente', 'POST', '/api/auth/login', { json: { email: `nada-${run}@teste.dev`, password: 'x' } })
  const { token } = (await rec('login do admin', 'POST', '/api/auth/login', { json: { email: 'admin@balcao.dev', password: 'Admin@123' } })).body
  await rec('login com espaços e maiúsculas no e-mail', 'POST', '/api/auth/login', { json: { email: '  ADMIN@Balcao.DEV  ', password: 'Admin@123' } })
  const customer = await login(email, person.password)
  const other = await call('POST', '/api/auth/register', { json: { ...person, email: `outro-${run}@teste.dev` } })
  const intruder = await login(other.body.email, person.password)
  await rec('me', 'GET', '/api/auth/me', { token: customer.token })
  await rec('sem token', 'GET', '/api/auth/me')
  await rec('Authorization sem Bearer', 'GET', '/api/auth/me', { headers: { Authorization: 'Basic abc' } })
  await rec('token inválido', 'GET', '/api/auth/me', { token: 'nao-e-um-jwt' })
  await rec('token de usuário que não existe', 'GET', '/api/auth/me', { token: signToken(NONE, 'admin') })

  // chamados
  const c = customer.token
  const ticketBody = { title: 'Fatura em dobro, urgente', description: 'Paguei duas vezes a mesma fatura.' }
  const t = await call('POST', '/api/tickets', { token: c, json: ticketBody })
  names.set(t.body.id, 'chamado')
  blocks.push(normalize(`## chamado criado\nPOST /api/tickets\n${t.status} ${JSON.stringify(t.body, sortKeys)}`))
  const url = `/api/tickets/${t.body.id}`
  await waitTriage(c, t.body.id)

  await rec('chamado vazio', 'POST', '/api/tickets', { token: c, json: {} })
  await rec('chamado sem descrição', 'POST', '/api/tickets', { token: c, json: { title: 'Título válido' } })
  await rec('título curto', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, title: 'ab' } })
  await rec('título curto depois de tirar espaços', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, title: '  ab  ' } })
  await rec('título longo', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, title: 'x'.repeat(121) } })
  await rec('descrição curta', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, description: 'curta' } })
  await rec('descrição longa', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, description: 'x'.repeat(5001) } })
  await rec('título que não é texto', 'POST', '/api/tickets', { token: c, json: { ...ticketBody, title: 1 } })
  await rec('atendente não abre chamado', 'POST', '/api/tickets', { token: agent.token, json: ticketBody })
  await rec('atendente com chamado vazio', 'POST', '/api/tickets', { token: agent.token, json: {} })
  await rec('status inválido', 'GET', '/api/tickets?status=xyz', { token: c })
  await rec('status repetido', 'GET', '/api/tickets?status=open&status=open', { token: c })
  await rec('página inválida', 'GET', '/api/tickets?page=abc', { token: c })
  await rec('lista sem token', 'GET', '/api/tickets')
  await rec('chamado inexistente', 'GET', `/api/tickets/${NONE}`, { token: c })
  await rec('chamado de outro cliente', 'GET', url, { token: intruder.token })

  await rec('cliente não assume', 'POST', `${url}/assign`, { token: c })
  await rec('cliente não assume nem o inexistente', 'POST', `/api/tickets/${NONE}/assign`, { token: c })
  await rec('cliente não resolve', 'POST', `${url}/resolve`, { token: c })
  await rec('assumir inexistente', 'POST', `/api/tickets/${NONE}/assign`, { token })
  await rec('resolver sem ter assumido', 'POST', `${url}/resolve`, { token: agent.token })
  await rec('resolver chamado aberto', 'POST', `${url}/resolve`, { token })
  await rec('atendente assume', 'POST', `${url}/assign`, { token: agent.token })

  await rec('resposta', 'POST', `${url}/replies`, { token: agent.token, json: { body: 'Estamos vendo.' } })
  await rec('resposta vazia', 'POST', `${url}/replies`, { token: c, json: { body: ' ' } })
  await rec('resposta longa', 'POST', `${url}/replies`, { token: c, json: { body: 'x'.repeat(5001) } })
  await rec('resposta sem body', 'POST', `${url}/replies`, { token: c, json: {} })
  await rec('resposta inválida em chamado inexistente', 'POST', `/api/tickets/${NONE}/replies`, { token: c, json: {} })

  // anexos
  const up = `${url}/attachments`
  await rec('upload sem arquivo', 'POST', up, { token: c })
  await rec('upload sem arquivo, corpo JSON', 'POST', up, { token: c, json: {} })
  await rec('upload com campo errado', 'POST', up, { token: c, file: [{ field: 'arquivo' }] })
  await rec('upload com dois arquivos', 'POST', up, { token: c, file: [{}, {}] })
  await rec('upload multipart sem boundary', 'POST', up, { token: c, raw: 'x', type: 'multipart/form-data' })
  await rec('upload sem arquivo em chamado inexistente', 'POST', `/api/tickets/${NONE}/attachments`, { token: c })
  await rec('upload com campo errado em chamado inexistente', 'POST', `/api/tickets/${NONE}/attachments`, { token: c, file: [{ field: 'arquivo' }] })
  await rec('upload de tipo não suportado', 'POST', up, { token: c, file: [{ mime: 'image/gif', name: 'a.gif' }] })
  await rec('upload acima de 5 MB', 'POST', up, { token: c, file: [{ content: new Uint8Array(5 * 1024 * 1024 + 1) }] })
  await rec('upload de tipo não suportado e acima de 5 MB', 'POST', up, { token: c, file: [{ content: new Uint8Array(5 * 1024 * 1024 + 1), mime: 'image/gif', name: 'a.gif' }] })
  const att = await rec('upload com nome acentuado', 'POST', up, { token: c, file: [{ name: 'relatório.txt' }] })
  const dl = await call('GET', `/api/attachments/${att.body.id}/download`, { token: c })
  blocks.push(`## download\nGET /api/attachments/<uuid>/download\n${dl.status} ${JSON.stringify(dl.body)}\ncontent-type: ${dl.headers.get('content-type')}\ncontent-disposition: ${dl.headers.get('content-disposition')}`)
  await rec('anexo de outro cliente', 'GET', `/api/attachments/${att.body.id}/download`, { token: intruder.token })
  await rec('anexo inexistente', 'GET', `/api/attachments/${NONE}/download`, { token })
  await rec('download sem token', 'GET', `/api/attachments/${NONE}/download`)

  await rec('segundo upload', 'POST', up, { token: c, file: [{ mime: 'application/pdf', name: 'segundo.pdf' }] })

  // ordem entre autenticação, multer, dono do chamado e validação (nada disto muda o chamado)
  const x = intruder.token
  await rec('upload sem token com campo errado', 'POST', up, { file: [{ field: 'arquivo' }] })
  await rec('upload por outro cliente', 'POST', up, { token: x, file: [{}] })
  await rec('upload sem arquivo por outro cliente', 'POST', up, { token: x })
  await rec('upload de tipo não suportado por outro cliente', 'POST', up, { token: x, file: [{ mime: 'image/gif', name: 'a.gif' }] })
  await rec('upload com campo errado por outro cliente', 'POST', up, { token: x, file: [{ field: 'arquivo' }] })
  await rec('resposta por outro cliente', 'POST', `${url}/replies`, { token: x, json: { body: 'oi' } })
  await rec('resposta vazia por outro cliente', 'POST', `${url}/replies`, { token: x, json: {} })
  await rec('detalhe inexistente pelo atendente', 'GET', `/api/tickets/${NONE}`, { token: agent.token })
  await rec('resolver inexistente', 'POST', `/api/tickets/${NONE}/resolve`, { token })
  await rec('sugestão sem token', 'POST', `${url}/suggest-reply`)
  await rec('sugestão do admin', 'POST', `${url}/suggest-reply`, { token })

  // detalhe, sugestão, resolução e estatísticas
  await rec('detalhe com resposta e anexos', 'GET', url, { token: c })
  await rec('lista do cliente', 'GET', '/api/tickets', { token: c })
  await rec('lista do cliente filtrada por status', 'GET', '/api/tickets?status=resolved', { token: c })
  await rec('sugestão fake', 'POST', `${url}/suggest-reply`, { token: agent.token })
  await rec('cliente não pede sugestão', 'POST', `${url}/suggest-reply`, { token: c })
  await rec('cliente não pede sugestão nem do inexistente', 'POST', `/api/tickets/${NONE}/suggest-reply`, { token: c })
  await rec('sugestão para chamado inexistente', 'POST', `/api/tickets/${NONE}/suggest-reply`, { token })
  await rec('atendente resolve', 'POST', `${url}/resolve`, { token: agent.token })
  await rec('assumir resolvido', 'POST', `${url}/assign`, { token: agent.token })
  await rec('resolver resolvido', 'POST', `${url}/resolve`, { token })
  const zero = (b) => JSON.parse(JSON.stringify(b, (_k, v) => (typeof v === 'number' ? '<n>' : v)))
  await rec('estatísticas', 'GET', '/api/stats', { token }, zero)
  await rec('estatísticas sem ser admin', 'GET', '/api/stats', { token: agent.token })
  await rec('estatísticas sem token', 'GET', '/api/stats')

  const quoted = await rec('upload com aspas no nome', 'POST', up, { token: agent.token, file: [{ name: 'a "b" ç.txt' }] })
  const adminDownload = await call('GET', `/api/attachments/${quoted.body.id}/download`, { token })
  blocks.push(`## download com aspas, pelo admin\nGET /api/attachments/<uuid>/download\n${adminDownload.status} ${JSON.stringify(adminDownload.body)}\ncontent-type: ${adminDownload.headers.get('content-type')}\ncontent-disposition: ${adminDownload.headers.get('content-disposition')}`)
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function databaseDown() {
  const port = await freePort()
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: apiDir,
    env: { ...process.env, PORT: String(port), DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x?connect_timeout=2' },
    stdio: 'ignore',
  })
  try {
    base = `http://localhost:${port}`
    for (let i = 0; ; i++) {
      try {
        await call('GET', '/nao-existe')
        break
      } catch (err) {
        if (i === 60 || child.exitCode !== null) throw new Error(`a API sem banco não subiu: ${err.message}`)
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    const token = signToken(NONE, 'admin')
    await rec('banco fora: health', 'GET', '/api/health')
    await rec('banco fora: login', 'POST', '/api/auth/login', { json: { email: 'admin@balcao.dev', password: 'Admin@123' } })
    await rec('banco fora: lista', 'GET', '/api/tickets', { token })
    await rec('banco fora: estatísticas', 'GET', '/api/stats', { token })
    await rec('banco fora: me', 'GET', '/api/auth/me', { token })
    await rec('banco fora: cadastro válido', 'POST', '/api/auth/register', { json: { name: 'A', email: 'a@b.dev', password: '12345678' } })
    await rec('banco fora: cadastro inválido', 'POST', '/api/auth/register', { json: {} })
    await rec('banco fora: login inválido', 'POST', '/api/auth/login', { json: {} })
    await rec('banco fora: detalhe', 'GET', `/api/tickets/${NONE}`, { token })
    await rec('banco fora: sugestão', 'POST', `/api/tickets/${NONE}/suggest-reply`, { token })
    await rec('banco fora: upload', 'POST', `/api/tickets/${NONE}/attachments`, { token, file: [{}] })
    await rec('banco fora: download', 'GET', `/api/attachments/${NONE}/download`, { token })
  } finally {
    child.kill()
  }
}

await apiUp()
await databaseDown()

const expected = path.join(here, 'esperado.txt')
const output = blocks.join('\n\n') + '\n'
if (process.argv.includes('--gravar')) {
  fs.writeFileSync(expected, output)
  console.log(`linha de base gravada: ${blocks.length} casos`)
} else if (fs.readFileSync(expected, 'utf8') === output) {
  console.log(`linha de base ok: ${blocks.length} casos iguais`)
} else {
  const actual = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'linha-de-base-')), 'obtido.txt')
  fs.writeFileSync(actual, output)
  spawnSync('git', ['diff', '--no-index', '--', expected, actual], { stdio: 'inherit' })
  console.error(`linha de base MUDOU (obtido em ${actual})`)
  process.exitCode = 1
}
