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

## 2026-12-03: `derrubar` não reconhecia a própria cópia com a pasta digitada em outra caixa

- **O que aconteceu:** o subagente do Claude Code que escreveu `scripts/balcao.sh` (commit `c7f502c`) obtinha o caminho com o `pwd -P` do Bash, que no macOS repete a caixa digitada. Com a cópia no ar, `derrubar` a partir de `COPIA-B` não reconhecia os processos, rodava o compose num projeto inexistente e apagava `banco-iniciado`. Uma revisão percebeu.
- **Mudança no harness:** `scripts/balcao.sh` obtém o caminho com `/bin/pwd -P`, que devolve a caixa do disco.
- **Commit:** `bafc4665bdda09c8b322d54a85419f6c5b4c1a56`

## 2026-12-03: banco da cópia ficava no ar para sempre sem o marcador

- **O que aconteceu:** o subagente do Claude Code que isolou as cópias (commit `1493c0a`) manteve o marcador `banco-iniciado`, desnecessário com um projeto Compose por cópia. Sem o arquivo, `derrubar` dizia "Balcão derrubado" e o banco continuava no ar. Uma revisão percebeu.
- **Mudança no harness:** o marcador saiu; `derrubar` sempre derruba o projeto Compose calculado do caminho da cópia.
- **Commit:** `ef31f476167a279fad6edef10d90ce50f0e2610c`

## 2026-12-03: `subir` sobrescrevia os PIDs que dizia ter mantido

- **O que aconteceu:** o subagente do Claude Code que fez `derrubar` preservar PIDs não reconhecidos (commit `048d3da`) deixou `subir` seguir e sobrescrevê-los, anotando isso só num comentário. Com a pasta movida e a cópia no ar, os processos antigos ficavam órfãos, sem registro. Uma revisão percebeu.
- **Mudança no harness:** `subir` falha enquanto restar grupo não reconhecido, e `subir` e `derrubar` avisam o projeto Compose antigo gravado em `.balcao/`, sem tocá-lo.
- **Commit:** `e1a9e218ad61e86084cf8354de18162b1412c36c`

## 2026-12-03: gate de tipos passava sem ler parte do código

- **O que aconteceu:** o subagente do Claude Code que escreveu `scripts/gates.mjs` (commit `0c4f4ee`) confiou no `tsc` com o `tsconfig.json` das aplicações. Erro de tipo em `.d.ts` nosso (`skipLibCheck`) e em arquivo que o `tsc` não lê (pasta oculta, `jspm_packages`, `x.tsx` ao lado de `x.ts`) passava. Uma revisão percebeu.
- **Mudança no harness:** G1 roda o `tsc` também com `skipLibCheck` desligado e acusa todo arquivo TypeScript fora de `--listFilesOnly`.
- **Commit:** `d940b398ce3b8b312ddef2a38f1d75ca3242cb23`

## 2026-12-03: supressões e arquivos escapavam do lint

- **O que aconteceu:** o mesmo subagente (commit `0c4f4ee`) supôs que `ban-ts-comment` pegava toda supressão e que `--no-ignore` fazia o oxlint ler tudo. `/// @ts-nocheck` e `// @TS-NOCHECK` calavam erros de tipo, um `.gitignore` escondia arquivos do lint e import sem uso em `.d.ts` não era acusado. Uma revisão percebeu.
- **Mudança no harness:** G2 passa os arquivos um a um ao oxlint e confere a contagem, procura supressões em qualquer caixa e lê os imports dos `.d.ts` por uma cópia `.ts`.
- **Commit:** `a7c44ed09cc74b1c3a61377e893a65ec7303ed83`

## 2026-12-03: gate de testes aceitava teste pulado e apontava o arquivo errado

- **O que aconteceu:** o mesmo subagente (commit `0c4f4ee`) olhava só o código de saída do vitest e o status por arquivo. `it.skip` e `it.todo` com corpo que falha passavam, e erro não tratado saía como `G3 api/vitest.config.mts` ou sumia se outro teste falhasse. Uma revisão percebeu.
- **Mudança no harness:** `scripts/gates-reporter.mjs` exige que cada teste tenha passado e atribui o erro não tratado ao arquivo; teste que o vitest não roda também é violação.
- **Commit:** `0600540f00d55007f836e8074333171fbcbb181f`

## 2026-12-03: AGENTS.md commitado com mais de 60 linhas

- **O que aconteceu:** o subagente do Claude Code que descreveu o hook (commit `6973e0e`) encadeou `wc -l` e `git commit` sem conferir o número: o `AGENTS.md` entrou com 61 linhas, acima do limite do `ENUNCIADO.md`, que o próprio arquivo não citava. O próprio subagente percebeu na saída do comando.
- **Mudança no harness:** o pre-commit bloqueia `AGENTS.md` com mais de 60 linhas, e o arquivo cita o limite.
- **Commit:** `4103e2fc7a28cdefcd98fb4a7005dd3ccebfe00b`

