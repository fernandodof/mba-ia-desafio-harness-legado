#!/usr/bin/env bash
# Sobe e derruba o Balcão desta cópia: bash scripts/balcao.sh subir|derrubar
# Roda no Bash 3.2 (macOS) e no Linux. Estado desta cópia (PIDs e logs) em .balcao/.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT=$(pwd -P)
ESTADO="$ROOT/.balcao"
API_PORT=4000
WEB_PORT=5173
DB_PORT=5432
SERVICOS="api worker web"

falhar() {
  echo "ERRO: $*" >&2
  exit 1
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

# http_ok <porta> <caminho>. Testa IPv4 e IPv6: no Linux o Vite pode escutar só em ::1 e o fetch de "localhost" ir só em 127.0.0.1.
http_ok() {
  node -e '
    const [porta, caminho] = process.argv.slice(1)
    const pedir = (host) => fetch(`http://${host}:${porta}${caminho}`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok || Promise.reject())
    Promise.any(["127.0.0.1", "[::1]"].map(pedir)).then(() => process.exit(0), () => process.exit(1))' "$1" "$2"
}

# O grupo $1 ainda é desta cópia? Protege contra PID reaproveitado por outro programa.
grupo_desta_copia() {
  ps -A -ww -o pgid= -o command= | G="$1" R="$ROOT/" awk '$1 == ENVIRON["G"] && index($0, ENVIRON["R"]) { achou = 1 } END { exit !achou }'
}

# Encerra o grupo de processos (npm e filhos) de cada serviço que a subida iniciou. Nunca por porta.
# Grupo vivo que não é reconhecido fica como está, com o arquivo de PID, e marca RESTOU.
# shortcut: um "subir" seguinte sobrescreve esse arquivo; guardar à parte se o aviso não bastar.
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

# iniciar <serviço> <pasta> <script npm>: em segundo plano, num grupo de processos próprio.
iniciar() {
  set -m
  nohup bash -c 'cd "$1" && npm run "$2"; exit $?' balcao "$ROOT/$2" "$3" >"$ESTADO/$1.log" 2>&1 </dev/null &
  echo $! >"$ESTADO/$1.pid"
  set +m
}

vivo() {
  kill -0 "$(cat "$ESTADO/$1.pid")" 2>/dev/null
}

nao_subiu() {
  echo "--- fim de $ESTADO/$1.log ---" >&2
  tail -n 20 "$ESTADO/$1.log" >&2
  falhar "$1 não subiu"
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
  unset DATABASE_URL UPLOAD_DIR AI_MODE JWT_SECRET OPENAI_API_KEY TRIAGE_INTERVAL_MS NODE_ENV
  for c in docker node npm ps; do
    command -v "$c" >/dev/null || falhar "falta o comando $c"
  done
  mkdir -p "$ESTADO"

  parar # antes do npm ci, que apaga o node_modules de quem estiver rodando
  for porta in $API_PORT $WEB_PORT; do
    ! porta_ocupada "$porta" || falhar "porta $porta ocupada por um processo que não é desta subida; encerre-o você mesmo e rode de novo"
  done

  rodando=$(docker compose ps -q --status running db)
  if [ -z "$rodando" ]; then
    ! porta_ocupada "$DB_PORT" || falhar "porta $DB_PORT ocupada por um programa que não é o banco desta cópia"
    : >"$ESTADO/banco-iniciado"
  fi
  docker compose up -d db
  i=0
  until docker compose exec -T db pg_isready -q -h localhost -U balcao; do
    i=$((i + 1))
    [ $i -lt 60 ] || falhar "o Postgres não ficou pronto (veja: docker compose logs db)"
    sleep 1
  done

  (cd api && npm ci --no-audit --no-fund)
  (cd web && npm ci --no-audit --no-fund)
  [ -f api/.env ] || cp api/.env.example api/.env
  (cd api && npx prisma migrate deploy && npm run seed)

  trap parar EXIT # se algo falhar daqui em diante, não deixa meia subida no ar
  trap 'exit 130' INT TERM
  export PORT=$API_PORT
  iniciar api api dev
  esperar api http_ok "$API_PORT" /api/health
  iniciar worker api worker
  esperar worker grep -q 'worker de triagem rodando' "$ESTADO/worker.log"
  iniciar web web dev
  esperar web http_ok "$WEB_PORT" /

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
  (cd api && node --env-file=.env -e '
    const banco = new URL(process.env.DATABASE_URL)
    banco.password = ""
    console.log("  Banco:    " + banco.href)
    console.log("  Anexos:   " + require("path").resolve(process.env.UPLOAD_DIR || "/tmp/balcao/uploads"))
    console.log("  IA:       " + (process.env.AI_MODE === "openai" ? "openai" : "fake"))')
  echo "  Logs:     $ESTADO/"
  echo "  Derrubar: bash scripts/balcao.sh derrubar"
}

derrubar() {
  parar
  if [ -f "$ESTADO/banco-iniciado" ]; then
    docker compose down # sem -v: os dados ficam no volume
    rm -f "$ESTADO/banco-iniciado"
  else
    echo "banco: esta subida não o iniciou; nada a fazer"
  fi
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
