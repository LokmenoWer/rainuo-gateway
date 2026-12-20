#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="${ROOT_DIR}/runtime"
PG_DIR="${RUNTIME_DIR}/postgres"
REDIS_DIR="${RUNTIME_DIR}/redis"
SUB2API_DATA="${RUNTIME_DIR}/sub2api-data"
NEWAPI_DATA="${RUNTIME_DIR}/newapi-data"
PID_DIR="${RUNTIME_DIR}/pids"
LOG_DIR="${RUNTIME_DIR}/logs"

source "$(dirname "${BASH_SOURCE[0]}")/_platform.sh"
rainuo_setup_platform

if [[ ! -f "${RUNTIME_DIR}/.env" ]]; then
  echo "ERROR: Missing ${RUNTIME_DIR}/.env" >&2
  exit 1
fi

set -a
source "${RUNTIME_DIR}/.env"
set +a

mkdir -p "${PG_DIR}" "${REDIS_DIR}" "${SUB2API_DATA}" "${NEWAPI_DATA}" "${PID_DIR}" "${LOG_DIR}"

echo "==> [1/5] Preparing PostgreSQL 16 (${PG_HOST}:${PG_PORT})..."
if [[ ! -f "${PG_DIR}/PG_VERSION" ]]; then
  if [[ "${RAINUO_IS_WINDOWS}" == "1" ]]; then
    # Windows initdb has no en_US.UTF-8 locale and no unix sockets; TCP only.
    initdb -D "${PG_DIR}" --locale=C -E UTF-8 -U postgres --auth=trust >/dev/null
    cat >> "${PG_DIR}/postgresql.conf" <<EOF
listen_addresses = '${PG_HOST}'
port = ${PG_PORT}
max_connections = 200
EOF
  else
    LC_ALL="en_US.UTF-8" initdb -D "${PG_DIR}" --locale=en_US.UTF-8 -E UTF-8 -U postgres --auth=trust >/dev/null
    cat >> "${PG_DIR}/postgresql.conf" <<EOF
listen_addresses = '${PG_HOST}'
port = ${PG_PORT}
unix_socket_directories = '/tmp'
max_connections = 200
EOF
  fi
fi

if ! pg_ctl -D "${PG_DIR}" status >/dev/null 2>&1; then
  if [[ "${RAINUO_IS_WINDOWS}" == "1" ]]; then
    pg_ctl -D "${PG_DIR}" -l "${LOG_DIR}/postgres.log" start >/dev/null
  else
    LC_ALL="en_US.UTF-8" pg_ctl -D "${PG_DIR}" -l "${LOG_DIR}/postgres.log" start >/dev/null
  fi
fi

for _ in {1..20}; do
  if pg_isready -h "${PG_HOST}" -p "${PG_PORT}" -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

psql -h "${PG_HOST}" -p "${PG_PORT}" -U postgres -d postgres -v ON_ERROR_STOP=1 <<SQL >/dev/null
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${PG_USER}') THEN
    CREATE ROLE ${PG_USER} WITH LOGIN SUPERUSER CREATEDB PASSWORD '${PG_PASSWORD}';
  ELSE
    ALTER ROLE ${PG_USER} WITH LOGIN SUPERUSER CREATEDB PASSWORD '${PG_PASSWORD}';
  END IF;
END
\$\$;
SQL

