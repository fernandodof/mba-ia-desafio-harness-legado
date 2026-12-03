#!/usr/bin/env bash
# Sobe e derruba o Balcão desta cópia: bash scripts/balcao.sh subir|derrubar
# Roda no Bash 3.2 (macOS) e no Linux. Estado desta cópia (PIDs, logs, portas e anexos) em .balcao/.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT=$(/bin/pwd -P) # o pwd do Bash repete a caixa digitada, e o macOS aceita qualquer uma
ESTADO="$ROOT/.balcao"
SERVICOS="api worker web"

falhar() {
  echo "ERRO: $*" >&2
  exit 1
}

# Liga o hook versionado (.githooks/pre-commit). Hooks que o usuário já tinha não são desligados: aí só avisa.
# A configuração é do repositório e vale em todas as worktrees; em branch sem .githooks/ nenhum hook roda.
ativar_hook() {
  local atual pasta h motivo= i=0
  HOOK="NÃO ativado: esta pasta não é a raiz de um repositório Git"
  [ "$(git rev-parse --show-toplevel 2>/dev/null)" -ef "$ROOT" ] || return 0
  HOOK="pre-commit ativo (.githooks/pre-commit: tipos, lint e demais gates)"
  atual=$(git config --get core.hooksPath || true)
  [ "$atual" != .githooks ] || return 0
  if [ -n "$atual" ]; then
    motivo="core.hooksPath já aponta para $atual"
  else
    pasta=$(git rev-parse --git-common-dir)/hooks
    for h in "$pasta"/*; do
      case $h in *.sample) continue ;; esac
      [ ! -f "$h" ] || [ ! -x "$h" ] || motivo="já há hooks seus em $pasta"
    done
  fi
  if [ -z "$motivo" ]; then
    # outra worktree pode estar gravando a mesma configuração agora: insiste, e vale se ela já ficou como queremos
    until git config core.hooksPath .githooks 2>/dev/null || [ "$(git config --get core.hooksPath)" = .githooks ]; do
      i=$((i + 1))
      [ $i -lt 10 ] || falhar "não consegui ativar o hook: git config core.hooksPath .githooks falhou. Se existe $(git rev-parse --git-common-dir)/config.lock e nenhum Git está rodando, apague-o e rode de novo"
      sleep 0.2
    done
    return 0
  fi
  HOOK="NÃO ativado: $motivo"
  echo "AVISO: pre-commit $HOOK; não mexi neles. Chame .githooks/pre-commit a partir do seu pre-commit, ou, se puder abrir mão deles aqui: git config core.hooksPath .githooks" >&2
}

porta_ocupada() {
  node -e '
    const net = require("net")
    let faltam = 2, ocupada = false
    const fim = () => --faltam || process.exit(ocupada ? 0 : 1)
    for (const host of ["127.0.0.1", "::1"]) {
      const s = net.connect({ port: Number(process.argv[1]), host })
      s.on("connect", () => { ocupada = true; s.destroy(); fim() }).on("error", fim)
    }' "$1"
}

# O projeto Compose (e o volume do banco) vem do caminho completo: pastas de mesmo nome não colidem.
identificar() {
  PROJETO=balcao-$(node -e 'console.log(require("crypto").createHash("sha1").update(process.argv[1]).digest("hex").slice(0, 10))' "$ROOT")
  local anterior=
  [ ! -f "$ESTADO/portas" ] || read -r anterior _ <"$ESTADO/portas" || true
  [ -z "$anterior" ] || [ "$anterior" = "$PROJETO" ] ||
    echo "AVISO: .balcao/ veio de outra pasta (movida ou copiada). O projeto Compose gravado nele, $anterior, não é desta cópia e não foi tocado; se a pasta foi movida, o banco antigo pode continuar no ar." >&2
}

compose() {
  docker compose -p "$PROJETO" -f "$ROOT/docker-compose.yml" "$@"
}

# Portas desta cópia: derivadas do caminho, pulando as ocupadas, e guardadas para as próximas subidas.
# shortcut: não enxerga as portas de uma cópia derrubada; se duas coincidirem, apague .balcao/portas de uma.
escolher_portas() {
  local dono= n= i=0
  [ ! -f "$ESTADO/portas" ] || read -r dono n <"$ESTADO/portas"
  if [ "$dono" != "$PROJETO" ]; then # primeira subida, ou .balcao/ copiado de outra pasta
    n=$((16#${PROJETO#balcao-} % 2000))
    while porta_ocupada $((20000 + n)) || porta_ocupada $((22000 + n)) || porta_ocupada $((24000 + n)); do
      n=$(((n + 1) % 2000))
      i=$((i + 1))
      [ $i -lt 100 ] || falhar "não achei três portas livres"
    done
    echo "$PROJETO $n" >"$ESTADO/portas"
  fi
  API_PORT=$((20000 + n))
  WEB_PORT=$((22000 + n))
  DB_PORT=$((24000 + n))
}

# no_ar <porta> <caminho> <marca desta cópia>. Um 200 não basta: outro programa pode responder pela porta (no macOS,
# quem escuta só em 127.0.0.1 não impede a API de abrir *). Todo loopback que atender tem de devolver a marca
# (no cabeçalho CORS ou no corpo). Testa IPv4 e IPv6: no Linux o Vite pode escutar só em ::1.
no_ar() {
  node -e '
    const [porta, caminho, marca] = process.argv.slice(1)
    const semEscuta = ["ECONNREFUSED", "EADDRNOTAVAIL", "ENETUNREACH", "EAFNOSUPPORT"]
    const pedir = (host) =>
      fetch(`http://${host}:${porta}${caminho}`, { signal: AbortSignal.timeout(2000) })
        .then(async (r) => r.ok && `${r.headers.get("access-control-allow-origin")} ${await r.text()}`.includes(marca))
        .catch((e) => (semEscuta.includes(e.cause?.code) ? null : false))
    Promise.all(["127.0.0.1", "[::1]"].map(pedir)).then((r) => process.exit(r.includes(true) && !r.includes(false) ? 0 : 1))' "$@"
}

# O grupo $1 ainda é desta cópia? Protege contra PID reaproveitado por outro programa.
grupo_desta_copia() {
  ps -A -ww -o pgid= -o command= | G="$1" R="$ROOT/" awk '$1 == ENVIRON["G"] && index($0, ENVIRON["R"]) { achou = 1 } END { exit !achou }'
}

# Encerra o grupo de processos (npm e filhos) de cada serviço que a subida iniciou. Nunca por porta.
# Grupo vivo que não é reconhecido fica como está, com o arquivo de PID, e marca RESTOU.
parar() {
  local s g i
  RESTOU=
  for s in $SERVICOS; do
    [ -f "$ESTADO/$s.pid" ] || continue
    g=$(cat "$ESTADO/$s.pid")
    if grupo_desta_copia "$g"; then
      kill -TERM -- "-$g" 2>/dev/null || true
      i=0
      while kill -0 -- "-$g" 2>/dev/null && [ $i -lt 50 ]; do
        sleep 0.2
        i=$((i + 1))
      done
      kill -KILL -- "-$g" 2>/dev/null || true
      echo "$s parado"
    elif kill -0 -- "-$g" 2>/dev/null; then
      echo "AVISO: $s: o grupo de processos $g está vivo, mas não é reconhecido como desta cópia; não o encerrei. Confira-o; arquivo mantido: $ESTADO/$s.pid" >&2
      RESTOU=1
      continue
    fi
    rm -f "$ESTADO/$s.pid"
  done
}

# iniciar <serviço> <pasta> <script npm> [argumentos]: em segundo plano, num grupo de processos próprio.
iniciar() {
  set -m
  nohup bash -c 'cd "$1" && shift && npm run "$@"; exit $?' balcao "$ROOT/$2" "${@:3}" >"$ESTADO/$1.log" 2>&1 </dev/null &
  echo $! >"$ESTADO/$1.pid"
  set +m
}

vivo() {
  kill -0 "$(cat "$ESTADO/$1.pid")" 2>/dev/null
}

nao_subiu() {
  echo "--- fim de $ESTADO/$1.log ---" >&2
  tail -n 20 "$ESTADO/$1.log" >&2
  falhar "$1 não subiu (veja o log acima e se outro programa usa a porta)"
}

# esperar <serviço> <comando de teste...>: até 60 tentativas, desiste se o processo morrer.
esperar() {
  local s=$1 i=0
  shift
  until "$@"; do
    i=$((i + 1))
    vivo "$s" && [ $i -lt 60 ] || nao_subiu "$s"
    sleep 1
  done
  vivo "$s" || nao_subiu "$s"
}

# shortcut: duas subidas simultâneas na mesma cópia não são protegidas; pôr uma trava se isso acontecer.
subir() {
  local c porta rodando i
  # variável exportada no terminal venceria o api/.env (e NODE_ENV=production faria o npm ci pular dependências)
  unset AI_MODE JWT_SECRET OPENAI_API_KEY TRIAGE_INTERVAL_MS NODE_ENV GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_CONFIG
  for c in docker node npm ps; do
    command -v "$c" >/dev/null || falhar "falta o comando $c"
  done
  mkdir -p "$ESTADO"
  ativar_hook

  identificar
  parar # antes do npm ci, que apaga o node_modules de quem estiver rodando
  [ -z "$RESTOU" ] || falhar "há grupos vivos não reconhecidos (avisos acima) e a subida sobrescreveria seus PIDs. Encerre-os se forem seus (senão, relate); se os PIDs não são desta cópia, apague os $ESTADO/*.pid. Depois rode de novo"
  escolher_portas
  # O ambiente vence o api/.env e o web/.env*: um arquivo antigo ou o terminal não desfazem o isolamento.
  export DB_PORT PORT=$API_PORT
  export DATABASE_URL="postgresql://balcao:balcao@localhost:$DB_PORT/balcao"
  export UPLOAD_DIR="$ESTADO/uploads"
  export CORS_ORIGIN="http://localhost:$WEB_PORT"
  export VITE_API_URL="http://localhost:$API_PORT"
  mkdir -p "$UPLOAD_DIR"
  for porta in $API_PORT $WEB_PORT; do
    ! porta_ocupada "$porta" || falhar "porta $porta ocupada por um processo que não é desta subida; encerre-o você mesmo (ou apague $ESTADO/portas para escolher outras) e rode de novo"
  done

  rodando=$(compose ps -q --status running db)
  [ -n "$rodando" ] || ! porta_ocupada "$DB_PORT" || falhar "porta $DB_PORT ocupada por um programa que não é o banco desta cópia (ou apague $ESTADO/portas para escolher outras)"
  compose up -d db
  i=0
  until compose exec -T db pg_isready -q -h localhost -U balcao; do
    i=$((i + 1))
    [ $i -lt 60 ] || falhar "o Postgres não ficou pronto (veja: docker compose -p $PROJETO logs db)"
    sleep 1
  done

  (cd api && npm ci --no-audit --no-fund)
  (cd web && npm ci --no-audit --no-fund)
  [ -f api/.env ] || cp api/.env.example api/.env
  (cd api && npx prisma migrate deploy && npm run seed)

  trap parar EXIT # se algo falhar daqui em diante, não deixa meia subida no ar
  trap 'exit 130' INT TERM
  iniciar api api dev
  esperar api no_ar "$API_PORT" /api/health "$CORS_ORIGIN"
  iniciar worker api worker
  esperar worker grep -q 'worker de triagem rodando' "$ESTADO/worker.log"
  iniciar web web dev -- --port "$WEB_PORT"
  esperar web no_ar "$WEB_PORT" /src/config/api.ts "$VITE_API_URL"

  sleep 3 # tempo para o worker fazer a primeira consulta ao banco
  for c in $SERVICOS; do
    vivo "$c" || nao_subiu "$c"
  done
  ! grep -q 'erro no worker' "$ESTADO/worker.log" || nao_subiu worker
  trap - EXIT INT TERM

  echo
  echo "Balcão no ar."
  echo "  API:      http://localhost:$API_PORT (saúde: /api/health)"
  echo "  Front:    http://localhost:$WEB_PORT"
  echo "  Banco:    postgresql://balcao@localhost:$DB_PORT/balcao (projeto Compose $PROJETO)"
  echo "  Anexos:   $UPLOAD_DIR"
  echo "  IA:       $(cd api && node --env-file=.env -p 'process.env.AI_MODE === "openai" ? "openai" : "fake"')"
  echo "  Logs:     $ESTADO/"
  echo "  Hook:     $HOOK"
  echo "  Derrubar: bash scripts/balcao.sh derrubar"
}

derrubar() {
  parar
  identificar # o projeto vem do caminho, nunca de .balcao/: não alcança o banco de outra cópia
  echo "banco: derrubando o projeto Compose $PROJETO (os dados ficam no volume)"
  compose down || falhar "o Docker não derrubou o projeto $PROJETO; o banco pode continuar no ar: rode derrubar de novo"
  if [ -n "$RESTOU" ]; then
    echo "Derrubada incompleta: os processos dos avisos acima continuam vivos."
  else
    echo "Balcão derrubado."
  fi
}

case "${1:-}" in
  subir) subir ;;
  derrubar) derrubar ;;
  *) falhar "uso: bash scripts/balcao.sh subir|derrubar" ;;
esac
