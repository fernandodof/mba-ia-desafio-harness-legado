// Autoteste do comando de gates: node scripts/gates-teste.mjs
// Planta cada caso, roda os gates, exige a linha "ID arquivo" e apaga o que criou.
// Só roda com o git status limpo. De arquivo que já existia, só mexe nos de "alterados", "patch" e "registrar", e
// devolve o conteúdo original, também na interrupção (menos com kill -9: aí é git checkout nesses arquivos).
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const teste = (corpo) => `import { expect, it } from 'vitest'\n${corpo}\n`
const comAny = 'export const x: any = 1\n'
const erroDeTipo = "export const n: number = 'muitos'\n"

// põe cada nome na seção do package.json
const declarar = (secao, nomes) => (json) => {
  for (const nome of nomes) (json[secao] ??= {})[nome] = '*'
}
const SEM_USO_API = ['ws', 'undici', 'jsdom', 'vite', 'path', '@vitest/ui', '@opentelemetry/api', '@types/bun', '@types/ws']
const SEM_USO_WEB = ['sass', 'yaml', 'tsx', 'esbuild', '@types/node', '@types/yaml']

const PATCH_R1 = 'exemplos-de-violacao/R1-rota-async-sem-protecao.patch'
const PATCH_R2 = 'exemplos-de-violacao/R2-migration-editada.patch'
const LISTA = 'api/prisma/migrations.sha256'
const rota = (corpo) =>
  `import { Router } from 'express'\nconst r = Router()\nconst q = () => Promise.resolve(1)\n${corpo}\nexport default r\n`