## 2026-12-03: pre-commit barrava commit limpo por causa de `git add -N`

- **O que aconteceu:** o subagente do Claude Code que escreveu `.githooks/pre-commit` (commit `16ba62d`) extraía o índice com `git checkout-index`. Um arquivo marcado com `git add -N`, que não vai no commit, saía vazio e bloqueava o commit por G2 (e G3, se fosse teste). Uma revisão percebeu.
- **Mudança no harness:** o pre-commit extrai a árvore de `git write-tree`, que é o que seria commitado, e o autoteste cobre o caso.
- **Commit:** `6df2483c5fc3e0a1f9df8a9df5f4e82e93791aa9`

## 2026-12-03: AGENTS.md não dizia que `git revert` pula o hook

- **O que aconteceu:** o subagente do Claude Code que descreveu o hook (commit `6973e0e`) citou só rebase e cherry-pick. `git revert` sem conflito também cria o commit sem rodar o pre-commit. Uma revisão percebeu.
- **Mudança no harness:** o `AGENTS.md` cita os três.
- **Commit:** `52778067a7f3c7ae6f2d89c7c4e9c6390022cee3`

## 2026-12-03: limite de linhas do AGENTS.md sem teste

- **O que aconteceu:** o subagente do Claude Code que pôs o limite no pre-commit (commit `4103e2f`) não o cobriu no autoteste: sem a checagem, `scripts/gates-teste.mjs` continuava verde. Uma revisão percebeu.
- **Mudança no harness:** o autoteste tenta commitar um `AGENTS.md` de 61 linhas, só num índice temporário.
- **Commit:** `116903ebeef2284a3d5ad92cae6e4b7faec023e1`

## 2026-12-03: remover o AGENTS.md dava erro do awk e mensagem errada

- **O que aconteceu:** o mesmo subagente (commit `4103e2f`) não considerou o arquivo ausente: o hook imprimia erros do `awk` e dizia que o `AGENTS.md` passou de 60 linhas. Uma revisão percebeu.
- **Mudança no harness:** o pre-commit diz que falta o `AGENTS.md`, e o autoteste cobre o caso.
- **Commit:** `9c88346ac123aa414770f4f828a500925c735bbb`

## 2026-12-03: `subir` abortava se não conseguisse gravar `core.hooksPath`

- **O que aconteceu:** o subagente do Claude Code que fez `subir` ativar o hook (commit `f6cde9c`) não tratou a falha do `git config`. Com `.git/config.lock` presente, ou duas primeiras ativações simultâneas em worktrees, `subir` saía com código 255, sem dizer o que fazer. Uma revisão percebeu.
- **Mudança no harness:** `subir` tenta de novo por alguns instantes, aceita a configuração já gravada por outra e, se não der, falha explicando.
- **Commit:** `e3098c66cec9f4c3adaefdb574853d3efeddd715`

## 2026-12-03: gate de ambiente barrava código que não lê o ambiente

- **O que aconteceu:** o agente do Claude Code que escreveu `scripts/gates-fronteiras.mjs` (commit `7f53448`) tratou como violação da G5 todo `globalThis` não usado para ler um membro fixo, o `import process from 'node:process'` e o `typeof process`. O singleton usual do Prisma seria barrado no commit. Uma revisão percebeu.
- **Mudança no harness:** a G5 ignora `typeof`, aceita o `process` importado como default e segue o apelido local de `globalThis`; o autoteste exige que o singleton passe.
- **Commit:** `135cca2525da14e2bc9a8def522a6ac8a0d4684f`

## 2026-12-03: gates de fronteira deixavam passar outras formas do mesmo erro

- **O que aconteceu:** o mesmo agente (commit `7f53448`) não cobriu `export { process as p }` na G5, `new URL(caminho, import.meta.url)` e curinga que alcança `api/` na G8, nem `createRequire` renomeado e JSDoc em `.js` na G7 e na G8. Uma revisão percebeu.
- **Mudança no harness:** os gates barram essas formas, o autoteste planta cada uma e o que ainda escapa está no comentário `shortcut:` do verificador.
- **Commit:** `135cca2525da14e2bc9a8def522a6ac8a0d4684f`

## 2026-12-03: G4 e G6 deixavam passar o repasse embrulhado e o JSDoc em `.js`

