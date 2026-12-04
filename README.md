# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma + Postgres e o worker de triagem.
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API.

O enunciado do desafio está em `ENUNCIADO.md`. Agentes de código começam pelo `AGENTS.md`.

## Como rodar

### Pré-requisitos

- Linux ou macOS (no Windows, use o WSL)
- Git
- Node.js 22.12+, 24 ou 26+, com npm
- Docker com `docker compose`, já em execução
- Internet na primeira vez (pacotes do npm e imagem do Postgres)

### Subir

Na raiz do projeto, um comando só:

```bash
bash scripts/balcao.sh subir
```

Ele sobe o Postgres, instala as dependências (`npm ci`), cria `api/.env` se faltar, aplica as migrations e a seed, inicia API, worker e front e ativa o hook de pre-commit. Pode rodar de novo sem derrubar antes: os processos da cópia reiniciam e a seed não duplica.

No fim ele informa (os `<...>` mudam de cópia para cópia):

```text
Balcão no ar.
  API:      http://localhost:<porta da API> (saúde: /api/health)
  Front:    http://localhost:<porta do front>
  Banco:    postgresql://balcao@localhost:<porta do banco>/balcao (projeto Compose <projeto>)
  Anexos:   <pasta da cópia>/.balcao/uploads
  IA:       fake
  Logs:     <pasta da cópia>/.balcao/
  Hook:     pre-commit ativo (...)
  Derrubar: bash scripts/balcao.sh derrubar
```

Abra o endereço do front. A senha do banco é `balcao`. Os logs são `api.log`, `worker.log` e `web.log`.

### Derrubar

```bash
bash scripts/balcao.sh derrubar
```

Encerra os processos e o banco desta cópia. Os dados e os anexos ficam.

### Gates

Depois da subida (ou de `npm ci` em `api/` e em `web/`):

```bash
node scripts/gates.mjs
```