// cada caso: arquivos plantados, arquivos alterados (JSON ou texto) ou patch, linhas exigidas e (opcionais) linhas
// proibidas, trechos exigidos na saída, registrar (roda antes o passo da migration nova) e o código de saída
const CASOS = [
  {
    nome: 'supressões de tipo em qualquer forma que o TypeScript aceita',
    arquivos: {
      'api/src/zz_gates/a.ts': `/// @ts-nocheck\n${erroDeTipo}`,
      'web/src/zz_gates/b.ts': `// @TS-NOCHECK\n${erroDeTipo}`,
      'web/src/zz_gates/c.ts': `/* @ts-ignore */\n${erroDeTipo}`,
      'api/prisma/zz_gates.ts': `//@Ts-NoCheck\n${erroDeTipo}`,
    },
    linhas: [
      'G2 api/src/zz_gates/a.ts',
      'G2 web/src/zz_gates/b.ts',
      'G2 web/src/zz_gates/c.ts',
      'G2 api/prisma/zz_gates.ts',
    ],
  },
  {
    nome: 'erro de tipo em .d.ts nosso',
    arquivos: {
      'web/src/zz_gates.d.ts': 'export type T = NaoExiste\n',
      'api/src/zz_gates.d.ts': "import type { X } from './nao-existe'\nexport type T = X\n",
    },
    linhas: ['G1 web/src/zz_gates.d.ts', 'G1 api/src/zz_gates.d.ts'],
  },
  {
    nome: 'import sem uso e any em .d.ts',
    arquivos: {
      'api/src/zz_gates.d.ts': "import type { Role } from './domain/ticket'\nexport type T = number\n",
      'web/src/zz_gates.d.ts': 'export type T = any\n',
    },
    linhas: ['G2 api/src/zz_gates.d.ts', 'G2 web/src/zz_gates.d.ts'],
  },
  {
    nome: 'arquivos que o tsc não lê',
    arquivos: {
      'api/src/.zz_gates/a.ts': erroDeTipo,
      'api/src/jspm_packages/zz_gates.ts': erroDeTipo,
      'web/src/zz_gates/x.ts': 'export const a = 1\n',
      'web/src/zz_gates/x.tsx': erroDeTipo,
    },
    linhas: ['G1 api/src/.zz_gates/a.ts', 'G1 api/src/jspm_packages/zz_gates.ts', 'G1 web/src/zz_gates/x.tsx'],
  },
  {
    nome: 'arquivos escondidos do lint por .gitignore',
    arquivos: {
      'web/src/zz_gates/.gitignore': '*\n',
      'web/src/zz_gates/a.ts': comAny,
      'api/src/.balcao/zz_gates.ts': comAny,
    },
    linhas: ['G2 web/src/zz_gates/a.ts', 'G2 api/src/.balcao/zz_gates.ts'],
  },
  {
    nome: 'teste que o vitest não encontra',
    arquivos: { 'api/src/node_modules/zz_gates.test.ts': teste("it('x', () => expect(1).toBe(2))") },
    linhas: ['G3 api/src/node_modules/zz_gates.test.ts'],
  },
  {
    nome: 'erro não tratado aponta o arquivo de teste, mesmo com outro teste falhando',
    arquivos: {
      'api/src/zz_gates/a.test.ts': teste("it('x', () => { void Promise.reject(new Error('solto')) })"),
      'api/src/zz_gates/b.test.ts': teste(
        "it('x', async () => { setTimeout(() => { throw new Error('tarde') }); await new Promise((r) => setTimeout(r, 20)) })",
      ),
      'api/src/zz_gates/c.test.ts': teste("it('x', () => expect(1).toBe(2))"),
    },
    linhas: ['G3 api/src/zz_gates/a.test.ts', 'G3 api/src/zz_gates/b.test.ts', 'G3 api/src/zz_gates/c.test.ts'],
    proibidas: ['G3 api/vitest.config.mts'],
  },
  {
    nome: 'teste pulado, todo ou it.fails não conta como passar',
    arquivos: {
      'api/src/zz_gates/a.test.ts': teste("it.skip('x', () => expect(1).toBe(2))"),
      'api/src/zz_gates/b.test.ts': teste("it('ok', () => {})\nit.todo('x', () => expect(1).toBe(2))"),
      'api/src/zz_gates/c.test.ts': teste("it.fails('x', () => expect(1).toBe(2))"),
    },
    linhas: ['G3 api/src/zz_gates/a.test.ts', 'G3 api/src/zz_gates/b.test.ts', 'G3 api/src/zz_gates/c.test.ts'],
  },
  {
    nome: 'process.env e import.meta.env fora de config, em qualquer forma',
    arquivos: {
      'api/src/zz_gates/a.ts': 'const { env } = process\nexport const a = env.X\n',
      'api/src/zz_gates/b.ts': "import { env } from 'node:process'\nexport const b = env.X\n",
      'api/src/zz_gates/c.test.ts': teste("it('x', () => expect(globalThis['process']['env']).toBeDefined())"),
      'web/src/zz_gates/d.tsx': 'const meta = import.meta\nexport const d = meta.env.MODE\n',
      'api/src/zz_gates/e.ts': 'export { process as p }\n',
      'api/src/zz_gates/f.ts': 'const g = globalThis\nexport const f = g.process.env.X\n',
      'api/src/zz_gates/g.ts': 'export const g = globalThis\n',
      'api/src/zz_gates/h.ts': 'export const h = process.valueOf()\n',
      // o singleton do Prisma, o process importado e os tipos não leem o ambiente
      'api/src/zz_gates/limpo.ts': [
        '// process.env',
        "import process from 'node:process'",
        "import { PrismaClient } from '@prisma/client'",
        'const g = globalThis as unknown as { prisma?: PrismaClient }',
        'export const prisma = g.prisma ?? new PrismaClient()',
        'g.prisma = prisma',
        'export type G = typeof globalThis | typeof process',
        "export const l = ['process.env', process.pid, { process: 1 }.process, typeof process]",
      ].join('\n'),
    },
    linhas: [
      'G5 api/src/zz_gates/a.ts',
      'G5 api/src/zz_gates/b.ts',
      'G5 api/src/zz_gates/c.test.ts',
      'G5 web/src/zz_gates/d.tsx',
      'G5 api/src/zz_gates/e.ts',
      'G5 api/src/zz_gates/f.ts',
      'G5 api/src/zz_gates/g.ts',
      'G5 api/src/zz_gates/h.ts',
    ],
    proibidas: ['G5 api/src/zz_gates/limpo.ts'],
  },
  {
    nome: 'openai fora de integrations',
    arquivos: {
      'api/src/zz_gates/a.ts': "export * from 'openai'\n",
      'api/src/zz_gates/b.ts': 'export const b = () => import(`openai/resources`)\n',
      'web/src/zz_gates/c.ts': "export type C = typeof import('openai')\n",
      'api/src/zz_gates/d.mts':
        "import { createRequire as cr } from 'node:module'\nexport const d = cr(import.meta.url)('openai')\n",
      'api/src/zz_gates/e.js': "/** @type {import('openai').default} */\nexport let e\n",
      'api/src/integrations/zz_gates.ts': "export * from 'openai'\n",
    },
    linhas: [
      'G7 api/src/zz_gates/a.ts',
      'G7 api/src/zz_gates/b.ts',
      'G7 web/src/zz_gates/c.ts',
      'G7 api/src/zz_gates/d.mts',
      'G7 api/src/zz_gates/e.js',
    ],
    proibidas: ['G7 api/src/integrations/zz_gates.ts'],
  },
  {
    nome: 'http alcançando Prisma ou repositório',
    arquivos: {
      'api/src/http/zz_gates/a.ts': "export * from '../../repositories/user-repository'\n",
      'api/src/http/zz_gates/b.ts': "export type B = typeof import('@prisma/client/runtime/library')\n",
      'api/src/http/zz_gates/c.test.ts': teste("it('x', async () => expect(await import('../../Repositories/prisma')).toBeDefined())"),
      'api/src/http/zz_gates/d.ts': "export type D = import('../../../node_modules/.prisma/client').User\n",
      'api/src/http/zz_gates/e.ts': "import type { NewUser } from '../../domain/zz_gates'\nexport type E = NewUser\n",
      'api/src/domain/zz_gates.ts': "import type { NewUser } from '../repositories/user-repository'\nexport type { NewUser }\n",
      // o repasse como default vale mesmo embrulhado em parênteses ou "as"
      'api/src/http/zz_gates/f.ts': "export { default } from '../../utils/zz_gates_f'\n",
      'api/src/utils/zz_gates_f.ts': "import { prisma } from '../repositories/prisma'\nexport default (prisma)\n",
      'api/src/http/zz_gates/g.ts': "export { default } from '../../utils/zz_gates_g'\n",
      'api/src/utils/zz_gates_g.ts': "import { prisma } from '../repositories/prisma'\nexport default prisma as unknown\n",
      // chegar aos dados pelos serviços montados é o caminho certo
      'api/src/http/zz_gates/limpo.ts': "// from '@prisma/client'\nexport { authService } from '../../container'\n",
    },
    linhas: ['a.ts', 'b.ts', 'c.test.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'].map((nome) => `G4 api/src/http/zz_gates/${nome}`),
    proibidas: ['G4 api/src/http/zz_gates/limpo.ts'],
    // a mensagem diz por qual arquivo o acesso passa
    trechos: ['[repasse: api/src/domain/zz_gates.ts]'],
  },
  {
    nome: 'serviço conhecendo Express, Multer ou http/, mesmo só tipos',
    arquivos: {
      'api/src/services/zz_gates/a.ts': "import type { Request } from 'express-serve-static-core'\nexport type A = Request\n",
      'api/src/services/zz_gates/b.ts': "export type B = typeof import('multer')\n",
      'api/src/services/zz_gates/c.ts': 'export type C = Express.Multer.File\n',
      'api/src/services/zz_gates/d.test.ts': teste("it('x', async () => expect(await import('../../http/errors')).toBeDefined())"),
      'api/src/services/zz_gates/e.ts': "export type { E } from '../../utils/zz_gates'\n",
      'api/src/utils/zz_gates.ts': "export type { Request as E } from 'express'\n",
      'api/src/services/zz_gates/f.js': '/** @param {Express.Request} req */\nexport const f = (req) => req\n',
      'api/src/services/zz_gates/limpo.ts': "// Express.Request\nexport { HttpError } from '../../domain/errors'\n",
    },
    linhas: ['a.ts', 'b.ts', 'c.ts', 'd.test.ts', 'e.ts', 'f.js'].map((nome) => `G6 api/src/services/zz_gates/${nome}`),
    proibidas: ['G6 api/src/services/zz_gates/limpo.ts'],
  },
  {
    nome: 'front importando de api/, mesmo só tipos',
    arquivos: {
      'web/src/zz_gates/a.ts': "export * from '../../../api/src/domain/ticket'\n",
      'web/src/zz_gates/b.tsx': "export type B = import('../../../api/src/domain/ticket').Role\n",
      'web/src/zz_gates/c.ts': '/// <reference path="../../../api/src/domain/ticket.ts" />\nexport const c = 1\n',
      'web/src/zz_gates/d.ts': "export const d = new URL('../../../api/src/domain/ticket.ts', import.meta.url)\n",
      'web/src/zz_gates/e.ts': "export const e = import.meta.glob('../../../*/src/domain/*.ts')\n",
      'web/src/zz_gates/f.js': "/** @import { Role } from '../../../api/src/domain/ticket' */\nexport const f = 1\n",
      'web/src/zz_gates/limpo.ts': [
        "// from '../../../api/x'",
        "export { apiFetch } from '../../api/client'",
        "export const l = [new URL('./x.png', import.meta.url), import.meta.glob('../pages/*.tsx')]",
      ].join('\n'),
      'web/src/zz_gates/g.css': "@import '../../../api/x.css';\n",
      'web/src/zz_gates/h.css': 'p { background: url(../../../api/x.png) }\n',
      'web/src/zz_gates/i.css': "@import url('../../../api/x.css');\n",
      'web/src/zz_gates/j.css': '@import url(../../../api/x.css);\n',
      'web/src/zz_gates/k.css': '@import"../../../api/x.css";\n',
      'web/src/zz_gates/l.css': "@import/**/'../../../api/x.css';\n",
      'web/src/zz_gates/m.css': "a::after { content: '/*' }\n@import '../../../api/x.css';\n/* fim */\n",
      'web/src/zz_gates/n.css': 'p { background: image-set(url(/x.png) 1x, "../../../api/x.png" 2x) }\n',
      'web/src/zz_gates/o.pcss': "@import '../../../api/x.css';\n",
      'web/src/zz_gates/p.postcss': "@import '../../../api/x.css';\n",
      'web/src/zz_gates/q.css': "@import 'balcao-api/x.css';\n",
      'web/zz_gates.css': "@import '../api/x.css';\n",
      'web/src/zz_gates/limpo.css': [
        "/* @import '../../../api/x.css'; url(../../../api/x) */",
        "@import '../styles.css';",
        "@import url('http://x.test/api/x.css');",
        "p { background: url('data:,x'), url(/api/x.png), url(https://x.test/api/*) }",
        'p { fill: url(#a); background: image-set("/api/x.png" 1x type("image/png")) }',
      ].join('\n'),
    },
    linhas: [
      ...['a.ts', 'b.tsx', 'c.ts', 'd.ts', 'e.ts', 'f.js', 'g.css', 'h.css', 'i.css', 'j.css', 'k.css', 'l.css'],
      ...['m.css', 'n.css', 'o.pcss', 'p.postcss', 'q.css'],
    ]
      .map((nome) => `G8 web/src/zz_gates/${nome}`)
      .concat('G8 web/zz_gates.css'),
    proibidas: ['G8 web/src/zz_gates/limpo.ts', 'G8 web/src/zz_gates/limpo.css'],
  },
  {
    nome: 'ciclo só de tipo, por import(), por export from, em teste e do arquivo com ele mesmo',
    arquivos: {
      'api/src/zz_gates/sub/a.ts': "import type { B } from './b'\nexport type A = { b?: B }\n",
      'api/src/zz_gates/sub/b.ts': "export type B = { a?: import('./a').A }\n",
      'api/src/zz_gates/c.test.ts': teste("import { d } from './d'\nit('x', () => expect(d).toBeDefined())\nexport const c = 1"),
      'api/src/zz_gates/d.ts': "export const d = () => import('./c.test')\n",
      'web/src/zz_gates/index.ts': "export * from './e'\n",
      'web/src/zz_gates/e.tsx': "import * as todos from '.'\nexport const e = () => <p>{Object.keys(todos)}</p>\n",
      'web/src/zz_gates/f.ts': "import * as eu from './f'\nexport const f = () => eu\n",
      // quem só chega a um ciclo não faz parte dele
      'web/src/zz_gates/limpo.ts': "export { f } from './f'\n",
    },
    linhas: [
      'G9 api/src/zz_gates/sub/a.ts',
      'G9 api/src/zz_gates/sub/b.ts',
      'G9 api/src/zz_gates/c.test.ts',
      'G9 api/src/zz_gates/d.ts',
      'G9 web/src/zz_gates/index.ts',
      'G9 web/src/zz_gates/e.tsx',
      'G9 web/src/zz_gates/f.ts',
    ],
    proibidas: ['G9 web/src/zz_gates/limpo.ts'],
  },
  {
    nome: 'arquivo e export sem uso, com os nomes e marcadores que costumam escapar',
    arquivos: {
      // index.ts é entrada por padrão no knip; .gitignore e CSS não escondem nada
      'api/src/zz_gates/sub/index.ts': 'export const a = 1\n',
      // sem a entrada própria do vitest em knip.json, o plugin dele trata __mocks__ como entrada
      'api/src/zz_gates/__mocks__/m.ts': 'export const m = 1\n',
      'api/src/zz_gates/.gitignore': '*\n',
      'web/src/zz_gates/b.tsx': 'export default function B() { return null }\n',
      'web/src/zz_gates/c.css': 'p { margin: 0 }\n',
      'api/src/zz_gates/d.ts': 'export const usado = 1\nexport type Sobra = number\n',
      'api/src/zz_gates/e.ts': '/** @public */\nexport const e = 1\nexport enum E { A, B }\n',
      // export usado só por teste conta como usado
      'api/src/zz_gates/limpo.ts': 'export const limpo = 1\n',
      'api/src/zz_gates/f.test.ts': teste(
        "import { usado } from './d'\nimport { e, E } from './e'\nimport { limpo } from './limpo'\n" +
          "it('x', () => expect([usado, e, E.A, limpo]).toBeDefined())\nexport const f = 1",
      ),
    },
    linhas: [
      'G10 api/src/zz_gates/sub/index.ts',
      'G10 api/src/zz_gates/__mocks__/m.ts',
      'G10 web/src/zz_gates/b.tsx',
      'G10 web/src/zz_gates/c.css',
      'G10 api/src/zz_gates/d.ts',
      'G10 api/src/zz_gates/e.ts',
      'G10 api/src/zz_gates/f.test.ts',
    ],
    proibidas: ['G10 api/src/zz_gates/limpo.ts', 'G10 api/knip.json', 'G10 web/knip.json'],
    trechos: ['sem uso (types): Sobra', 'sem uso (enumMembers): B', '@public, @beta ou @alias'],
  },
  {
    nome: 'dependência sem uso que o knip contaria como usada (peer de outra, @types), em qualquer seção',
    alterados: {
      'api/package.json': [declarar('dependencies', SEM_USO_API), declarar('peerDependencies', ['zz-peer'])],
      'web/package.json': [declarar('devDependencies', SEM_USO_WEB), declarar('optionalDependencies', ['zz-opcional'])],
    },
    linhas: [
      ...[...SEM_USO_API, 'zz-peer'].map((nome) => `G10 api/package.json ${nome}`),
      ...[...SEM_USO_WEB, 'zz-opcional'].map((nome) => `G10 web/package.json ${nome}`),
    ],
    // usadas só por script ou pela exceção
    proibidas: ['G10 api/package.json tsx', 'G10 api/package.json @types/cors', 'G10 web/package.json vite'],
  },
  {
    nome: 'configuração que calaria o knip',
    alterados: {
      'api/package.json': [(json) => (json.knip = { ignore: ['**'] })],
      'web/knip.json': [(json) => (json.ignoreDependencies = ['.*'])],
      'api/knip.json': [(json) => json.project.push('!src/**')],
    },
    linhas: ['G10 api/package.json knip', 'G10 web/knip.json', 'G10 api/knip.json'],
  },
  {
    nome: 'handler async sem proteção, nas formas de registrar',
    arquivos: {
      'api/src/http/zz_gates/a.ts': rota("r.route('/x').get([async () => { await q() }])"),
      'api/src/http/zz_gates/b.ts': rota("import { h } from '../../utils/zz_gates_r1'\nr.use('/x', h)"),
      'api/src/utils/zz_gates_r1.ts': 'export const h = async () => { await Promise.resolve() }\n',
      'api/src/http/zz_gates/c.ts': rota("r.get('/x', (_req, res) => { q().then(() => res.end()) })"),
      'api/src/http/zz_gates/d.ts': rota("r.get('/x', async (_req, res) => { try { res.json(await q()) } catch (e) { throw e } })"),
      'api/src/http/zz_gates/e.ts': rota("r.get('/x', async (_req, res) => { try { return q() } catch { res.end() } })"),
      'api/src/http/zz_gates/f.ts': rota("r.post('/x', h)\nasync function h() { await q() }"),
      // o h do .catch passado por nome é conferido como o escrito no lugar
      'api/src/http/zz_gates/g.ts': rota("const h = async () => { await q() }\nr.get('/x', () => { q().catch(h) })"),
      'api/src/http/zz_gates/h.ts': rota("function h(e: unknown) { throw e }\nr.get('/x', () => { q().catch(h) })"),
      'api/src/http/zz_gates/i.ts': rota("const o = { h: async () => { await q() } }\nr.get('/x', o['h'])"),
      'api/src/http/zz_gates/j.ts': rota("const hs = [async () => { await q() }]\nr.get('/x', hs[0])"),
      'api/src/http/zz_gates/k.ts': rota("r.get('/x', (_req, res) => { void q(); res.end() })"),
      'api/src/http/zz_gates/l.ts': rota("r.get('/x', (req, res) => { if (req.query.a) return req.query.b && q(); res.end() })"),
      'api/src/http/zz_gates/limpo.ts': rota(
        [
          "import { asyncHandler } from '../errors'",
          // dentro do try, promise que é argumento, parte de expressão ou guardada não é julgada
          "const espera = <T>(p: T) => p\nconst c = Math.random() > 0.5",
          "r.get('/e', async (_req, res) => { try { await espera(q()); await (c ? q() : q()); res.end() } catch { res.end() } })",
          "r.get('/f', async (_req, res) => { try { const ps = [q(), c ? q() : null]; await Promise.all(ps); res.end() } catch { res.end() } })",
          "const report = (e: unknown) => console.log(e)\nr.get('/d', () => { q().catch(report) })",
          "r.get('/a', asyncHandler(async () => { await q() }))",
          "r.get('/b', async (_req, res) => { try { res.json(await Promise.all([q(), q()])) } catch { res.end() } })",
          "r.get('/c', (_req, res, next) => { q().then(() => res.end()).catch(next) })",
          "const m = new Map<string, () => Promise<void>>()\nm.set('a', async () => { await q() })",
        ].join('\n'),
      ),
    },
    linhas: [
      ...['a.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts', 'h.ts', 'i.ts', 'j.ts', 'k.ts', 'l.ts'].map((nome) => `R1 api/src/http/zz_gates/${nome}`),
      'R1 api/src/utils/zz_gates_r1.ts',
    ],
    proibidas: ['R1 api/src/http/zz_gates/limpo.ts'],
  },
  { nome: 'exemplo de violação da R1', patch: PATCH_R1, linhas: ['R1 api/src/http/routes/exemplo-violacao-r1.ts'] },
  {
    nome: 'exemplo de violação da R2',
    patch: PATCH_R2,
    linhas: ['R2 api/prisma/migrations/20261003161357_init/migration.sql'],
  },
  {
    nome: 'migration fora da lista e entrada da lista sem arquivo',
    arquivos: { 'api/prisma/migrations/zz_gates/migration.sql': 'SELECT 1;\n' },
    alterados: {
      [LISTA]: [(t) => `${t.replace(/^.*_init\/.*\n/m, '')}${'0'.repeat(64)}  api/prisma/migrations/zz_apagada/migration.sql\n`],
    },
    linhas: [
      'R2 api/prisma/migrations/zz_gates/migration.sql',
      'R2 api/prisma/migrations/20261003161357_init/migration.sql',
      'R2 api/prisma/migrations/zz_apagada/migration.sql',
    ],
  },
  {
    nome: 'sobra de editor ao lado da migration não é migration',
    arquivos: Object.fromEntries(
      ['.migration.sql.swp', 'migration.sql~', 'migration.sql.orig'].map((nome) => [
        `api/prisma/migrations/20261003161357_init/${nome}`,
        'x\n',
      ]),
    ),
    codigo: 0,
    linhas: [],
  },
  {
    nome: 'migration nova registrada pelo passo documentado passa',
    arquivos: { 'api/prisma/migrations/zz_gates/migration.sql': 'SELECT 1;\n' },
    registrar: true,
    codigo: 0,
    linhas: [],
  },
  {
    nome: 'o que não é código vale quando alguém usa; sobra continua sendo violação',
    arquivos: {
      'api/src/zz_gates/a.ts': 'export const a = () => 1\n',
      'api/src/zz_gates/__mocks__/a.ts': 'export const a = () => 2\n',
      // sem vi.mock sem fábrica para ./c, o mock não é usado
      'api/src/zz_gates/c.ts': 'export const c = 1\n',
      'api/src/zz_gates/__mocks__/c.ts': 'export const c = 2\n',
      'api/src/zz_gates/b.test.ts': teste(
        "import { vi } from 'vitest'\nimport { readFileSync } from 'node:fs'\nimport { a } from './a'\nimport { c } from './c'\n" +
          "vi.mock('./a')\nvi.mock('./c', () => ({ c: 3 }))\n" +
          "it('x', () => { expect([a(), c, readFileSync(new URL('.', import.meta.url).pathname + 'fixtures/d.json', 'utf8')]).toMatchSnapshot() })",
      ),
      'api/src/zz_gates/__snapshots__/b.test.ts.snap': '// Vitest Snapshot v1\n',
      'api/src/zz_gates/__snapshots__/sumiu.test.ts.snap': '// Vitest Snapshot v1\n',
      'api/src/zz_gates/fixtures/d.json': '{}\n',
      'api/src/zz_gates/fixtures/morto.json': '{}\n',
      'api/src/zz_gates/README.md': 'x\n',
      // marcador colado em URL não é marcador
      'api/src/zz_gates/u.test.ts': teste("// https://unpkg.com/react@beta\nit('x', () => {})"),
      'web/src/zz_gates/m.ts': '/**@beta*/\nexport const m = 1\n',
    },
    linhas: [
      'G10 api/src/zz_gates/__mocks__/c.ts',
      'G10 api/src/zz_gates/__snapshots__/sumiu.test.ts.snap',
      'G10 api/src/zz_gates/fixtures/morto.json',
      'G10 web/src/zz_gates/m.ts',
    ],
    proibidas: [
      'G10 api/src/zz_gates/__mocks__/a.ts',
      'G10 api/src/zz_gates/__snapshots__/b.test.ts.snap',
      'G10 api/src/zz_gates/fixtures/d.json',
      'G10 api/src/zz_gates/README.md',
      'G10 api/src/zz_gates/u.test.ts',
    ],
  },
]

