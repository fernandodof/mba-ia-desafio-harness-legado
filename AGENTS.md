# AGENTS.md
Balcão: central de chamados. API (Express + Prisma + Postgres, em `api/`), worker de triagem (`api/src/jobs/triage-worker.ts`) e front (React + Vite, em `web/`). Responda e documente em português. Este arquivo é o índice, com no máximo 60 linhas (o hook barra mais).

## Subir e derrubar
Precisa de Node 22.12+, 24 ou 26+, Git e Docker com `docker compose`. Na raiz, `subir` cuida de banco, `npm ci`, migrations, seed, API, worker e front (pode repetir); `derrubar` encerra os processos e o banco desta cópia (os dados ficam):
```bash
bash scripts/balcao.sh subir
bash scripts/balcao.sh derrubar
```
- A subida informa endereços da API e do front, banco (senha `balcao`), anexos, IA, hook e a pasta dos logs (`.balcao/`). Cada cópia (clone ou worktree) tem os seus e o próprio worker, definidos pelo caminho da pasta: use os informados, não 4000/5173. Portas guardadas em `.balcao/portas` (apague só para escolher outras).
- A subida define `DATABASE_URL`, `UPLOAD_DIR`, `PORT`, `CORS_ORIGIN` e a URL da API no front, vencendo `api/.env`; o resto (IA, JWT, intervalo do worker) vem de `api/.env`. Para essas configurações, a subida ignora o que o terminal exportou. Comandos rodados à mão não: usam `api/.env` (não o banco da cópia), e variável exportada vence o arquivo, inclusive `DATABASE_URL_TEST`.
- API (saúde em `/api/health`) e front recarregam sozinhos. Mudou o worker, o `schema.prisma` ou uma dependência? Rode `subir` de novo. A IA é fake por padrão: nela, `[falha-ia]` no título faz a triagem falhar.
- Só encerre processo que você iniciou: porta ocupada ou PID que `derrubar` não reconhece, relate ao usuário. `subir` para enquanto restar um desses.
- Remover uma cópia: nela, `derrubar` e depois `docker compose -p <projeto> down -v` (`<projeto>` é o `balcao-...` que o `derrubar` informa; apaga os dados dela). O volume sobrevive à pasta; os anexos não.

## Gates
Antes de entregar, na raiz, com as dependências instaladas pela subida (não usa banco nem `.env`). Roda G1 tipos, G2 lint, G3 testes, G4 a G10 camadas e código sem uso, e R1 e R2 próprias:
```bash
node scripts/gates.mjs
```
Falhou, termina com uma linha `ID arquivo` por violação. Corrija o código: comentário que desliga lint ou tipo, teste pulado, `todo` ou `it.fails` e arquivo que o `tsc` não lê também são violações.

Mexeu nos gates ou no hook? Com o `git status` limpo: `node scripts/gates-teste.mjs` (alguns minutos) e `bash kit-gates/verificar.sh . "node scripts/gates.mjs"`.

Hook: `subir` ativa `.githooks/` (`core.hooksPath`, vale em todas as worktrees do clone). Commit e merge sem conflito rodam todos os gates sobre o conteúdo do commit, extraído numa pasta temporária sem `.git`, com o `node_modules` por link: gate novo tem de funcionar lá. Rebase nunca roda o hook; cherry-pick e revert só no `--continue` depois de conflito. Worktree nova, dependência ou `schema.prisma` mudados: rode `subir` antes do commit. Se `subir` avisar que não ativou o hook, siga o aviso. Commit sempre com o hook, sem `--no-verify`.

Fora dos gates:
- `(cd web && npm run build)`: build do front.
- `(cd blackbox && npm ci && API_URL=<API> npm test)`: contrato da API. `<API>` é o endereço que a subida informa; exige API e worker no ar; grava no banco.
- `API_URL=<API> node linha-de-base/conferir.mjs` (na raiz, mesmas exigências): compara com o código original o que a suíte não cobre. Diferença é regressão: corrija o código, sem regravar `linha-de-base/esperado.txt`.
- `api/test/integration/`: apagam os dados do banco de `DATABASE_URL_TEST` (`balcao_test`); nunca aponte para `balcao`. Um deles falha de forma intermitente.

## Contas da seed
- admin: `admin@balcao.dev` / `Admin@123`
- atendente: `agente@balcao.dev` / `Agente@123`
- cliente: `cliente@balcao.dev` / `Cliente@123`

## Regras de camada
- G4: `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`, nem por arquivo que os repasse. Rota usa serviço montado em `api/src/container.ts`, que exporta serviços, nunca repositório.
- G5: em `api/src/`, `process.env` só em `api/src/config/` (sem copiar nem desestruturar o `process`); em `web/src/`, `import.meta.env` só em `web/src/config/`.
- G6: `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipos, nem usa os tipos globais `Express.*`. Erro de serviço é o `HttpError` de `api/src/domain/errors.ts`.
- G7: `openai` só é importado em `api/src/integrations/`.
- G8: `web/` não importa nada de `api/`, nem só tipos (o front declara os seus).
- G9: sem import circular em `api/src/` e `web/src/`, inclusive só de tipo, `import()` e `export from`.
- G10: sem arquivo, export (inclusive de tipo, ou usado só no próprio arquivo) ou dependência sem uso; apague em vez de ignorar. Não-código em `src/` vale se importado, citado em CSS ou HTML, `README.md`, snapshot de teste existente ou lido por teste; mock em `__mocks__` vale ao lado do módulo com `vi.mock` sem fábrica. Antes de exceção ou entrada nova, leia "G10 em detalhe" no `README.md`.
- G2: sem `any` explícito.
- R1: handler do Express usa `asyncHandler`; sem ele, nenhuma promise solta e, se async, o corpo é só `try/catch` (no Express 4 a rejeição derruba a API).
- R2: migration existente não se edita nem se apaga. Nova: crie, ajuste o SQL, `node scripts/gates-proprias.mjs registrar-migration` e commit junto com `api/prisma/migrations.sha256`.

## Convenções
- O comportamento da API não muda: rotas, corpos, status, códigos e mensagens. Erro: `{"error": "...", "message": "..."}`.
- Mantenha nome e lugar de: `api/src/config/`, `api/src/domain/`, `api/src/http/`, `api/src/services/`, `api/src/repositories/`, `api/src/integrations/`, `api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `web/src/`, `web/src/main.tsx` e o padrão `api/src/**/*.test.ts`.
- Instale com `npm ci`. Commit já feito fica como está: sem squash, rebase ou amend.
- Errou de verdade? Faça o commit da correção no harness e depois registre em `docs/incidentes.md`, com o hash. Confira em `git show --stat <hash>` que ele tem o que a entrada descreve; parte feita em outro commit, cite o hash dele.

## Detalhe: onde procurar
- `README.md`: um gate acusou e o motivo não está claro (exceções do G10, limites da R1 e da R2), testes de integração, migration nova, decisões do projeto.
- `docs/incidentes.md`: antes de mexer em `scripts/` ou `.githooks/`, o que já deu errado.
- `ENUNCIADO.md`: requisitos e invariantes (G1 a G10). `kit-gates/README.md`: como o corretor testa os gates.
