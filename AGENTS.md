# AGENTS.md
Este arquivo tem no máximo 60 linhas (o hook barra mais). Balcão: central de chamados. API (Express + Prisma + Postgres), worker de triagem e front (React + Vite). Responda e documente em português.

## Subir e derrubar (Node 22.12+, 24 ou 26+, e Docker)
Na raiz:
```bash
bash scripts/balcao.sh subir      # banco, npm ci, migrations, seed, API, worker e front; pode repetir
bash scripts/balcao.sh derrubar   # encerra os processos e o banco desta cópia; os dados ficam
```
`derrubar` não mata processo que não reconhece: avisa o PID, e você relata. `subir` para enquanto restar um desses. A subida informa endereços, banco, anexos e a pasta dos logs (`.balcao/`).
Cada cópia (clone ou worktree) tem portas, banco (projeto Compose e volume próprios), anexos (`.balcao/uploads`) e worker seus, definidos pelo caminho da pasta: use os endereços que a subida informar, não 4000/5173. As portas ficam em `.balcao/portas`; apague o arquivo só para escolher outras.
Antes de remover uma cópia (o volume do banco sobrevive à pasta, os anexos não), rode nela `bash scripts/balcao.sh derrubar` e depois `docker compose -p <projeto que ele informar> down -v`, que apaga os dados dela.
A subida define `DATABASE_URL`, `UPLOAD_DIR`, `PORT`, `CORS_ORIGIN` e a URL da API no front, vencendo `api/.env`; o resto (IA, JWT, intervalo do worker) vem de `api/.env`. Essas variáveis exportadas no terminal são ignoradas. Comandos npm rodados à mão usam `api/.env`, não o banco da cópia.
API (saúde em `/api/health`) e front recarregam sozinhos. Mudou o worker, o `schema.prisma` ou uma dependência? Rode `subir` de novo. A IA é fake por padrão: nela, `[falha-ia]` no título faz a triagem falhar.
Não encerre processo que você não iniciou: se uma porta estiver ocupada, avise.

## Verificar
Antes de entregar, na raiz (dependências instaladas pela subida ou por `npm ci` em `api/` e `web/`; não usa banco nem `.env`):
```bash
node scripts/gates.mjs    # G1 tipos, G2 lint, G3 testes; G4 a G10 são de camada; R1 e R2, próprias
```
Roda tudo e, se falhar, termina com uma linha `ID arquivo` por violação. Corrija o código: comentário que desliga lint ou tipo, teste pulado, `todo` ou `it.fails` e arquivo que o `tsc` não lê são violações. Mexeu nos gates ou no hook? Com o `git status` limpo, rode `node scripts/gates-teste.mjs` (planta violações, confere e apaga).

Hook: `subir` ativa `.githooks/` (`core.hooksPath`, vale em todas as worktrees do clone). Antes de commit e de merge sem conflito, roda os gates (tipos, lint, testes) e bloqueia se falharem; rebase, cherry-pick e revert não passam por ele.
- Verifica o que vai no commit, extraído numa pasta temporária sem `.git` e com o `node_modules` da cópia por link; gate novo precisa funcionar lá. Mudou dependência ou `schema.prisma`? Rode `subir` antes.
- Worktree nova: rode `subir` nela (sem dependências, o commit é bloqueado). Branch sem `.githooks/` não tem hook. Se `subir` avisar que não ativou, siga o aviso. Não use `--no-verify`.
Fora do comando:
- `cd web && npm run build`: build do front.
- `cd blackbox && npm ci && npm test`: contrato da API; exige API e worker no ar. Grava dados no banco. Passe a API da cópia em `API_URL=<endereço informado pela subida>` (sem ela, vai em http://localhost:4000).
- `API_URL=<endereço> node linha-de-base/conferir.mjs`: compara status e corpo do que a suíte não cobre com o código original; mesmas exigências. Diferença é regressão: não regrave para passar.

Os testes em `api/test/integration/` ficam fora dos gates: um deles falha de forma intermitente. Eles apagam os dados do banco de `DATABASE_URL_TEST` (`balcao_test`): nunca aponte para `balcao`.

## Contas da seed
- admin: `admin@balcao.dev` / `Admin@123`
- atendente: `agente@balcao.dev` / `Agente@123`
- cliente: `cliente@balcao.dev` / `Cliente@123`

## Regras de camada
São o alvo para código novo. Os gates verificam todas as marcadas e o `any` explícito (G2).
- G4: `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`, nem por arquivo que os repasse. Rota usa serviço montado em `api/src/container.ts`, que exporta serviços, nunca repositório.
- G6: `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipos, nem usa os tipos globais `Express.*`. Erro de serviço é o `HttpError` de `api/src/domain/errors.ts`.
- G5: em `api/src/`, `process.env` só em `api/src/config/` (não copie nem desestruture o `process`); em `web/src/`, `import.meta.env` só em `web/src/config/`.
- G7: `openai` só é importado em `api/src/integrations/`.
- G8: `web/` não importa nada de `api/`, nem só tipos (o front declara os seus).
- G9: sem import circular em `api/src/` e `web/src/`, inclusive só de tipo, `import()` e `export from`.
- G10 (`knip`): sem arquivo, export (inclusive de tipo, ou usado só no próprio arquivo) ou dependência sem uso em `api/` e `web/`; uso por teste conta. Fora de código valem o importado, o citado em CSS ou HTML, `README.md`, o snapshot de teste existente e o arquivo que um teste com `readFile` cita pelo nome, na pasta dele ou abaixo. Mock em `__mocks__` só vale ao lado do módulo e com `vi.mock('./x')` sem fábrica (de pacote, use fábrica). Apague em vez de ignorar: `@public`, `@beta`, `@alias`, `peerDependencies` e `optionalDependencies` são violações. Dependência precisa de import ou de script que a chame; a usada de outro jeito entra, com o motivo, em `SEM_IMPORT` de `scripts/gates.mjs`. Entrada nova (arquivo que ninguém importa) vai em `entry` do `knip.json` do pacote; chave nova nele, ou `knip` no `package.json`, é violação.

## Convenções
- O comportamento da API não muda: rotas, corpos, status, códigos e mensagens. Erro: `{"error": "...", "message": "..."}`.
- Não renomeie nem mova: `api/src/config/`, `api/src/domain/`, `api/src/http/`, `api/src/services/`, `api/src/repositories/`, `api/src/integrations/`, `api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `web/src/`, `web/src/main.tsx` e o padrão `api/src/**/*.test.ts`.
- R1: handler do Express usa `asyncHandler`; sem ele, nenhuma promise solta e, se async, o corpo é só `try/catch` (no Express 4 a rejeição derruba a API).
- R2: migration existente não se edita nem se apaga. Nova: crie, ajuste o SQL, `node scripts/gates-proprias.mjs registrar-migration` e commit junto com `api/prisma/migrations.sha256`.
- Instale com `npm ci`. Não faça squash, rebase nem amend em commit já feito.
- Errou de verdade? Faça o commit da correção no harness e registre em `docs/incidentes.md`.

## Detalhe
- `ENUNCIADO.md`: requisitos e invariantes (G1 a G10).
- `README.md`: instruções antigas para humanos (onde divergir, vale este); a seção Gates detalha R1, R2 e os `exemplos-de-violacao/`.
- `kit-gates/README.md`: como o corretor testa os gates.