const criados = []
const originais = new Map()
const pastas = []
let filho

function plantar(arquivos) {
  for (const [relativo, conteudo] of Object.entries(arquivos)) {
    const arquivo = path.join(ROOT, relativo)
    if (existsSync(arquivo)) throw new Error(`já existe, não vou sobrescrever: ${relativo}`)
    const novas = []
    for (let d = path.dirname(arquivo); !existsSync(d); d = path.dirname(d)) novas.unshift(d)
    for (const d of novas) {
      mkdirSync(d)
      pastas.push(d)
    }
    writeFileSync(arquivo, conteudo, { flag: 'wx' })
    criados.push(arquivo)
  }
}

function alterar(alterados) {
  for (const [relativo, mudancas] of Object.entries(alterados)) {
    const arquivo = path.join(ROOT, relativo)
    const original = readFileSync(arquivo, 'utf8')
    originais.set(arquivo, original)
    if (!arquivo.endsWith('.json')) {
      writeFileSync(arquivo, mudancas.reduce((texto, mudar) => mudar(texto), original))
      continue
    }
    const json = JSON.parse(original)
    for (const mudar of mudancas) mudar(json)
    writeFileSync(arquivo, `${JSON.stringify(json, null, 2)}\n`)
  }
}

let aplicado
function aplicar(patch) {
  execFileSync('git', ['apply', patch], { cwd: ROOT })
  aplicado = patch
}

