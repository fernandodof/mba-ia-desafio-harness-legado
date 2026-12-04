# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma e o worker de triagem.
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API.

## Pré-requisitos

- Node.js 22 ou superior
- Docker com `docker compose`

## Como subir

Siga os passos na ordem. Cada parte roda em um terminal separado.

**1.** Na raiz do projeto, suba o banco (Postgres 16 na porta 5432, banco `balcao`, usuário e senha `balcao`):

```bash
docker compose up -d
```

**2.** Instale as dependências da API e crie o `.env`:

```bash
cd api && npm install && cp .env.example .env
```

**3.** Ainda dentro de `api/`, rode as migrations e a seed:

```bash
npx prisma migrate deploy && npm run seed
```

**4.** Ainda dentro de `api/`, suba a API (porta 4000):

```bash
npm run dev
```

**5.** Em outro terminal, a partir da raiz, suba o worker de triagem:

```bash
cd api && npm run worker
```

**6.** Em outro terminal, a partir da raiz, suba o front (porta 5173):

```bash
cd web && npm install && npm run dev
```

Abra http://localhost:5173.

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## IA

Por padrão a API usa o modo fake (`AI_MODE=fake` no `.env`), que classifica os chamados por palavras-chave e não precisa de chave nenhuma. Para usar a OpenAI, coloque `AI_MODE=openai` e preencha `OPENAI_API_KEY`.

## Testes

**Unitários**, dentro de `api/` (não precisam de banco):

```bash
npm test
```

**Integração**, dentro de `api/`. Eles usam um banco separado, `balcao_test`, que precisa ser criado e migrado na mão antes da primeira vez. Com o banco do passo 1 no ar, a partir da raiz:

```bash
docker compose exec db psql -U balcao -c "CREATE DATABASE balcao_test"
cd api
DATABASE_URL=postgresql://balcao:balcao@localhost:5432/balcao_test npx prisma migrate deploy
npm run test:integration
```

**Caixa-preta**, com a API e o worker no ar (passos 4 e 5), a partir da raiz:

```bash
cd blackbox && npm install && npm test
```

## Gates

Na raiz, com as dependências instaladas (`npm ci` em `api/` e `web/`):

```bash
node scripts/gates.mjs
```

Roda todas as verificações e, se falhar, termina com uma linha `ID arquivo` por violação. G1 a G10 são as invariantes do `ENUNCIADO.md`. Além delas há duas regras próprias, em `scripts/gates-proprias.mjs`.

### R1: handler async do Express é protegido

**Motivação.** O Express 4 ignora a promise que o handler devolve: se ela é rejeitada, o `errorHandler` não é chamado. Conferido com o Express 4.22.3 no Node 22.14: no padrão do Node, o processo da API cai (código 1); com um listener de `unhandledRejection`, a requisição fica sem resposta até o cliente desistir.

**Regra.** Todo handler ou middleware registrado em `app`, `router` ou `route()` de `api/src/` (fora os testes) vem de `asyncHandler` (`api/src/http/errors.ts`), que é o caminho recomendado, ou cumpre os dois itens:

- se é `async`, o corpo é só `try/catch`, e o `catch` e o `finally` não têm `await` nem `throw` sem outro `try` em volta;
- sendo `async` ou não, nenhuma promise fica sem `await` ou sem terminar em `.catch(h)` ou `.then(ok, h)`. Dentro de um `try`, `return promessa` sem `await` também escapa.

Vale para handler escrito no registro, passado por nome, em lista, importado de outro arquivo ou devolvido por uma função nossa. A linha aponta o arquivo onde o handler está escrito.

**Limites.** Não segue handler que chega por parâmetro ou é atribuído depois, lista montada com `push`, `router.get` renomeado nem função aninhada (`setTimeout(async () => ...)`). Não julga o que o `catch` chama de forma síncrona.

### R2: migration não se edita nem se apaga

**Motivação.** O Prisma aplica cada migration uma vez e não repete: editar uma já aplicada deixa os bancos existentes diferentes dos novos, e o `migrate dev` passa a pedir para apagar o banco. Apagar tem o mesmo efeito.

**Regra.** `api/prisma/migrations.sha256` guarda o hash de cada arquivo de `api/prisma/migrations/`, inclusive o `migration_lock.toml` (trocar o provider também reescreve o histórico). É violação: arquivo editado (mesmo só o fim de linha), apagado, renomeado ou fora da lista, entrada repetida e lista ausente. Não depende do Git, então vale também no pre-commit.

**Migration nova.** Crie com o Prisma, registre e faça o commit da migration junto com a lista:

```bash
node scripts/gates-proprias.mjs registrar-migration
```

O comando só acrescenta arquivos que não estavam na lista; nunca atualiza o hash de um registrado. Se precisar ajustar uma migration nova que ainda não foi para o Git nem para outro banco, apague a linha dela na lista e registre de novo.

**Limite.** Quem editar a migration e também o hash dela (à mão, ou apagando a linha e registrando de novo) passa. A lista não impede isso: ela faz a mudança aparecer no diff de `migrations.sha256`, que a revisão precisa recusar quando altera ou remove linha.

### Exemplos de violação

Cada regra própria tem um patch em `exemplos-de-violacao/`. Na raiz, aplique, rode os gates e desfaça. O da R1 cria um arquivo novo, para não depender de linhas de uma rota existente; por isso acende também a G10.

```bash
git apply exemplos-de-violacao/R1-rota-async-sem-protecao.patch
node scripts/gates.mjs    # falha com: R1 api/src/http/routes/exemplo-violacao-r1.ts (e G10: ninguém importa o arquivo)
git apply -R exemplos-de-violacao/R1-rota-async-sem-protecao.patch

git apply exemplos-de-violacao/R2-migration-editada.patch
node scripts/gates.mjs    # falha com: R2 api/prisma/migrations/20261003161357_init/migration.sql
git apply -R exemplos-de-violacao/R2-migration-editada.patch
```

## Problemas comuns

- **Porta 4000 ocupada**: tem outra API rodando. Descubra o processo com `lsof -i :4000` e mate com `kill -9 <pid>`.
- **Porta 5173 ocupada**: o Vite não troca de porta sozinho. Mate o processo que está nela, do mesmo jeito.
- **Porta 5432 ocupada**: provavelmente tem um Postgres instalado na máquina. Pare ele (`sudo service postgresql stop`) antes do passo 1.
- **Chamado fica "Em triagem" para sempre**: o worker não está rodando. Veja o passo 5.
- **Erro de CORS no navegador**: abra o front em `http://localhost:5173`, e não em `127.0.0.1`.
- **Os anexos sumiram**: eles ficam em `/tmp/balcao/uploads`, que é apagado quando a máquina reinicia.
