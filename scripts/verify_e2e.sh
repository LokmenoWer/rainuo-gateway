#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CREDS_FILE="${ROOT_DIR}/runtime/credentials.json"

if [[ ! -f "${CREDS_FILE}" ]]; then
  echo "ERROR: ${CREDS_FILE} not found. Run scripts/provision_relay.py first." >&2
  exit 1
fi

# Windows Python cannot read Git Bash style (/c/...) paths; hand it a native one.
CREDS_FILE_PY="${CREDS_FILE}"
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) CREDS_FILE_PY="$(cygpath -w "${CREDS_FILE}")" ;;
esac

NEW_API_URL=$(python3 -c "import json; print(json.load(open(r'${CREDS_FILE_PY}'))['new_api']['console_url'])")
NEW_API_KEY=$(python3 -c "import json; print(json.load(open(r'${CREDS_FILE_PY}'))['new_api']['client_api_key'])")
SUB2API_URL=$(python3 -c "import json; print(json.load(open(r'${CREDS_FILE_PY}'))['sub2api']['console_url'])")
SUB2API_KEY=$(python3 -c "import json; print(json.load(open(r'${CREDS_FILE_PY}'))['sub2api']['openai_bridge_key'])")

echo "============================================================"
echo " 1. Sub2API Upstream Balance Endpoint (/v1/usage)"
echo "============================================================"
curl -fsS "${SUB2API_URL}/v1/usage" \
  -H "Authorization: Bearer ${SUB2API_KEY}" | python3 -m json.tool

echo ""
echo "============================================================"
echo " 2. New API Model Discovery (/v1/models)"
echo "============================================================"
curl -fsS "${NEW_API_URL}/v1/models" \
  -H "Authorization: Bearer ${NEW_API_KEY}" | python3 -m json.tool

echo ""
echo "============================================================"
echo " 3. E2E OpenAI Chat Completions (Non-Streaming)"
echo "    Client -> New API (:3000) -> Sub2API (:8080) -> Upstream (:18080)"
echo "============================================================"
curl -fsS "${NEW_API_URL}/v1/chat/completions" \
  -H "Authorization: Bearer ${NEW_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-5.6-sol",
    "messages": [{"role": "user", "content": "Hello, testing OpenAI non-streaming relay"}]
  }' | python3 -m json.tool

echo ""
echo "============================================================"
echo " 4. E2E OpenAI Chat Completions (SSE Streaming)"
echo "============================================================"
curl -fsSN "${NEW_API_URL}/v1/chat/completions" \
  -H "Authorization: Bearer ${NEW_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-5.6-luna",
    "stream": true,
    "messages": [{"role": "user", "content": "Testing OpenAI streaming relay"}]
  }'
echo ""

echo "============================================================"
echo " 5. E2E OpenAI Responses API (/v1/responses)"
echo "============================================================"
curl -fsS "${NEW_API_URL}/v1/responses" \
  -H "Authorization: Bearer ${NEW_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-5.6-sol",
    "input": "Testing Responses API relay"
  }' | python3 -m json.tool

echo ""
echo "============================================================"
echo " 6. E2E Anthropic Claude Messages API (/v1/messages, Non-Streaming)"
echo "    Client -> New API (:3000) -> Sub2API (:8080) -> Upstream (:18080)"
echo "============================================================"
curl -fsS "${NEW_API_URL}/v1/messages" \
  -H "x-api-key: ${NEW_API_KEY}" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5-20250929",
    "max_tokens": 256,
    "messages": [{"role": "user", "content": "Hello, testing Claude native protocol relay"}]
  }' | python3 -m json.tool

echo ""
echo "============================================================"
echo " 7. E2E Anthropic Claude Messages API (/v1/messages, SSE Streaming)"
echo "============================================================"
curl -fsSN "${NEW_API_URL}/v1/messages" \
  -H "x-api-key: ${NEW_API_KEY}" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4-5-20250929",
    "max_tokens": 256,
    "stream": true,
    "messages": [{"role": "user", "content": "测试 Claude 流式协议中转"}]
  }'
echo ""
echo "============================================================"
echo " ALL END-TO-END RELAY CHECKS PASSED!"
echo "============================================================"