function registrar() {
  const lista = path.join(ROOT, LISTA)
  originais.set(lista, readFileSync(lista, 'utf8'))
  execFileSync(process.execPath, ['scripts/gates-proprias.mjs', 'registrar-migration'], { cwd: ROOT })
}

function limpar() {
  if (aplicado) execFileSync('git', ['apply', '-R', aplicado], { cwd: ROOT })
  aplicado = undefined
  for (const [arquivo, original] of originais) writeFileSync(arquivo, original)
  originais.clear()
  for (const arquivo of criados.splice(0)) rmSync(arquivo, { force: true })
  for (const pasta of pastas.splice(0).reverse()) {
    try {
      rmdirSync(pasta) // só apaga pasta vazia
    } catch (err) {
      console.error(`ficou para trás: ${pasta} (${err.code})`)
    }
  }
}

// grupo próprio: na interrupção, encerra os gates e as ferramentas que eles abriram, e nada além
function gates() {
  return new Promise((resolve, reject) => {
    let saida = ''
    filho = spawn(process.execPath, ['scripts/gates.mjs'], { cwd: ROOT, detached: true })
    for (const fluxo of [filho.stdout, filho.stderr]) fluxo.setEncoding('utf8').on('data', (d) => (saida += d))
    filho.on('error', reject)
    filho.on('close', (codigo) => {
      filho = undefined
      resolve({ codigo, saida, linhas: saida.split('\n') })
    })
  })
}