- **O que aconteceu:** o agente do Claude Code que acrescentou a G4 e a G6 (commit `db8cf93`) só reconhecia `export default prisma` com o identificador nu e não olhava o JSDoc na busca pelos tipos globais `Express.*`. `export default (prisma)` ou `prisma as unknown` num arquivo de `utils/` deixava uma rota chegar ao banco, e um serviço `.js` tipado com `Express.Request` passava. Uma revisão percebeu.
- **Mudança no harness:** a G4 e a G6 desembrulham o valor do `export default` e do `export =`, a G6 lê o JSDoc dos `.js`, e o autoteste planta esses casos.
- **Commit:** `787163263911a2e77e1c6120d268779b0e77c637`

## 2026-12-03: gate de dependência sem uso confiava no knip e deixava passar quase tudo que é peer ou `@types`

- **O que aconteceu:** o agente do Claude Code que escreveu o G10 (commit `36ad163`) usou o `dependencies` do knip e testou só nomes que ele acusa. Para o knip, peer (mesmo opcional) de pacote usado e vários `@types` contam como uso: `ws`, `jsdom`, `sass`, `@types/jest` e outros declarados sem uso passavam. O autoteste não tinha caso de dependência. Uma revisão percebeu.
- **Mudança no harness:** o G10 exige de cada dependência um import, um script que a chame ou uma exceção justificada em `SEM_IMPORT` de `scripts/gates.mjs`; o autoteste planta esses casos (commit `a83c23d`).
- **Commit:** `496b0f2296bb94ea7fec641795b9fb1f09c41f7b`

## 2026-12-03: o G10 podia ser calado pela configuração do knip

- **O que aconteceu:** o mesmo agente (commit `36ad163`) não conferiu a configuração que o knip lê. Uma chave `knip` no `package.json` ou uma chave `ignore` nova no `knip.json` calava o gate. Uma revisão percebeu.
- **Mudança no harness:** a chave `knip` no `package.json` e qualquer chave fora do conjunto em uso no `knip.json` são violações do G10.
- **Commit:** `84f87348933fb4f261e5f6743d36ee6ef76f5866`

## 2026-12-03: o G10 barrava arquivo em uso

- **O que aconteceu:** o mesmo agente (commit `36ad163`) tratou como sem uso todo arquivo sem import: o snapshot de `toMatchSnapshot`, a fixture lida com `readFileSync`, um `README.md` em `src/` e o mock de `__mocks__` usado por `vi.mock` sem fábrica eram barrados. Uma revisão percebeu.
- **Mudança no harness:** o G10 reconhece esses quatro usos, o `AGENTS.md` os descreve e o autoteste cobre os casos em uso e as sobras (commit `a83c23d`).
- **Commit:** `36e08c87b16e149a67f71d1e07a310e87b5d2b84`

## 2026-12-03: o G10 lia `@beta` de URL como marcador

- **O que aconteceu:** o mesmo agente (commit `36ad163`) procurava `@public`, `@beta` e `@alias` colados em qualquer texto: `https://unpkg.com/react@beta` num comentário ou texto era violação. Uma revisão percebeu.
- **Mudança no harness:** o marcador colado em palavra ou barra não conta; o limite está num `shortcut:` em `scripts/gates.mjs`.
- **Commit:** `b6a29b8d813424ef62aa9523a766e0e8acac88b9`

## 2026-12-04: a R1 deixava passar handler que derruba a API

- **O que aconteceu:** o subagente do Claude Code que escreveu a R1 (commit `be577e1`) só examinava o `h` do `.catch` quando escrito no lugar e não olhava handler lido por índice. `q().catch(report)` com `report` async ou que lança, `r.get('/x', c['h'])` e `r.get('/x', hs[0])` passavam. Uma revisão percebeu.
- **Mudança no harness:** a R1 segue o `h` passado por nome até a declaração, recusa o que devolve promise e confere o handler lido por índice; o autoteste planta os quatro casos.
- **Commit:** `2b2a0e48c984e7e902b0deafef569a9a0d558f60`

## 2026-12-04: a R1 barrava código correto dentro de try/catch

- **O que aconteceu:** o mesmo subagente (commit `be577e1`) exigia prova de que toda promise era consumida. `await withTimeout(q(), 5000)`, `await (c ? a() : b())`, ternário dentro de `Promise.all` e lista de promises esperada depois eram barrados como "sem await". Uma revisão percebeu.
- **Mudança no harness:** a R1 julga só a promise descartada ou devolvida, e o autoteste exige que o código esperado pelo `try` passe. A guardada e nunca esperada passou a ser limite descrito no README (commit `db8ad03`).
- **Commit:** `25be17f9671dd0550ee0a72afb2585911da6d8b1`

## 2026-12-04: registrar-migration registrava sobra de editor

