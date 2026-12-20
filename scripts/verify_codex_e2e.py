#!/usr/bin/env python3
"""
Full end-to-end verification of:
  Client -> New API (:3000 Gateway) -> Sub2API (:8080 Account Pool) -> Real OpenAI Codex Accounts (IDs 3 & 4)
Tests:
  1. Model discovery (/v1/models)
  2. OpenAI Chat Completions non-streaming (gpt-6.1-sol)
  3. OpenAI Chat Completions SSE streaming (gpt-6-luna)
  4. OpenAI Responses API (/v1/responses, gpt-6.1-sol)
  5. Concurrent multi-account pool scheduling across both Codex accounts + Sub2API & New API usage/billing audit
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import newapi_login  # noqa: E402

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, "runtime", ".env")
CREDS_PATH = os.path.join(ROOT_DIR, "runtime", "credentials.json")


def load_env():
    env = {}
    with open(ENV_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k] = v
    return env


def http_req(url, method="GET", data=None, headers=None, opener=None, timeout=120):
    h = {"Content-Type": "application/json", "User-Agent": "rainuo-e2e/1.0"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    fn = opener.open if opener else urllib.request.urlopen
    try:
        with fn(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} on {method} {url}: {raw}") from e


def main():
    env = load_env()
    creds = json.load(open(CREDS_PATH, "r", encoding="utf-8"))
    na_url = creds["new_api"]["console_url"]
    na_key = creds["new_api"]["client_api_key"]
    s2a_url = creds["sub2api"]["console_url"]
    client_headers = {"Authorization": f"Bearer {na_key}"}

    print("=================================================================")
    print(" [1/5] New API Gateway /v1/models")
    print("=================================================================")
    _, raw = http_req(f"{na_url}/v1/models", headers=client_headers)
    models = [m["id"] for m in json.loads(raw)["data"]]
    print(f"Total exposed models ({len(models)}): {models}")

    print("\n=================================================================")
    print(" [2/5] OpenAI Chat Completions (Non-Streaming, gpt-6.1-sol)")
    print("=================================================================")
    _, raw = http_req(
        f"{na_url}/v1/chat/completions",
        "POST",
        {
            "model": "gpt-6.1-sol",
            "messages": [
                {
                    "role": "user",
                    "content": "Reply in one short sentence: confirm you are responding live through the relay gateway.",
                }
            ],
        },
        headers=client_headers,
    )
    chat_res = json.loads(raw)
    print("Model:", chat_res.get("model"))
    print("Reply:", chat_res["choices"][0]["message"]["content"])
    print("Usage:", chat_res.get("usage"))

    print("\n=================================================================")
    print(" [3/5] OpenAI Chat Completions (SSE Streaming, gpt-6-luna)")
    print("=================================================================")
    _, sse_raw = http_req(
        f"{na_url}/v1/chat/completions",
        "POST",
        {
            "model": "gpt-6-luna",
            "stream": True,
            "messages": [{"role": "user", "content": "Count 1, 2, 3 in one short line."}],
        },
        headers=client_headers,
    )
    chunks = []
    for line in sse_raw.splitlines():
        if line.startswith("data: ") and line != "data: [DONE]":
            obj = json.loads(line[6:])
            delta = (obj.get("choices") or [{}])[0].get("delta", {}).get("content")
            if delta:
                chunks.append(delta)
    print("Streamed text:", "".join(chunks))

    print("\n=================================================================")
    print(" [4/5] OpenAI Responses API (/v1/responses, gpt-6.1-sol)")
    print("=================================================================")
    _, resp_raw = http_req(
        f"{na_url}/v1/responses",
        "POST",
        {
            "model": "gpt-6.1-sol",
            "input": "Give a 5-word greeting from the OpenAI Responses API.",
        },
        headers=client_headers,
    )
    resp_obj = json.loads(resp_raw)
    out_texts = []
    for item in resp_obj.get("output", []):
        for c in item.get("content", []):
            if c.get("text"):
                out_texts.append(c["text"])
    print("Responses ID:", resp_obj.get("id"), "Status:", resp_obj.get("status"))
    print("Responses Output:", " ".join(out_texts))
    print("Responses Usage:", resp_obj.get("usage"))

    print("\n=================================================================")
    print(" [5/5] Concurrent Multi-Account Pool Scheduling & Billing Audit")
    print("=================================================================")

    def send_concurrent_req(idx):
        nonce = uuid.uuid4().hex[:8]
        _, r = http_req(
            f"{na_url}/v1/chat/completions",
            "POST",
            {
                "model": "gpt-6-luna",
                "user": f"pool-worker-{idx}-{nonce}",
                "messages": [
                    {
                        "role": "user",
                        "content": f"Worker {idx} ({nonce}): write 2 short sentences about distributed load balancing.",
                    }
                ],
            },
            headers=client_headers,
        )
        return idx, json.loads(r)["choices"][0]["message"]["content"][:60]

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(send_concurrent_req, range(6)))
    for idx, snippet in results:
        print(f"  [Worker {idx}] OK -> {snippet}...")

    # Audit Sub2API usage logs
    _, s2a_login = http_req(
        f"{s2a_url}/api/v1/auth/login",
        "POST",
        {"email": env["SUB2API_ADMIN_EMAIL"], "password": env["SUB2API_ADMIN_PASSWORD"]},
    )
    s2a_token = json.loads(s2a_login)["data"]["access_token"]
    _, usage_raw = http_req(
        f"{s2a_url}/api/v1/admin/usage?page=1&page_size=12",
        headers={"Authorization": f"Bearer {s2a_token}"},
    )
    usage_data = json.loads(usage_raw)["data"]
    usage_items = usage_data["items"] if isinstance(usage_data, dict) and "items" in usage_data else usage_data
    print("\nSub2API Pool Dispatch Logs (most recent):")
    seen_accounts = set()
    for u in usage_items[:10]:
        acc_info = u.get("account") or {}
        acc_name = acc_info.get("name") or u.get("account_name") or f"account_id={u.get('account_id')}"
        seen_accounts.add(acc_name)
        print(
            f"  - model={u.get('model')} | account={acc_name} (id={u.get('account_id')}) "
            f"| tokens={u.get('input_tokens')}+{u.get('output_tokens')} | cost=${u.get('actual_cost', u.get('cost'))}"
        )
    print("Distinct upstream Codex accounts scheduled:", sorted(seen_accounts))

    # Audit New API logs & sync channel balance (reuses cached/refreshable CLI session)
    na_admin_h, op = newapi_login(env, na_url)
    _, bal_raw = http_req(f"{na_url}/api/channel/update_balance/1", headers=na_admin_h, opener=op)
    print("\nNew API synced Sub2API channel remaining balance ($USD):", json.loads(bal_raw).get("balance"))

    _, logs_raw = http_req(f"{na_url}/api/log/?p=1&page_size=10", headers=na_admin_h, opener=op)
    log_items = json.loads(logs_raw)["data"]["items"]
    print("New API Gateway Consume Logs:")
    for lg in log_items[:8]:
        if lg.get("type") == 2:
            print(
                f"  - channel_id={lg.get('channel')} ({lg.get('channel_name')}) | model={lg.get('model_name')} "
                f"| prompt={lg.get('prompt_tokens')} completion={lg.get('completion_tokens')} | quota={lg.get('quota')}"
            )


if __name__ == "__main__":
    main()