for (const [sinal, codigo] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(sinal, () => {
    if (filho) process.kill(-filho.pid, 'SIGKILL')
    limpar()
    process.exit(codigo)
  })
}

const sujo = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
if (sujo) {
  console.error(`Precisa de git status limpo. Nada foi alterado.\n${sujo}`)
  process.exit(2)
}

const base = await gates()
if (base.codigo !== 0) {
  console.error(`${base.saida}\nOs gates falham sem nada plantado; o autoteste não vale.`)
  process.exit(1)
}

let falhas = 0
for (const caso of CASOS) {
  const { nome, arquivos = {}, alterados = {}, patch, linhas, proibidas = [], trechos = [], codigo = 1 } = caso
  let r
  try {
    plantar(arquivos)
    alterar(alterados)
    if (patch) aplicar(patch)
    if (caso.registrar) registrar()
    r = await gates()
  } catch (err) {
    // patch que não aplica mais, arquivo que já existe etc.: o caso falha e os outros rodam
    console.log(`FALHOU  ${nome}\n        ${err.message}`)
    falhas++
    continue
  } finally {
    limpar()
  }
  const problemas = [
    ...(r.codigo === codigo ? [] : [`saiu com código ${r.codigo}`]),
    ...linhas.filter((l) => !r.linhas.includes(l)).map((l) => `faltou: ${l}`),
    ...proibidas.filter((l) => r.linhas.includes(l)).map((l) => `não devia ter: ${l}`),
    ...trechos.filter((t) => !r.saida.includes(t)).map((t) => `faltou na saída: ${t}`),
  ]
  console.log(`${problemas.length ? 'FALHOU' : 'ok'}  ${nome}`)
  for (const p of problemas) console.log(`        ${p}`)
  if (problemas.length) falhas++
}

