#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$(dirname "${BASH_SOURCE[0]}")/_platform.sh"
rainuo_setup_platform
VERSION="${RAINUO_VERSION:-}"
if [[ -z "${VERSION}" && -f "${ROOT_DIR}/new-api/VERSION" ]]; then
  VERSION="$(sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "${ROOT_DIR}/new-api/VERSION" | tr -d '\r\n')"
fi
if [[ -z "${VERSION}" && -f "${ROOT_DIR}/new-api/.upstream-sync.json" ]]; then
  VERSION="$(python3 -c '
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
ref = str(data.get("watermarks", {}).get("core", {}).get("ref", "")).strip()
if ref.startswith("v"):
    print(f"{ref}+rainuo")
' "${ROOT_DIR}/new-api/.upstream-sync.json" || true)"
fi
if [[ -z "${VERSION}" ]]; then
  VERSION="v1.0.0+rainuo"
fi

echo "==> [1/3] Building Rainuo frontend bundle (${VERSION})..."
cd "${ROOT_DIR}/new-api/web"
bun install --frozen-lockfile
DISABLE_ESLINT_PLUGIN='true' VITE_REACT_APP_VERSION="${VERSION}" bun run build

echo "==> [2/3] Compiling Rainuo gateway binary..."
mkdir -p "${ROOT_DIR}/bin"
cd "${ROOT_DIR}/new-api"
GOWORK=off go build \
  -ldflags "-s -w -X 'github.com/QuantumNous/new-api/common.Version=${VERSION}'" \
  -o "${ROOT_DIR}/bin/new-api" .

echo "==> [3/3] Built ${ROOT_DIR}/bin/new-api (${VERSION})"