for db in "${SUB2API_DB}" "${NEWAPI_DB}"; do
  EXISTS=$(psql -h "${PG_HOST}" -p "${PG_PORT}" -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'")
  if [[ "${EXISTS}" != "1" ]]; then
    psql -h "${PG_HOST}" -p "${PG_PORT}" -U postgres -d postgres -c "CREATE DATABASE ${db} OWNER ${PG_USER};" >/dev/null
  fi
done
echo "    PostgreSQL ready (databases: ${SUB2API_DB}, ${NEWAPI_DB})"

echo "==> [2/5] Preparing Redis (${REDIS_HOST}:${REDIS_PORT})..."
if ! redis-cli -h "${REDIS_HOST}" -p "${REDIS_PORT}" ping >/dev/null 2>&1; then
  if [[ "${RAINUO_IS_WINDOWS}" == "1" ]]; then
    # Windows Redis builds ignore --daemonize; keep it in the background via nohup.
    # The msys2-linked redis expects native Windows paths for its file arguments.
    nohup redis-server \
      --bind "${REDIS_HOST}" \
      --port "${REDIS_PORT}" \
      --dir "$(cygpath -m "${REDIS_DIR}")" \
      --logfile "$(cygpath -m "${LOG_DIR}/redis.log")" \
      > /dev/null 2>&1 < /dev/null &
    rainuo_record_pid $! "${PID_DIR}/redis.pid"
  else
    redis-server \
      --bind "${REDIS_HOST}" \
      --port "${REDIS_PORT}" \
      --dir "${REDIS_DIR}" \
      --pidfile "${PID_DIR}/redis.pid" \
      --logfile "${LOG_DIR}/redis.log" \
      --daemonize yes
  fi
fi
for _ in {1..20}; do
  if redis-cli -h "${REDIS_HOST}" -p "${REDIS_PORT}" ping >/dev/null 2>&1; then
    break
  fi
  sleep 0.3
done
echo "    Redis ready"

echo "==> [3/5] Starting Local Mock Upstream (127.0.0.1:${MOCK_UPSTREAM_PORT})..."
if ! curl -fsS "http://127.0.0.1:${MOCK_UPSTREAM_PORT}/health" >/dev/null 2>&1; then
  nohup python3 "${RUNTIME_DIR}/mock-upstream.py" > "${LOG_DIR}/mock-upstream.log" 2>&1 < /dev/null &
  rainuo_record_pid $! "${PID_DIR}/mock-upstream.pid"
  for _ in {1..20}; do
    if curl -fsS "http://127.0.0.1:${MOCK_UPSTREAM_PORT}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.3
  done
fi
echo "    Mock Upstream ready at http://127.0.0.1:${MOCK_UPSTREAM_PORT}"

# Sub2API is the internal account pool behind New API: loopback only by default,
# so clients can reach it solely through the gateway on :${NEWAPI_PORT}.
echo "==> [4/5] Starting Sub2API (http://127.0.0.1:${SUB2API_PORT})..."
if ! curl -fsS "http://127.0.0.1:${SUB2API_PORT}/health" >/dev/null 2>&1; then
  (
    cd "${SUB2API_DATA}"
    env \
      TZ="${TZ}" \
      DATA_DIR="${SUB2API_DATA}" \
      AUTO_SETUP=true \
      SERVER_HOST="${SUB2API_BIND_HOST:-127.0.0.1}" \
      SERVER_PORT="${SUB2API_PORT}" \
      SERVER_MODE=release \
      DATABASE_HOST="${PG_HOST}" \
      DATABASE_PORT="${PG_PORT}" \
      DATABASE_USER="${PG_USER}" \
      DATABASE_PASSWORD="${PG_PASSWORD}" \
      DATABASE_DBNAME="${SUB2API_DB}" \
      DATABASE_SSLMODE=disable \
      REDIS_HOST="${REDIS_HOST}" \
      REDIS_PORT="${REDIS_PORT}" \
      REDIS_DB="${SUB2API_REDIS_DB}" \
      ADMIN_EMAIL="${SUB2API_ADMIN_EMAIL}" \
      ADMIN_PASSWORD="${SUB2API_ADMIN_PASSWORD}" \
      JWT_SECRET="${SUB2API_JWT_SECRET}" \
      TOTP_ENCRYPTION_KEY="${SUB2API_TOTP_KEY}" \
      SECURITY_URL_ALLOWLIST_ENABLED=false \
      SECURITY_URL_ALLOWLIST_ALLOW_PRIVATE_HOSTS=true \
      SECURITY_URL_ALLOWLIST_ALLOW_INSECURE_HTTP=true \
      nohup "$(rainuo_pick_bin "${ROOT_DIR}/bin/sub2api")" > "${LOG_DIR}/sub2api.log" 2>&1 < /dev/null &
    rainuo_record_pid $! "${PID_DIR}/sub2api.pid"
  )
  for _ in {1..60}; do
    if curl -fsS "http://127.0.0.1:${SUB2API_PORT}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done
fi
curl -fsS "http://127.0.0.1:${SUB2API_PORT}/health" >/dev/null
echo "    Sub2API ready at http://localhost:${SUB2API_PORT}"

echo "==> [5/5] Starting New API (http://127.0.0.1:${NEWAPI_PORT})..."
if ! curl -fsS "http://127.0.0.1:${NEWAPI_PORT}/api/setup" >/dev/null 2>&1; then
  (
    cd "${NEWAPI_DATA}"
    env \
      TZ="${TZ}" \
      PORT="${NEWAPI_PORT}" \
      SQL_DSN="postgres://${PG_USER}:${PG_PASSWORD}@${PG_HOST}:${PG_PORT}/${NEWAPI_DB}?sslmode=disable" \
      REDIS_CONN_STRING="redis://${REDIS_HOST}:${REDIS_PORT}/${NEWAPI_REDIS_DB}" \
      SESSION_SECRET="${NEWAPI_SESSION_SECRET}" \
      CRYPTO_SECRET="${NEWAPI_CRYPTO_SECRET}" \
      MEMORY_CACHE_ENABLED=true \
      SYNC_FREQUENCY=10 \
      BATCH_UPDATE_ENABLED=false \
      SUB2API_ADMIN_URL="http://127.0.0.1:${SUB2API_PORT}" \
      SUB2API_ADMIN_API_KEY="${SUB2API_ADMIN_API_KEY:-}" \
      nohup "$(rainuo_pick_bin "${ROOT_DIR}/bin/new-api")" > "${LOG_DIR}/newapi.log" 2>&1 < /dev/null &
    rainuo_record_pid $! "${PID_DIR}/newapi.pid"
  )
  for _ in {1..60}; do
    if curl -fsS "http://127.0.0.1:${NEWAPI_PORT}/api/setup" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done
fi

SETUP_JSON=$(curl -fsS "http://127.0.0.1:${NEWAPI_PORT}/api/setup")
IS_SETUP=$(python3 -c "import sys,json; print(json.loads(sys.argv[1]).get('data',{}).get('status', False))" "${SETUP_JSON}")
if [[ "${IS_SETUP}" != "True" ]]; then
  echo "    Initializing New API administrator (${NEWAPI_ADMIN_USERNAME})..."
  INIT_RES=$(curl -fsS -X POST "http://127.0.0.1:${NEWAPI_PORT}/api/setup" \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"${NEWAPI_ADMIN_USERNAME}\",\"password\":\"${NEWAPI_ADMIN_PASSWORD}\",\"confirmPassword\":\"${NEWAPI_ADMIN_PASSWORD}\",\"SelfUseModeEnabled\":false,\"DemoSiteEnabled\":false}")
  echo "    New API setup response: ${INIT_RES}"
fi
echo "    New API ready at http://localhost:${NEWAPI_PORT}"
echo ""
echo "All services are UP!"