- **O que aconteceu:** o mesmo subagente (commit `be577e1`) tratou como migration todo arquivo de `api/prisma/migrations/`. `.migration.sql.swp`, `~` e `.orig` barravam os gates, eram registrados pelo comando e, apagados, viravam "migration não se apaga". Uma revisão percebeu.
- **Mudança no harness:** a R2 e o comando só consideram `<pasta>/migration.sql` e `migration_lock.toml`, e o autoteste planta as sobras.
- **Commit:** `8bfe4b14af7436a9e2d3205ea86c16bbd5672e12`

## 2026-12-04: comandos para copiar com comentário na mesma linha

- **O que aconteceu:** subagentes do Claude Code puseram `# comentário` depois de comandos no `AGENTS.md` (commit `82daf41`) e no `README.md` (commit `db2b7fe`). No zsh interativo do macOS, o `#` não abre comentário: o texto vai para o comando, e parênteses ou `;` nele dão erro ou rodam outra coisa. O `docker compose down -v` assim copiado não apagava nada. Uma revisão percebeu.
- **Mudança no harness:** os blocos de comando dos dois arquivos não têm comentário (a explicação fica no texto), e os `cd` ficam em subshell para os blocos rodarem em sequência.
- **Commit:** `b2f5d7f1b1311086e5ae4532df537983cf9bcddd`

## 2026-12-04: documentação afirmava mais do que o código faz

- **O que aconteceu:** subagentes do Claude Code (commits `4033f83` e `db2b7fe`) afirmaram, sem conferir, que cherry-pick e revert nunca passam pelo hook (o `--continue` depois de conflito passa), que quaisquer variáveis do terminal são ignoradas (nos comandos à mão elas vencem o `api/.env`, e os testes de integração apagam o banco de `DATABASE_URL_TEST`), que a falha em `127.0.0.1` era de CORS (no macOS o front nem abre lá), que o `CLAUDE.md` antigo tinha 115 linhas (tinha 114). Também omitiram o `dbf9664` da G5. Uma revisão percebeu.
- **Mudança no harness:** o `AGENTS.md` e o `README.md` dizem o que foi conferido em cada ponto.
- **Commit:** `6e33ab381fd5e89d9a578425a34e5d42bbf60749`

## 2026-12-04: reescrita do AGENTS.md perdeu informação para agentes

- **O que aconteceu:** o subagente do Claude Code que reescreveu o `AGENTS.md` como índice (commit `4033f83`) cortou que o hook roda numa pasta temporária sem `.git`, com `node_modules` por link (um gate novo que dependa do Git falharia lá), e que cada cópia tem o próprio worker. Uma revisão percebeu.
- **Mudança no harness:** o `AGENTS.md` voltou a dizer os dois.
- **Commit:** `6e33ab381fd5e89d9a578425a34e5d42bbf60749`

## 2026-12-04: entradas do registro atribuíam ao commit citado mudanças de outro

- **O que aconteceu:** subagentes do Claude Code que registraram os incidentes das issues 08 e 09 não conferiram o conteúdo do hash: duas entradas do G10 citavam casos de autoteste e uma da R1 citava texto no README que o commit apontado não tem (estão em `a83c23d` e `db8ad03`). O ensaio do fluxo do avaliador percebeu.
- **Mudança no harness:** o `AGENTS.md` manda conferir o hash com `git show --stat` e citar o commit de cada parte; as três entradas passaram a citá-lo.
- **Commit:** `a3273fdde501e4ac950026538acfbc0106caf287`

## 2026-12-04: G8 deixava o CSS do front carregar arquivo de `api/`

- **O que aconteceu:** o agente do Claude Code que escreveu a G8 (commit `7f53448`) só lia imports de TypeScript e JavaScript. O CSS só foi anotado como limite (`shortcut:`) no commit `135cca2`. Um CSS de `web/src/` com `@import` ou `url()` apontando para `api/`, importado pelo front, passava nos gates. O ensaio do fluxo do avaliador percebeu.
- **Mudança no harness:** a G8 passou a ler os `@import` e `url()` dos CSS de `web/src/`, e o autoteste planta os dois e um CSS limpo.
- **Commit:** `083f6f2552b4e55eec75b00e380de4a02056c41c`
- **O que ainda passava:** a primeira correção (commit `083f6f2`) não via `@import url(...)`, `@import` colado ou separado por comentário, `image-set()`, `.pcss`, `.postcss`, CSS de `web/` fora de `src/` nem `@import 'balcao-api/...'`, e um `/*` dentro de texto escondia o código seguinte. Uma revisão percebeu, e viu que esta entrada atribuía ao `7f53448` o limite anotado no `135cca2`.
- **Segunda mudança:** a G8 lê essas formas em todo o `web/`, e o autoteste as planta com o CSS legítimo. Escape de CSS, `from` de CSS Modules e `.less`, `.sass`, `.scss`, `.styl` e `.sss` seguem como limite (`shortcut:`).
- **Commit:** `6b14af74c5f35495a61a8e0d41c13decf7b3ec66`