// o pre-commit julga o índice, não a pasta de trabalho; um índice temporário deixa o do repositório intacto
const temp = mkdtempSync(path.join(tmpdir(), 'balcao-gates-teste-'))
const git = { cwd: ROOT, env: { ...process.env, GIT_INDEX_FILE: path.join(temp, 'index') }, encoding: 'utf8' }
// um teste é entrada para o knip: arquivo novo que não vira arquivo sem uso (G10)
const NOVO = 'api/src/zz_gates_hook.test.ts'
const semErro = teste("it('x', () => { expect(1).toBe(1) })")
const comErro = teste("it('x', () => { const n: number = 'muitos'; expect(n).toBeDefined() })")
const noIndiceENaPasta = (noIndice, naPasta) => () => {
  plantar({ [NOVO]: noIndice })
  execFileSync('git', ['add', NOVO], git)
  writeFileSync(path.join(ROOT, NOVO), naPasta)
}
try {
  for (const [nome, preparar, esperado, mensagem = ''] of [
    ['pre-commit barra erro que está no índice e já foi corrigido na pasta', noIndiceENaPasta(comErro, semErro), 1, 'os gates falharam'],
    ['pre-commit ignora erro que está só na pasta', noIndiceENaPasta(semErro, comErro), 0],
    [
      'pre-commit ignora arquivo marcado com git add -N, mesmo apagado depois',
      () => {
        const marcados = [NOVO, 'api/src/zz_gates_apagado.test.ts']
        plantar(Object.fromEntries(marcados.map((arquivo) => [arquivo, teste("it('x', () => {})")])))
        execFileSync('git', ['add', '-N', ...marcados], git)
        rmSync(path.join(ROOT, marcados[1]))
      },
      0,
    ],
    [
      'pre-commit barra AGENTS.md com 61 linhas',
      () => {
        // o arquivo longo existe só no banco de objetos e no índice temporário
        const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { ...git, input: 'x\n'.repeat(61) }).trim()
        execFileSync('git', ['update-index', '--cacheinfo', `100644,${blob},AGENTS.md`], git)
      },
      1,
      'AGENTS.md passou de 60 linhas',
    ],
    [
      'pre-commit barra a remoção do AGENTS.md',
      () => execFileSync('git', ['update-index', '--force-remove', 'AGENTS.md'], git),
      1,
      'falta o AGENTS.md',
    ],
    // o hook extrai o índice sem .git: as regras próprias valem lá também
    ['pre-commit barra a violação da R1', () => execFileSync('git', ['apply', '--cached', PATCH_R1], git), 1, 'os gates falharam'],
    ['pre-commit barra a violação da R2', () => execFileSync('git', ['apply', '--cached', PATCH_R2], git), 1, 'os gates falharam'],
  ]) {
    let r
    try {
      execFileSync('git', ['read-tree', 'HEAD'], git)
      preparar()
      r = spawnSync('bash', ['.githooks/pre-commit'], git)
    } catch (err) {
      r = { status: null, stdout: '', stderr: err.message }
    } finally {
      limpar()
    }
    const regra = nome.match(/R\d$/)?.[0]
    const ok = r.status === esperado && r.stderr.includes(mensagem) && (!regra || r.stdout.includes(`\n${regra} api/`))
    console.log(`${ok ? 'ok' : 'FALHOU'}  ${nome}`)
    if (!ok) {
      console.log(`${r.stdout}${r.stderr}`)
      falhas++
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}

console.log(falhas ? `\n${falhas} caso(s) falharam.` : '\nAutoteste dos gates OK.')
process.exitCode = falhas ? 1 : 0