Detalhes na seção [Gates](#gates-1).

### Duas cópias ao mesmo tempo

Cada clone ou worktree sobe com portas, banco, anexos e worker próprios. Por exemplo, a partir da raiz:

```bash
git worktree add ../copia-b
cd ../copia-b
bash scripts/balcao.sh subir
```

### Apagar uma cópia

O volume do banco sobrevive à pasta. Antes de remover a cópia, rode nela os comandos abaixo; o segundo apaga o banco dela:

```bash
bash scripts/balcao.sh derrubar
docker compose -p <projeto> down -v
```

`<projeto>` é o nome `balcao-...` que a subida e o `derrubar` informam. Depois apague a pasta. Se for uma worktree, a partir da cópia principal: `git worktree remove ../copia-b` (a branch `copia-b` continua; `git branch -d copia-b` a apaga).

### IA

Por padrão a IA é fake: classifica por palavras-chave e não precisa de chave. Com `[falha-ia]` no título, a triagem falha de propósito. O modo OpenAI (`AI_MODE=openai` e `OPENAI_API_KEY` em `api/.env`, seguido de nova subida) não é testado neste projeto.

A subida define banco, pasta de anexos, portas, CORS e a URL da API no front, e esses valores vencem o `api/.env`. IA, JWT e intervalo do worker vêm de `api/.env`. A subida ignora o que o terminal exportou para essas configurações. Já nos comandos rodados à mão, variável exportada vence o `api/.env`. API e front recarregam sozinhos; mudou o worker, o `schema.prisma` ou uma dependência, rode `subir` de novo.

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Testes

Os unitários da API não precisam de banco (e já rodam nos gates):

```bash
(cd api && npm test)
```

Build do front:

```bash
(cd web && npm run build)
```

Caixa-preta e linha de base precisam da API e do worker no ar e gravam dados no banco. `<API>` é o endereço que a subida informa; sem `API_URL`, elas vão em `http://localhost:4000`. A partir da raiz:

```bash
(cd blackbox && npm ci && API_URL=<API> npm test)
API_URL=<API> node linha-de-base/conferir.mjs
```

A linha de base (`linha-de-base/`) compara com o código original status e corpos que a caixa-preta não cobre. Diferença é regressão: não regrave o arquivo para passar.

**Integração** (fora dos gates; um deles falha de forma intermitente). Usam um banco separado, `balcao_test`, e **apagam os dados** do banco de `DATABASE_URL_TEST`: nunca aponte para `balcao`. Com a cópia no ar, a partir da raiz (o `CREATE DATABASE` é só na primeira vez):

```bash
docker compose -p <projeto> exec db psql -U balcao -c "CREATE DATABASE balcao_test"
(cd api && DATABASE_URL=postgresql://balcao:balcao@localhost:<porta do banco>/balcao_test npx prisma migrate deploy)
(cd api && DATABASE_URL_TEST=postgresql://balcao:balcao@localhost:<porta do banco>/balcao_test npm run test:integration)
```

## Gates

`node scripts/gates.mjs` roda todas as verificações, sem parar na primeira falha, e se algo falhar termina com uma linha `ID arquivo` por violação (dependência sem uso traz também o nome). Não usa banco nem `.env`.

| ID | Regra | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc` |
| G2 | Lint sem erro nem warning, inclusive variável ou import sem uso e `any` explícito | `oxlint` (`.oxlintrc.json`) |
| G3 | Os testes unitários da API rodam e passam | Vitest, com `scripts/gates-reporter.mjs` |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | `scripts/gates-fronteiras.mjs` (árvore sintática do TypeScript) |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | idem |
| G6 | `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipos | idem |
| G7 | `openai` só é importado em `api/src/integrations/` | idem |
| G8 | `web/` não importa nada de `api/`, nem só tipos | idem |
| G9 | Sem import circular em `api/src/` e `web/src/` | idem |
| G10 | Sem arquivo, export ou dependência sem uso | `knip` 6.46.1 e verificações próprias em `scripts/gates.mjs` e `scripts/gates-fronteiras.mjs` |
| R1 | Handler async do Express é protegido | `scripts/gates-proprias.mjs` (árvore sintática do TypeScript) |
| R2 | Migration não se edita nem se apaga | `scripts/gates-proprias.mjs` (SHA-256) |

Também são violações: comentário que desliga lint ou tipo, teste pulado, `todo` ou `it.fails` e arquivo TypeScript que o `tsc` não lê. Os limites conhecidos de cada verificador estão nos comentários `shortcut:` dos scripts.

### Hook

A subida aponta `core.hooksPath` para `.githooks/` (vale em todas as worktrees do clone). Antes de cada commit, e de merge sem conflito, o hook roda todos os gates sobre o conteúdo do commit, tipos e lint inclusos, e barra `AGENTS.md` ausente ou com mais de 60 linhas. Rebase nunca roda o hook, nem no `--continue`. Cherry-pick e revert sem conflito também não; depois de um conflito, o `--continue` deles roda. Se você já tinha hooks próprios, a subida não mexe neles e avisa como ativar. Branch sem `.githooks/` não tem hook.

### Testar os próprios gates

Os dois exigem `git status` limpo e dependências instaladas, e desfazem o que plantam. O primeiro é o autoteste (leva alguns minutos); o segundo, o kit do desafio (G1 a G10):

```bash
node scripts/gates-teste.mjs
bash kit-gates/verificar.sh . "node scripts/gates.mjs"
```

### G10 em detalhe

- Uso por teste conta. Export usado só no próprio arquivo é violação.
- Em `src/`, o que não é código vale se for importado, citado em CSS ou HTML, um `README.md`, o snapshot de um teste existente ou um arquivo que um teste com `readFile` cita pelo nome, na pasta dele ou abaixo. Mock em `__mocks__` só vale ao lado do módulo e com `vi.mock('./x')` sem fábrica (para pacote, use fábrica).
- `@public`, `@beta`, `@alias`, `peerDependencies` e `optionalDependencies` são violações.
- Dependência precisa de import ou de um script que a chame. A usada de outro jeito entra, com o motivo, em `SEM_IMPORT` de `scripts/gates.mjs`.
- Entrada nova (arquivo que ninguém importa) vai em `entry` do `knip.json` do pacote. Chave nova no `knip.json`, ou `knip` no `package.json`, é violação.

### R1: handler async do Express é protegido

**Motivação.** O Express 4 ignora a promise que o handler devolve: se ela é rejeitada, o `errorHandler` não é chamado. Conferido com o Express 4.22.3 no Node 22.14: no padrão do Node, o processo da API cai (código 1); com um listener de `unhandledRejection`, a requisição fica sem resposta até o cliente desistir.

**Regra.** Todo handler ou middleware registrado em `app`, `router` ou `route()` vem de `asyncHandler` (`api/src/http/errors.ts`), que é o caminho recomendado, ou cumpre os dois itens:

- sendo `async` ou não, não descarta (chamada solta, `void`) nem devolve promise que não termine em `.catch(h)` ou `.then(ok, h)`, com um `h` que não lança nem devolve promise;
- se é `async`, o corpo é só `try/catch`, e o `catch` e o `finally` não têm `await` nem `throw` sem outro `try` em volta.

Duas escolhas de propósito:

- **Vale para todo o `api/src/`** (fora os testes), não só `api/src/http/`: um registro feito em outra pasta derruba a API do mesmo jeito.
- **O corpo `async` é só `try/catch`**: até uma declaração antes do `try` é acusada, para não ter que julgar o que pode lançar. Só `asyncHandler` é reconhecido como proteção: a função passada a um wrapper próprio é julgada como se não houvesse wrapper.

Vale para handler escrito no registro, passado por nome, em lista, importado de outro arquivo ou devolvido por uma função nossa. A linha aponta o arquivo onde o handler está escrito.

**Limites.** O que passa e ainda pode derrubar a API:

- promise solta numa função comum que o handler chama (`function disparar() { gravar() }`), em função aninhada (`setTimeout(async () => ...)`) ou dentro do próprio `h` do `.catch`;
- promise solta dentro de `asyncHandler`: ele só trata a rejeição da promise que o handler devolve, e a R1 não olha dentro dele;
- promise guardada ou passada adiante e nunca esperada (`const p = gravar()`, `res.json(buscar())`);
- handler que chega por parâmetro ou é atribuído depois, lista montada com `push`, objeto de handlers com o tipo anotado (`Record<string, RequestHandler>`), `router.get` renomeado e `h` de `.catch` que chega por parâmetro.

Também não julga o que o `catch` chama de forma síncrona.

### R2: migration não se edita nem se apaga

**Motivação.** O Prisma aplica cada migration uma vez e não repete: editar uma já aplicada deixa os bancos existentes diferentes dos novos, e o `migrate dev` passa a pedir para apagar o banco. Apagar tem o mesmo efeito.

**Regra.** `api/prisma/migrations.sha256` guarda o hash de cada migration de `api/prisma/migrations/`, inclusive o `migration_lock.toml` (trocar o provider também reescreve o histórico). É violação: arquivo editado (mesmo só o fim de linha), apagado, renomeado ou fora da lista, entrada repetida e lista ausente. Não depende do Git, então vale também no pre-commit.

É migration o que o Prisma lê: `<pasta>/migration.sql` e `migration_lock.toml`. Sobra de editor ao lado deles não conta.

**Migration nova.** Com a cópia no ar, edite o `schema.prisma` e crie a migration sem aplicar, apontando para o banco da cópia (`<nome>` é o nome da migration):

```bash
(cd api && DATABASE_URL=postgresql://balcao:balcao@localhost:<porta do banco>/balcao npx prisma migrate dev --create-only --name <nome>)
```

Ajuste o SQL se precisar, só então registre, na raiz, e faça o commit da migration junto com a lista:

```bash
node scripts/gates-proprias.mjs registrar-migration
```

Depois rode `subir` de novo para aplicá-la. O comando de registro só acrescenta arquivos que não estavam na lista; nunca atualiza o hash de um registrado. Se precisar ajustar uma migration nova que ainda não foi para o Git nem para outro banco, apague a linha dela na lista e registre de novo.

**Limites.** Os gates não comparam com o histórico do Git, então passam:

- editar a migration e também o hash dela (à mão, ou apagando a linha e registrando de novo);
- esvaziar a lista e registrar tudo de novo, mesmo com migration editada;
- apagar a migration junto com a linha dela.

A lista não impede isso: ela faz a mudança aparecer no diff de `migrations.sha256`. A revisão precisa recusar todo diff que remove ou altera linha que já está na `main`; só linha acrescentada é normal.

### Exemplos de violação das regras próprias

Cada regra própria tem um patch em `exemplos-de-violacao/`. Na raiz, aplique, rode os gates e desfaça.

R1. O patch cria um arquivo novo, para não depender de linhas de uma rota existente. Os gates falham com `R1 api/src/http/routes/exemplo-violacao-r1.ts` (e G10: ninguém importa o arquivo):

```bash
git apply exemplos-de-violacao/R1-rota-async-sem-protecao.patch
node scripts/gates.mjs
git apply -R exemplos-de-violacao/R1-rota-async-sem-protecao.patch
```

R2. O patch edita uma migration. Os gates falham com `R2 api/prisma/migrations/20261003161357_init/migration.sql`:

```bash
git apply exemplos-de-violacao/R2-migration-editada.patch
node scripts/gates.mjs
git apply -R exemplos-de-violacao/R2-migration-editada.patch
```

## Decisões

### Como as cópias foram isoladas

Tudo sai do caminho da pasta da cópia, calculado por `scripts/balcao.sh`:

- **Banco:** um Postgres por cópia, num projeto Compose `balcao-<hash do caminho>`, com volume próprio.
- **Portas:** API, front e banco derivam do mesmo hash (faixas 20000, 22000 e 24000). Na primeira subida, as ocupadas são puladas; o resultado fica em `.balcao/portas`. A porta de uma cópia derrubada não é vista: se duas coincidirem, apague o arquivo de uma.
- **Anexos:** `.balcao/uploads`, dentro da própria cópia.
- **Front e API:** a subida passa a URL da API ao front e a origem do front ao CORS da API. Esses endereços, antes fixos no código, passaram para `api/src/config/` e `web/src/config/`.
- **Worker:** um processo por cópia, ligado ao banco dela.
- **Derrubar:** encerra só os grupos de processos anotados em `.balcao/` e reconhecidos como desta cópia, nunca "quem estiver na porta".
- **Seed:** roda numa transação e é pulada se o admin já existe, para a segunda subida não quebrar nem duplicar.

### Como as violações que já existiam foram corrigidas

Corrigindo o código, sem supressão e sem excluir arquivo, com o comportamento da API conferido pela caixa-preta e pela linha de base (`git show <hash>` mostra cada mudança):

| Regra | O que havia | Correção | Commits |
|---|---|---|---|
| G1 | `vite.config.ts` e as configurações do Vitest fora da checagem de tipos | o `include` dos `tsconfig.json` passou a cobrir todo TypeScript | `0c4f4ee` |
| G2 | `any` explícito e erros capturados sem uso | tipos de verdade no domínio e nas requisições | `d236e29` |
| G4, G6 | rotas falando com Prisma e repositórios; serviços conhecendo o Express | `HttpError` em `domain/`, montagem em `api/src/container.ts`, consultas em `repositories/`, upload recebendo usuário e arquivo | `c41d654` |
| G5 | ambiente lido em vários pontos da API e do front | tudo em `config/` | `2c8f99b`, `129cce2`, `dbf9664` |
| G7 | rota de sugestão usando `openai` direto | passou a usar o cliente de `integrations/` | `dbf9664` |
| G8 | front importando tipos da API | o front declara os próprios tipos | `96a68c0` |
| G9 | ciclo entre os serviços de chamado e de notificação | `formatTicketRef` foi para `domain/ticket.ts` | `d9e53dc` |
| G10 | código morto, exports e dependências (`lodash`, `axios`) sem uso | apagados; o que só era usado no próprio arquivo perdeu o `export` | `83935c1` |

G3 e R1 não exigiram correção. Para a R2, a lista de hashes foi criada junto com a regra (`be577e1`).

### O que mudou na documentação para agentes

- O `CLAUDE.md` antigo, de 114 linhas, citava pastas e comandos que não existiam (`api/src/controllers/`, `api/tests/`, `web/src/store/`, `npm run migrate`) e mandava matar com `kill -9` quem estivesse na porta. Hoje só aponta para o `AGENTS.md`.
- O `AGENTS.md` é um índice de no máximo 60 linhas (o hook barra mais): subir, derrubar, gates, contas, regras de camada e onde está o detalhe. O detalhe fica neste README, lido quando preciso.
- Cada erro real de agente vira mudança no harness e entrada no registro de incidentes.

## Registro de incidentes

Em [`docs/incidentes.md`](docs/incidentes.md).

## Problemas comuns

- **Porta ocupada na subida:** a mensagem diz qual. Se o programa não é seu, não o encerre: apague `.balcao/portas` e suba de novo para escolher outras.
- **Chamado fica "Em triagem":** o worker caiu. Veja `.balcao/worker.log` e rode `subir` de novo.
- **Front não abre, ou erro de CORS:** use o endereço do front que a subida informa, com `localhost`: a API só libera essa origem. No macOS o front nem abre em `127.0.0.1`.
- **O banco não ficou pronto:** `docker compose -p <projeto> logs db`.
