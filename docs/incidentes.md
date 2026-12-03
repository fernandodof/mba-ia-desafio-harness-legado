# Registro de incidentes

Erros reais cometidos por agentes e a mudança no harness que impede a repetição.

Ordem: primeiro o commit da correção no harness (script, gate, hook ou documentação para agentes), depois a entrada aqui com o hash desse commit.

## Formato da entrada

```markdown
## AAAA-MM-DD: título curto

- **O que aconteceu:** o erro, qual agente e como foi percebido.
- **Mudança no harness:** o que agora impede a repetição.
- **Commit:** `hash`
```

## Incidentes

## 2026-12-03: regra do front sem a pasta exigida

- **O que aconteceu:** o subagente do Claude Code que escreveu o `AGENTS.md` (commit `69f610e`) disse que `import.meta.env` podia ficar em qualquer "módulo de configuração" do front. O `ENUNCIADO.md` exige `web/src/config/`. Um subagente de revisão percebeu.
- **Mudança no harness:** o `AGENTS.md` passou a citar `web/src/config/`.
- **Commit:** `c0b86d979005ff0a1338a4c5dfc9bd5aa7536bf9`

## 2026-12-03: aviso sobre testes que apagam o banco se perdeu

- **O que aconteceu:** ao substituir o `CLAUDE.md`, o mesmo subagente descartou o aviso de que os testes de integração não podem rodar contra o banco `balcao`. Eles apagam os dados do banco de `DATABASE_URL_TEST`. Um subagente de revisão percebeu.
- **Mudança no harness:** o `AGENTS.md` voltou a avisar que os testes apagam os dados e que nunca se deve apontar para `balcao`.
- **Commit:** `c0b86d979005ff0a1338a4c5dfc9bd5aa7536bf9`

## 2026-12-03: subida dizia que o front não subiu no Linux

- **O que aconteceu:** o subagente do Claude Code que escreveu `scripts/balcao.sh` (commit `c7f502c`) testava o front só por `http://localhost:5173` e validou a subida apenas no macOS antes do commit. No Linux, o Vite escutava só em `::1` e o `fetch` do Node tentava só `127.0.0.1`: a subida falhava com o front no ar. O próprio subagente percebeu ao rodar a subida num contêiner Linux.
- **Mudança no harness:** o teste de saúde de `scripts/balcao.sh` consulta `127.0.0.1` e `[::1]`.
- **Commit:** `2c7242e5b3261f5c2caffc264358fdb7ce6d3d76`

## 2026-12-03: subida obedecia variáveis do terminal em vez do `api/.env`

- **O que aconteceu:** o subagente do Claude Code que escreveu `scripts/balcao.sh` (commit `c7f502c`) não limpava o ambiente. Variáveis exportadas no terminal venciam o `api/.env`: com `DATABASE_URL` de outro banco e `AI_MODE=openai`, a subida aplicou migrations e seed no outro banco e subiu a IA como openai. Uma revisão percebeu.
- **Mudança no harness:** `subir` remove essas variáveis do ambiente antes de tudo, e o `AGENTS.md` diz que a configuração vem de `api/.env`.
- **Commit:** `7ef59e0b400d363be6c9453dd3aae7570f635d37`

## 2026-12-03: linha de base ficava verde com o comportamento mudado

- **O que aconteceu:** o subagente do Claude Code que escreveu `linha-de-base/conferir.mjs` (commit `5d6c281`) deixou de fora CORS, normalização de e-mail e título, ordem das validações, filtro `status` do cliente e ordem dos anexos. Mudanças nesses pontos passavam sem diferença. Uma revisão percebeu.
- **Mudança no harness:** a linha de base ganhou casos para esses pontos, regravados com `api/src` original; cada mudança foi aplicada temporariamente e detectada.
- **Commit:** `619108524cf9b7d4e78459961b560efe834340d3`

## 2026-12-03: subida declarava sucesso com outro programa respondendo pela porta

- **O que aconteceu:** o subagente do Claude Code que isolou as cópias em `scripts/balcao.sh` (commit `1493c0a`) considerava a API no ar com a linha "API rodando" no log mais um HTTP 200. No macOS, um programa escutando só em `127.0.0.1` não impede a API de abrir a mesma porta: tomada a porta depois da checagem inicial, a subida dizia "Balcão no ar" e `127.0.0.1` respondia pelo outro programa. O próprio subagente percebeu ao ocupar a porta no meio da subida.
- **Mudança no harness:** a subida exige, em todo loopback que atender, uma marca desta cópia: o cabeçalho CORS na API e a URL da API no módulo de configuração do front.
- **Commit:** `9ee57387b32c053c1dea93af0ce7f3caf54dc30b`
