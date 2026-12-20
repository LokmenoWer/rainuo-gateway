#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="${ROOT_DIR}/runtime"
PG_DIR="${RUNTIME_DIR}/postgres"
PID_DIR="${RUNTIME_DIR}/pids"

source "$(dirname "${BASH_SOURCE[0]}")/_platform.sh"
rainuo_setup_platform

if [[ -f "${RUNTIME_DIR}/.env" ]]; then
  set -a
  source "${RUNTIME_DIR}/.env"
  set +a
fi

stop_pid_file() {
  local name="$1"
  local file="${PID_DIR}/${name}.pid"
  if [[ -f "${file}" ]]; then
    local pid
    pid="$(cat "${file}" 2>/dev/null || true)"
    if [[ -n "${pid}" ]]; then
      if [[ "${RAINUO_IS_WINDOWS}" == "1" ]]; then
        # Pid files hold real Windows PIDs; taskkill terminates the native process tree.
        if taskkill /F /T /PID "${pid}" >/dev/null 2>&1; then
          echo "Stopping ${name} (PID ${pid})..."
        fi
      elif kill -0 "${pid}" 2>/dev/null; then
        echo "Stopping ${name} (PID ${pid})..."
        kill "${pid}" 2>/dev/null || true
        for _ in {1..20}; do
          kill -0 "${pid}" 2>/dev/null || break
          sleep 0.3
        done
        kill -9 "${pid}" 2>/dev/null || true
      fi
    fi
    rm -f "${file}"
  fi
}

stop_pid_file "newapi"
stop_pid_file "sub2api"
stop_pid_file "mock-upstream"

if redis-cli -h "${REDIS_HOST:-127.0.0.1}" -p "${REDIS_PORT:-6379}" ping >/dev/null 2>&1; then
  echo "Stopping Redis..."
  redis-cli -h "${REDIS_HOST:-127.0.0.1}" -p "${REDIS_PORT:-6379}" shutdown || true
fi

if [[ -f "${PG_DIR}/PG_VERSION" ]] && pg_ctl -D "${PG_DIR}" status >/dev/null 2>&1; then
  echo "Stopping PostgreSQL..."
  pg_ctl -D "${PG_DIR}" stop -m fast >/dev/null || true
fi

echo "All services stopped."
