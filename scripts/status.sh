#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="${ROOT_DIR}/runtime"
PG_DIR="${RUNTIME_DIR}/postgres"

source "$(dirname "${BASH_SOURCE[0]}")/_platform.sh"
rainuo_setup_platform

set -a
source "${RUNTIME_DIR}/.env"
set +a

printf "%-18s %-28s %s\n" "SERVICE" "ENDPOINT" "STATUS"
printf "%-18s %-28s %s\n" "-------" "--------" "------"

if pg_isready -h "${PG_HOST}" -p "${PG_PORT}" >/dev/null 2>&1; then
  printf "%-18s %-28s %s\n" "PostgreSQL 16" "${PG_HOST}:${PG_PORT}" "UP"
else
  printf "%-18s %-28s %s\n" "PostgreSQL 16" "${PG_HOST}:${PG_PORT}" "DOWN"
fi

if redis-cli -h "${REDIS_HOST}" -p "${REDIS_PORT}" ping >/dev/null 2>&1; then
  printf "%-18s %-28s %s\n" "Redis 8" "${REDIS_HOST}:${REDIS_PORT}" "UP"
else
  printf "%-18s %-28s %s\n" "Redis 8" "${REDIS_HOST}:${REDIS_PORT}" "DOWN"
fi

if curl -fsS "http://127.0.0.1:${MOCK_UPSTREAM_PORT}/health" >/dev/null 2>&1; then
  printf "%-18s %-28s %s\n" "Mock Upstream" "http://127.0.0.1:${MOCK_UPSTREAM_PORT}" "UP"
else
  printf "%-18s %-28s %s\n" "Mock Upstream" "http://127.0.0.1:${MOCK_UPSTREAM_PORT}" "DOWN"
fi

if curl -fsS "http://127.0.0.1:${SUB2API_PORT}/health" >/dev/null 2>&1; then
  printf "%-18s %-28s %s\n" "Sub2API" "http://localhost:${SUB2API_PORT}" "UP"
else
  printf "%-18s %-28s %s\n" "Sub2API" "http://localhost:${SUB2API_PORT}" "DOWN"
fi

if curl -fsS "http://127.0.0.1:${NEWAPI_PORT}/api/setup" >/dev/null 2>&1; then
  printf "%-18s %-28s %s\n" "New API" "http://localhost:${NEWAPI_PORT}" "UP"
else
  printf "%-18s %-28s %s\n" "New API" "http://localhost:${NEWAPI_PORT}" "DOWN"
fi
