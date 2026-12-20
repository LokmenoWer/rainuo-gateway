#!/usr/bin/env python3
"""
Prepares Sub2API & New API for the 2 real OpenAI Codex OAuth accounts:
1. Registers a local outbound HTTP proxy in Sub2API (configurable via OUTBOUND_PROXY_HOST, OUTBOUND_PROXY_PORT, OUTBOUND_PROXY_NAME).
2. Removes demo-openai-upstream so openai-pool is a pure Codex OAuth pool.
3. Configures all Codex models & pricing in New API's Sub2API-OpenAI号池 channel.
"""
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import newapi_login  # noqa: E402

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, "runtime", ".env")
CREDS_PATH = os.path.join(ROOT_DIR, "runtime", "credentials.json")

CODEX_MODELS = [
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-reserve",
    "codex-auto-review",
]


def load_env(path):
    env = {}
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k] = v
    return env


def http_json(url, method="GET", data=None, headers=None, opener=None):
    h = {"Content-Type": "application/json", "User-Agent": "rainuo-codex-prep/1.0"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    fn = opener.open if opener else urllib.request.urlopen
    try:
        with fn(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} on {method} {url}: {raw}") from e


def main():
    env = load_env(ENV_PATH)
    s2a_base = f"http://127.0.0.1:{env['SUB2API_PORT']}"
    na_base = f"http://127.0.0.1:{env['NEWAPI_PORT']}"

    # 1. Login Sub2API
    _, login = http_json(
        f"{s2a_base}/api/v1/auth/login",
        "POST",
        {"email": env["SUB2API_ADMIN_EMAIL"], "password": env["SUB2API_ADMIN_PASSWORD"]},
    )
    s2a_headers = {"Authorization": f"Bearer {login['data']['access_token']}"}

    # 2. Ensure local outbound HTTP proxy exists in Sub2API
    proxy_host = env.get("OUTBOUND_PROXY_HOST", "127.0.0.1")
    proxy_port = int(env.get("OUTBOUND_PROXY_PORT", "7897"))
    proxy_name = env.get("OUTBOUND_PROXY_NAME", "Local-Outbound-Proxy")
    _, proxies_res = http_json(f"{s2a_base}/api/v1/admin/proxies?page=1&page_size=100", "GET", headers=s2a_headers)
    p_data = proxies_res["data"]
    p_items = p_data["items"] if isinstance(p_data, dict) and "items" in p_data else (p_data or [])
    proxy_id = None
    for p in p_items:
        if p.get("host") == proxy_host and int(p.get("port", 0)) == proxy_port:
            proxy_id = p["id"]
            break
    if proxy_id is None:
        _, created_p = http_json(
            f"{s2a_base}/api/v1/admin/proxies",
            "POST",
            {
                "name": proxy_name,
                "protocol": "http",
                "host": proxy_host,
                "port": proxy_port,
                "fallback_mode": "none",
            },
            headers=s2a_headers,
        )
        proxy_id = created_p["data"]["id"]
        print(f"==> Created Sub2API outbound proxy {proxy_name} ({proxy_host}:{proxy_port}, id={proxy_id})")
    else:
        print(f"==> Found Sub2API outbound proxy {proxy_name} ({proxy_host}:{proxy_port}, id={proxy_id})")

    # 3. Remove demo-openai-upstream so openai-pool is pure OAuth (no mixed channel conflict)
    _, acc_res = http_json(f"{s2a_base}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=s2a_headers)
    acc_items = acc_res["data"]["items"] if isinstance(acc_res["data"], dict) and "items" in acc_res["data"] else acc_res["data"]
    for a in acc_items:
        if a["name"] == "demo-openai-upstream":
            http_json(f"{s2a_base}/api/v1/admin/accounts/{a['id']}", "DELETE", headers=s2a_headers)
            print(f"==> Removed mock account demo-openai-upstream (id={a['id']}) from openai-pool")

    _, groups_res = http_json(f"{s2a_base}/api/v1/admin/groups/all", "GET", headers=s2a_headers)
    openai_group_id = next(g["id"] for g in groups_res["data"] if g["name"] == "openai-pool")

    # 4. Update New API channel & pricing for all Codex models
    na_headers, opener = newapi_login(env, na_base)

    _, ch_list = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    for ch in ch_list["data"]["items"]:
        if ch["name"] == "Sub2API-OpenAI号池":
            models_str = ",".join(CODEX_MODELS)
            if ch.get("models") != models_str:
                # Re-fetch Sub2API key from credentials.json so we don't overwrite masked key
                creds = json.load(open(CREDS_PATH, "r", encoding="utf-8"))
                ch_payload = dict(ch)
                ch_payload["models"] = models_str
                ch_payload["key"] = creds["sub2api"]["openai_bridge_key"]
                http_json(f"{na_base}/api/channel/", "PUT", ch_payload, headers=na_headers, opener=opener)
                print(f"==> Updated New API channel Sub2API-OpenAI号池 models: {models_str}")

    _, mp_res = http_json(f"{na_base}/api/option/model_pricing", "GET", headers=na_headers, opener=opener)
    mp_data = mp_res["data"]
    existing_mp = {e["model_name"]: e for e in mp_data.get("entries", [])}
    changes = []
    for m in CODEX_MODELS:
        if m not in existing_mp:
            is_mini = "mini" in m or "spark" in m or "review" in m
            changes.append(
                {
                    "model_name": m,
                    "expected_version": mp_data["empty_version"],
                    "pricing": {
                        "ModelRatio": 0.15 if is_mini else 1.25,
                        "CompletionRatio": 4.0,
                        "CacheRatio": 0.25,
                    },
                }
            )
    if changes:
        _, patch_res = http_json(
            f"{na_base}/api/option/model_pricing",
            "PATCH",
            {"changes": changes},
            headers=na_headers,
            opener=opener,
        )
        print(f"==> Configured New API pricing for {len(changes)} Codex models: {patch_res.get('success')}")

    # Save proxy_id & openai_group_id into credentials.json
    creds = json.load(open(CREDS_PATH, "r", encoding="utf-8"))
    creds["sub2api"]["proxy_id"] = proxy_id
    creds["sub2api"]["openai_group_id"] = openai_group_id
    with open(CREDS_PATH, "w", encoding="utf-8") as f:
        json.dump(creds, f, ensure_ascii=False, indent=2)
    print(f"==> Codex pool ready (proxy_id={proxy_id}, openai_group_id={openai_group_id})")


if __name__ == "__main__":
    main()
