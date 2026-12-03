# AGENTS.md
Balcão: central de chamados. API (Express + Prisma + Postgres), worker de triagem e front (React + Vite). Responda e documente em português.

## Subir (Node 22.12+, 24 ou 26+, e Docker)
Ainda não há comando único. Na raiz:
```bash
docker compose up -d
docker compose exec db pg_isready -h localhost -U balcao   # repita até "accepting connections"
(cd api && npm ci && { test -f .env || cp .env.example .env; } && npx prisma migrate deploy)
(cd web && npm ci)
(cd api && npm run seed)                      # só em banco novo: na segunda vez falha
```

Depois, um processo por terminal, a partir da raiz:
```bash
cd api && npm run dev      # API em http://localhost:4000 (saúde: /api/health)
cd api && npm run worker   # triagem (sem ele: "Em triagem"); mudou código? reinicie
cd web && npm run dev      # front em http://localhost:5173
```

As portas 4000, 5173 e 5432 são fixas: só uma cópia sobe por vez. A IA é fake por padrão: nela, `[falha-ia]` no título faz a triagem falhar.

## Derrubar
Ctrl+C nos três terminais e, na raiz, `docker compose down` (sem `-v`, que apaga o banco).
Não encerre processo que você não iniciou: se uma porta estiver ocupada, avise.

## Verificar
Ainda não há comando de gates nem hook. O que existe:
- `cd api && npm test`: testes unitários (`api/src/**/*.test.ts`), sem banco.
- `cd api && npx tsc --noEmit` e `cd web && npx tsc --noEmit`: tipos.
- `cd web && npm run build`: build do front.
- `cd blackbox && npm ci && npm test`: contrato da API; exige API e worker no ar. Grava dados no banco. Outro endereço: variável `API_URL`.

Os testes em `api/test/integration/` ficam fora desta lista: um deles falha de forma intermitente. Eles apagam os dados do banco de `DATABASE_URL_TEST` (`balcao_test`): nunca aponte para `balcao`.

## Contas da seed
- admin: `admin@balcao.dev` / `Admin@123`
- atendente: `agente@balcao.dev` / `Agente@123`
- cliente: `cliente@balcao.dev` / `Cliente@123`

## Regras de camada
São o alvo para código novo. Nada as verifica ainda e o código atual viola algumas: não as copie dele.
- `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`.
- `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipos.
- `process.env` só em `api/src/config/`; em `web/src/`, `import.meta.env` só em `web/src/config/` (a criar).
- `openai` só é importado em `api/src/integrations/`.
- `web/` não importa nada de `api/`, nem só tipos.
- Sem import circular; sem arquivo, export ou dependência sem uso; sem `any` explícito.

## Convenções
- O comportamento da API não muda: rotas, corpos, status, códigos e mensagens. Erro: `{"error": "...", "message": "..."}`.
- Não renomeie nem mova: `api/src/config/`, `api/src/domain/`, `api/src/http/`, `api/src/services/`, `api/src/repositories/`, `api/src/integrations/`, `api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `web/src/`, `web/src/main.tsx` e o padrão `api/src/**/*.test.ts`.
- Instale com `npm ci`. Migration já aplicada não se edita.
- Não faça squash, rebase nem amend em commit já feito.
- Errou de verdade? Faça o commit da correção no harness e registre em `docs/incidentes.md`.

## Detalhe
- `ENUNCIADO.md`: requisitos e invariantes (G1 a G10).
- `README.md`: instruções antigas para humanos; onde divergir deste arquivo, vale este.
- `kit-gates/README.md`: como os gates serão testados quando existirem.
