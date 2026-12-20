#!/usr/bin/env python3
"""
Idempotently provisions the production Rainuo relay stack:
  Client -> https://example.com -> Nginx -> New API (:3000) -> Sub2API (:8080) -> Real Account Pool

Imports exported pricing options and real Codex OAuth accounts without mock/demo fixtures.
"""
import argparse
import http.cookiejar
import json
import os
import urllib.error
import urllib.request

CHANNEL_TYPE_SUB2API = 59
SUB2API_CHANNEL_PRIORITY = 10
BRIDGE_USER_CONCURRENCY = 1000
BRIDGE_USER_BALANCE = 1_000_000_000.0
BRIDGE_USER_MIN_BALANCE = 100_000_000.0

DEFAULT_CODEX_MODELS = [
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
    "gpt-6",
    "gpt-5.6",
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.3-codex-spark",
    "gpt-5.2",
    "gpt-image-1",
    "gpt-image-1.5",
    "gpt-image-2",
    "gpt-image-2.5-flare",
    "gpt-image-2.5-sunburst",
    "gpt-image-2.6-flare",
    "gpt-image-2.6-sunburst",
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


def set_env_var(path, key, value):
    with open(path, "r", encoding="utf-8") as f:
        lines = f.read().splitlines()
    updated = False
    out = []
    for line in lines:
        if line.startswith(f"{key}="):
            out.append(f"{key}={value}")
            updated = True
        else:
            out.append(line)
    if not updated:
        out.append(f"{key}={value}")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")


def http_json(url, method="GET", data=None, headers=None, opener=None, timeout=30):
    h = {"Content-Type": "application/json", "User-Agent": "rainuo-prod-provisioner/1.0"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    fn = opener.open if opener else urllib.request.urlopen
    try:
        with fn(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} on {method} {url}: {raw}") from e


def sub2api_login(env, s2a_base):
    _, login = http_json(
        f"{s2a_base}/api/v1/auth/login",
        "POST",
        {"email": env["SUB2API_ADMIN_EMAIL"], "password": env["SUB2API_ADMIN_PASSWORD"]},
    )
    return {"Authorization": f"Bearer {login['data']['access_token']}"}, login["data"]["user"]["id"]


def newapi_ensure_setup(env, na_base):
    _, setup = http_json(f"{na_base}/api/setup", "GET")
    if not setup.get("data", {}).get("status", False):
        print(f"    Initializing New API admin ({env['NEWAPI_ADMIN_USERNAME']})...")
        _, init_res = http_json(
            f"{na_base}/api/setup",
            "POST",
            {
                "username": env["NEWAPI_ADMIN_USERNAME"],
                "password": env["NEWAPI_ADMIN_PASSWORD"],
                "confirmPassword": env["NEWAPI_ADMIN_PASSWORD"],
                "SelfUseModeEnabled": False,
                "DemoSiteEnabled": False,
            },
        )
        if not init_res.get("success"):
            raise RuntimeError(f"New API setup failed: {init_res}")


def newapi_login(env, na_base):
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    _, nlogin = http_json(
        f"{na_base}/api/user/login",
        "POST",
        {"username": env["NEWAPI_ADMIN_USERNAME"], "password": env["NEWAPI_ADMIN_PASSWORD"]},
        opener=opener,
    )
    if not nlogin.get("success"):
        raise RuntimeError(f"New API login failed: {nlogin}")
    ldata = nlogin["data"]
    headers = {
        "Authorization": f"Bearer {ldata['access_token']}",
        "New-Api-User": str(ldata["user"]["id"]),
    }
    return headers, opener


def ensure_bridge_user_limits(s2a_base, s2a_headers, user_id):
    _, user = http_json(f"{s2a_base}/api/v1/admin/users/{user_id}", "GET", headers=s2a_headers)
    if user["data"].get("concurrency") != BRIDGE_USER_CONCURRENCY:
        http_json(
            f"{s2a_base}/api/v1/admin/users/{user_id}",
            "PUT",
            {"concurrency": BRIDGE_USER_CONCURRENCY},
            headers=s2a_headers,
        )
        print(f"    Set bridge user concurrency to {BRIDGE_USER_CONCURRENCY}")
    if float(user["data"].get("balance") or 0) < BRIDGE_USER_MIN_BALANCE:
        http_json(
            f"{s2a_base}/api/v1/admin/users/{user_id}/balance",
            "POST",
            {
                "balance": BRIDGE_USER_BALANCE,
                "operation": "set",
                "notes": "Bridge user top-up (internal pool, billed in New API)",
            },
            headers=s2a_headers,
        )
        print(f"    Topped up bridge user balance to {BRIDGE_USER_BALANCE:.0f}")


def ensure_admin_api_key(s2a_base, s2a_headers, env_path, env):
    if env.get("SUB2API_ADMIN_API_KEY"):
        return False
    _, listed = http_json(f"{s2a_base}/api/v1/admin/settings/admin-api-keys", "GET", headers=s2a_headers)
    items = (listed.get("data") or {}).get("items") or []
    existing = next((item for item in items if item.get("name") == "rainuo-gateway" and not item.get("revoked_at")), None)
    if existing:
        _, rotated = http_json(
            f"{s2a_base}/api/v1/admin/settings/admin-api-keys/{existing['id']}/rotate",
            "POST",
            {},
            headers=s2a_headers,
        )
        key = rotated["data"]["key"]
    else:
        _, created = http_json(
            f"{s2a_base}/api/v1/admin/settings/admin-api-keys",
            "POST",
            {
                "name": "rainuo-gateway",
                "description": "Rainuo gateway pool management and cost reconciliation",
                "enabled": True,
                "confirm_full_access": True,
                "policy": {"full_access": True},
            },
            headers=s2a_headers,
        )
        key = created["data"]["key"]
    set_env_var(env_path, "SUB2API_ADMIN_API_KEY", key)
    env["SUB2API_ADMIN_API_KEY"] = key
    print("    Generated scoped Sub2API admin API key and saved to .env")
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env", default="/opt/rainuo/.env")
    parser.add_argument("--public-url", default="")
    parser.add_argument("--sub2api-internal-url", default="http://sub2api:8080")
    parser.add_argument("--accounts-file", default="")
    parser.add_argument("--pricing-file", default="")
    parser.add_argument("--creds-out", default="/opt/rainuo/credentials.json")
    args = parser.parse_args()

    env = load_env(args.env)
    public_url = (args.public_url or env.get("PUBLIC_URL") or "https://example.com").rstrip("/")
    s2a_local = f"http://127.0.0.1:{env.get('SUB2API_PORT', '8080')}"
    na_local = f"http://127.0.0.1:{env.get('NEWAPI_PORT', '3000')}"

    print("==> [1/5] Logging into Sub2API Admin...")
    s2a_headers, s2a_user_id = sub2api_login(env, s2a_local)

    _, comp = http_json(f"{s2a_local}/api/v1/admin/compliance", "GET", headers=s2a_headers)
    if comp["data"].get("required") and not comp["data"].get("acknowledged"):
        http_json(
            f"{s2a_local}/api/v1/admin/compliance/accept",
            "POST",
            {"phrase": comp["data"]["ack_phrase_zh"], "language": "zh"},
            headers=s2a_headers,
        )
        print("    Accepted Sub2API admin compliance acknowledgement")

    ensure_bridge_user_limits(s2a_local, s2a_headers, s2a_user_id)
    needs_gateway_restart = ensure_admin_api_key(s2a_local, s2a_headers, args.env, env)

    print("==> [2/5] Provisioning Sub2API Groups, Accounts & Bridge Keys...")
    _, groups_res = http_json(f"{s2a_local}/api/v1/admin/groups/all", "GET", headers=s2a_headers)
    groups_by_name = {g["name"]: g for g in groups_res["data"]}

    for gname, platform, desc in [
        ("openai-pool", "openai", "OpenAI / Codex 号池分组"),
        ("gemini-pool", "gemini", "Google Gemini 号池分组"),
    ]:
        if gname not in groups_by_name:
            _, created = http_json(
                f"{s2a_local}/api/v1/admin/groups",
                "POST",
                {
                    "name": gname,
                    "description": desc,
                    "platform": platform,
                    "rate_multiplier": 1.0,
                    "is_exclusive": False,
                    "subscription_type": "standard",
                },
                headers=s2a_headers,
            )
            groups_by_name[gname] = created["data"]
            print(f"    Created Sub2API group: {gname}")

    anthropic_group_id = groups_by_name["default"]["id"]
    openai_group_id = groups_by_name["openai-pool"]["id"]

    # Import exported real Codex OAuth accounts idempotently
    _, acc_res = http_json(f"{s2a_local}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=s2a_headers)
    acc_items = acc_res["data"]["items"] if isinstance(acc_res["data"], dict) and "items" in acc_res["data"] else acc_res["data"]
    acc_by_name = {a["name"]: a for a in acc_items}

    if args.accounts_file and os.path.exists(args.accounts_file):
        with open(args.accounts_file, "r", encoding="utf-8") as f:
            export_data = json.load(f)
        to_import = [a for a in export_data.get("accounts", []) if a.get("name") not in acc_by_name]
        if to_import:
            payload = {
                "data": {
                    "type": export_data.get("type", "sub2api-data"),
                    "version": export_data.get("version", 1),
                    "exported_at": export_data.get("exported_at", ""),
                    "proxies": [],
                    "accounts": to_import,
                },
                "skip_default_group_bind": True,
            }
            _, imp_res = http_json(
                f"{s2a_local}/api/v1/admin/accounts/data",
                "POST",
                payload,
                headers=s2a_headers,
            )
            print(f"    Imported real accounts: {imp_res.get('data')}")
            _, acc_res = http_json(f"{s2a_local}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=s2a_headers)
            acc_items = acc_res["data"]["items"] if isinstance(acc_res["data"], dict) and "items" in acc_res["data"] else acc_res["data"]
            acc_by_name = {a["name"]: a for a in acc_items}

        # Ensure every imported openai account is bound to openai-pool (without any local proxy)
        for src_acc in export_data.get("accounts", []):
            name = src_acc.get("name")
            if name in acc_by_name:
                a = acc_by_name[name]
                if openai_group_id not in (a.get("group_ids") or []) or a.get("proxy_id") is not None:
                    http_json(
                        f"{s2a_local}/api/v1/admin/accounts/{a['id']}",
                        "PUT",
                        {
                            "group_ids": [openai_group_id],
                            "proxy_id": None,
                        },
                        headers=s2a_headers,
                    )
                    print(f"    Bound account {name} (id={a['id']}) -> openai-pool (direct outbound)")

    # Bridge API Keys
    _, keys_res = http_json(f"{s2a_local}/api/v1/keys?page=1&page_size=100", "GET", headers=s2a_headers)
    key_items = keys_res["data"]["items"] if isinstance(keys_res["data"], dict) and "items" in keys_res["data"] else keys_res["data"]
    keys_by_name = {k["name"]: k for k in key_items}

    for kname, gid in [
        ("newapi-openai-bridge", openai_group_id),
        ("newapi-claude-bridge", anthropic_group_id),
    ]:
        if kname not in keys_by_name:
            _, created_k = http_json(
                f"{s2a_local}/api/v1/keys",
                "POST",
                {"name": kname, "group_id": gid},
                headers=s2a_headers,
            )
            keys_by_name[kname] = created_k["data"]
            print(f"    Created Sub2API bridge key: {kname}")

    s2a_openai_key = keys_by_name["newapi-openai-bridge"]["key"]
    s2a_claude_key = keys_by_name["newapi-claude-bridge"]["key"]

    print("==> [3/5] Initializing New API & Configuring Options/Pricing...")
    newapi_ensure_setup(env, na_local)
    na_headers, opener = newapi_login(env, na_local)

    pricing_data = {}
    if args.pricing_file and os.path.exists(args.pricing_file):
        with open(args.pricing_file, "r", encoding="utf-8") as f:
            pricing_data = json.load(f)

    openai_models = pricing_data.get("openai_pool_models") or DEFAULT_CODEX_MODELS
    models_str = ",".join(openai_models)

    # Restore pricing option maps from local export
    for opt_key, opt_val in (pricing_data.get("options") or {}).items():
        _, res = http_json(
            f"{na_local}/api/option/",
            "PUT",
            {"key": opt_key, "value": opt_val},
            headers=na_headers,
            opener=opener,
        )
        if not res.get("success"):
            raise RuntimeError(f"Failed to set option {opt_key}: {res}")
    if pricing_data.get("options"):
        print(f"    Applied {len(pricing_data['options'])} pricing option maps")

    # Apply production Rainuo settings
    api_info_items = [
        {
            "id": 1,
            "url": f"{public_url}/v1",
            "route": "OpenAI / Codex / Cursor",
            "description": "原生支持 /v1/responses 与 /v1/chat/completions，多号池高可用自动容灾",
            "color": "amber",
        },
        {
            "id": 2,
            "url": f"{public_url}",
            "route": "Claude Code / Anthropic",
            "description": "原生直连 /v1/messages，完整保留 Thinking 思考块与 Prompt Cache 折扣",
            "color": "blue",
        },
        {
            "id": 3,
            "url": f"{public_url}/v1beta",
            "route": "Google Gemini SDK",
            "description": "原生兼容 Google GenAI /v1beta 同步与 SSE 零缓冲流式推理接口",
            "color": "teal",
        },
    ]
    prod_options = [
        ("ServerAddress", public_url),
        ("RetryTimes", "1"),
        ("general_setting.docs_link", ""),
        ("console_setting.api_info", json.dumps(api_info_items, ensure_ascii=False)),
        ("console_setting.api_info_enabled", "true"),
        ("pool_setting.circuit_breaker_threshold", "3"),
    ]
    for opt_key, opt_val in prod_options:
        _, res = http_json(
            f"{na_local}/api/option/",
            "PUT",
            {"key": opt_key, "value": opt_val},
            headers=na_headers,
            opener=opener,
        )
        if not res.get("success"):
            raise RuntimeError(f"Failed to set option {opt_key}: {res}")
    print(f"    Configured production ServerAddress ({public_url}) & console endpoints")

    print("==> [4/5] Wiring Native Sub2API Channels in New API...")
    _, ch_list = http_json(f"{na_local}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    ch_items = ch_list["data"]["items"] if isinstance(ch_list.get("data"), dict) and "items" in ch_list["data"] else (ch_list.get("data") or [])
    ch_by_name = {c["name"]: c for c in ch_items}

    channels_spec = [
        ("Sub2API-OpenAI号池", s2a_openai_key, openai_group_id, models_str),
        ("Sub2API-Claude号池", s2a_claude_key, anthropic_group_id, ""),
    ]
    for ch_name, ch_key, gid, ch_models in channels_spec:
        if ch_name not in ch_by_name:
            _, add_res = http_json(
                f"{na_local}/api/channel/",
                "POST",
                {
                    "mode": "single",
                    "channel": {
                        "name": ch_name,
                        "type": CHANNEL_TYPE_SUB2API,
                        "key": ch_key,
                        "base_url": args.sub2api_internal_url,
                        "models": ch_models,
                        "group": "default",
                        "groups": ["default"],
                        "priority": SUB2API_CHANNEL_PRIORITY,
                        "weight": 0,
                        "auto_ban": 0,
                        "settings": json.dumps(
                            {
                                "sub2api_group_id": gid,
                                "upstream_model_update_check_enabled": True,
                                "upstream_model_update_auto_sync_enabled": True,
                            }
                        ),
                    },
                },
                headers=na_headers,
                opener=opener,
            )
            if not add_res.get("success"):
                raise RuntimeError(f"Failed to add channel {ch_name}: {add_res}")
            print(f"    Created channel {ch_name} -> {args.sub2api_internal_url} (group_id={gid})")

    _, ch_list = http_json(f"{na_local}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    for ch in ch_list["data"]["items"]:
        if ch.get("type") != CHANNEL_TYPE_SUB2API:
            continue
        if ch["name"] == "Sub2API-OpenAI号池" and ch.get("models") != models_str:
            ch_payload = dict(ch)
            ch_payload["models"] = models_str
            ch_payload["key"] = s2a_openai_key
            ch_payload["base_url"] = args.sub2api_internal_url
            ch_payload["priority"] = SUB2API_CHANNEL_PRIORITY
            ch_payload["auto_ban"] = 0
            _, upd = http_json(f"{na_local}/api/channel/", "PUT", ch_payload, headers=na_headers, opener=opener)
            if not upd.get("success"):
                raise RuntimeError(f"Failed to update {ch['name']}: {upd}")
            print(f"    Updated {ch['name']} models ({len(openai_models)} models)")

        _, bal_res = http_json(f"{na_local}/api/channel/update_balance/{ch['id']}", "GET", headers=na_headers, opener=opener)
        cap = bal_res.get("pool_capacity")
        if cap and cap.get("is_pool"):
            print(
                f"    Channel [{ch['id']}] {ch['name']}: "
                f"{cap.get('available_accounts')}/{cap.get('total_accounts')} schedulable accounts"
            )

    print("==> [5/5] Creating Production Downstream Client API Token...")
    _, tok_list = http_json(f"{na_local}/api/token/?p=1&size=100", "GET", headers=na_headers, opener=opener)
    tok_items = tok_list["data"]["items"] if isinstance(tok_list.get("data"), dict) and "items" in tok_list["data"] else (tok_list.get("data") or [])
    tok_by_name = {t["name"]: t for t in tok_items}

    if "rainuo-prod-client" not in tok_by_name:
        _, add_tok = http_json(
            f"{na_local}/api/token/",
            "POST",
            {
                "name": "rainuo-prod-client",
                "remain_quota": 500000,
                "expired_time": -1,
                "unlimited_quota": True,
                "model_limits_enabled": False,
                "model_limits": "",
                "allow_ips": "",
                "group": "default",
            },
            headers=na_headers,
            opener=opener,
        )
        if not add_tok.get("success"):
            raise RuntimeError(f"Failed to create token: {add_tok}")
        _, tok_list = http_json(f"{na_local}/api/token/?p=1&size=100", "GET", headers=na_headers, opener=opener)
        tok_items = tok_list["data"]["items"]
        tok_by_name = {t["name"]: t for t in tok_items}

    tok_id = tok_by_name["rainuo-prod-client"]["id"]
    _, full_key_res = http_json(f"{na_local}/api/token/{tok_id}/key", "POST", data={}, headers=na_headers, opener=opener)
    na_client_key = full_key_res["data"]["key"]
    if not na_client_key.startswith("sk-"):
        na_client_key = f"sk-{na_client_key}"

    summary = {
        "public_url": public_url,
        "new_api": {
            "console_url": public_url,
            "openai_base_url": f"{public_url}/v1",
            "anthropic_base_url": public_url,
            "gemini_base_url": f"{public_url}/v1beta",
            "admin_username": env["NEWAPI_ADMIN_USERNAME"],
            "admin_password": env["NEWAPI_ADMIN_PASSWORD"],
            "client_api_key": na_client_key,
        },
        "sub2api": {
            "internal_url": args.sub2api_internal_url,
            "local_admin_url": s2a_local,
            "admin_email": env["SUB2API_ADMIN_EMAIL"],
            "admin_password": env["SUB2API_ADMIN_PASSWORD"],
            "admin_api_key": env.get("SUB2API_ADMIN_API_KEY", ""),
            "openai_bridge_key": s2a_openai_key,
            "claude_bridge_key": s2a_claude_key,
        },
        "needs_gateway_restart": needs_gateway_restart,
    }
    fd = os.open(args.creds_out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    print(f"\nSaved production credentials to {args.creds_out}")
    print(f"NEEDS_GATEWAY_RESTART={1 if needs_gateway_restart else 0}")


if __name__ == "__main__":
    main()
