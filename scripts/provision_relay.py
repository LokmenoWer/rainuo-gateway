#!/usr/bin/env python3
"""
Idempotently provisions the complete local relay pipeline:
  Client -> New API (:3000) -> Sub2API (:8080) -> Upstream (:18080 / real accounts)
"""
import http.cookiejar
import json
import os
import urllib.error
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, "runtime", ".env")
CREDS_PATH = os.path.join(ROOT_DIR, "runtime", "credentials.json")
NEWAPI_SESSION_PATH = os.path.join(ROOT_DIR, "runtime", "newapi-session.json")


# Sticky session headers Sub2API's scheduler reads. sub2api.Adaptor now forwards
# these natively without requiring header_override; kept for backward-compatible imports.
SUB2API_HEADER_OVERRIDE = {
    "re:(?i)^(session[-_]id|conversation_id|x-session-affinity|x-session-id"
    "|x-opencode-session|x-conversation-id|x-grok-conv-id)$": ""
}
CHANNEL_TYPE_SUB2API = 59
SUB2API_CHANNEL_PRIORITY = 10

BRIDGE_USER_CONCURRENCY = 1000
BRIDGE_USER_BALANCE = 1_000_000_000.0
BRIDGE_USER_MIN_BALANCE = 100_000_000.0


def load_env(path):
    env = {}
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k] = v
    return env


def http_json(url, method="GET", data=None, headers=None, opener=None, timeout=15):
    h = {"Content-Type": "application/json", "User-Agent": "rainuo-provisioner/1.0"}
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
    """Returns (admin auth headers, admin user id)."""
    _, login = http_json(
        f"{s2a_base}/api/v1/auth/login",
        "POST",
        {"email": env["SUB2API_ADMIN_EMAIL"], "password": env["SUB2API_ADMIN_PASSWORD"]},
    )
    return {"Authorization": f"Bearer {login['data']['access_token']}"}, login["data"]["user"]["id"]


def _extract_refresh_cookie(cj):
    for cookie in cj:
        if cookie.name == "new_api_refresh" and cookie.value:
            return cookie.value
    return ""


def _save_newapi_session(headers, refresh_cookie="", sid=""):
    payload = {
        "headers": headers,
        "refresh_cookie": refresh_cookie,
        "sid": sid,
    }
    with open(os.open(NEWAPI_SESSION_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(payload, f)


def _prune_stale_cli_sessions(na_base, headers, opener):
    """Revokes non-current orphaned CLI sessions so active session limits never fill up."""
    cli_prefixes = ("rainuo-", "rainuo/", "Python-urllib", "curl/")
    try:
        _, resp = http_json(f"{na_base}/api/user/sessions", "GET", headers=headers, opener=opener)
        for sess in resp.get("data") or []:
            if sess.get("current"):
                continue
            ua = (sess.get("user_agent") or "").strip()
            sid = (sess.get("sid") or "").strip()
            if sid and ua.startswith(cli_prefixes):
                try:
                    http_json(f"{na_base}/api/user/sessions/{sid}", "DELETE", headers=headers, opener=opener)
                except RuntimeError:
                    pass
    except RuntimeError:
        pass


def newapi_login(env, na_base):
    """Returns (admin auth headers, cookie-aware opener).

    Supports headless NEWAPI_ACCESS_TOKEN when provided; otherwise caches both
    the short-lived access token and the 30-day refresh cookie in
    runtime/newapi-session.json so subsequent CLI runs rotate the same session
    in place via /api/user/auth/refresh instead of leaking user_sessions rows.
    """
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    explicit_token = (os.environ.get("NEWAPI_ACCESS_TOKEN") or env.get("NEWAPI_ACCESS_TOKEN") or "").strip()
    if explicit_token:
        user_id = (os.environ.get("NEWAPI_USER_ID") or env.get("NEWAPI_USER_ID") or "1").strip()
        return {"Authorization": f"Bearer {explicit_token}", "New-Api-User": user_id}, opener

    cached_refresh = ""
    cached_sid = ""
    try:
        with open(NEWAPI_SESSION_PATH, "r", encoding="utf-8") as f:
            cached = json.load(f)
        if isinstance(cached, dict):
            headers = cached.get("headers") if isinstance(cached.get("headers"), dict) else cached
            cached_refresh = (cached.get("refresh_cookie") or "").strip()
            cached_sid = (cached.get("sid") or "").strip()
            if headers.get("Authorization"):
                http_json(f"{na_base}/api/user/self", "GET", headers=headers, opener=opener)
                return headers, opener
    except (OSError, ValueError, RuntimeError):
        pass

    if cached_refresh:
        try:
            refresh_headers = {
                "Origin": na_base,
                "Cookie": f"new_api_refresh={cached_refresh}",
            }
            if cached_sid:
                refresh_headers["X-Auth-Session"] = cached_sid
            _, refreshed = http_json(
                f"{na_base}/api/user/auth/refresh",
                "POST",
                headers=refresh_headers,
                opener=opener,
            )
            rdata = refreshed["data"]
            headers = {
                "Authorization": f"Bearer {rdata['access_token']}",
                "New-Api-User": str(rdata["user"]["id"]),
            }
            new_sid = (rdata.get("session") or {}).get("sid") or cached_sid
            new_refresh = _extract_refresh_cookie(cj) or cached_refresh
            _save_newapi_session(headers, new_refresh, new_sid)
            _prune_stale_cli_sessions(na_base, headers, opener)
            return headers, opener
        except (KeyError, RuntimeError):
            cj.clear()

    _, nlogin = http_json(
        f"{na_base}/api/user/login",
        "POST",
        {"username": env["NEWAPI_ADMIN_USERNAME"], "password": env["NEWAPI_ADMIN_PASSWORD"]},
        opener=opener,
    )
    ldata = nlogin["data"]
    headers = {
        "Authorization": f"Bearer {ldata['access_token']}",
        "New-Api-User": str(ldata["user"]["id"]),
    }
    sid = (ldata.get("session") or {}).get("sid") or ""
    refresh_cookie = _extract_refresh_cookie(cj)
    _save_newapi_session(headers, refresh_cookie, sid)
    _prune_stale_cli_sessions(na_base, headers, opener)
    return headers, opener


def ensure_bridge_user_limits(s2a_base, s2a_headers, user_id):
    """Keeps the Sub2API user that owns the bridge keys from throttling the gateway.

    All gateway traffic reaches Sub2API as this one user, so its per-user limits
    would cap the whole gateway. End users are limited and billed in New API;
    pool accounts keep their own per-account concurrency.
    """
    _, user = http_json(f"{s2a_base}/api/v1/admin/users/{user_id}", "GET", headers=s2a_headers)
    if user["data"].get("concurrency") != BRIDGE_USER_CONCURRENCY:
        http_json(
            f"{s2a_base}/api/v1/admin/users/{user_id}",
            "PUT",
            {"concurrency": BRIDGE_USER_CONCURRENCY},
            headers=s2a_headers,
        )
        print(f"    Set bridge user concurrency to {BRIDGE_USER_CONCURRENCY}")
    # Sub2API still deducts upstream cost from this balance and rejects requests
    # at zero. Top up only when low, so re-running does not reset the meter.
    if float(user["data"].get("balance") or 0) < BRIDGE_USER_MIN_BALANCE:
        http_json(
            f"{s2a_base}/api/v1/admin/users/{user_id}/balance",
            "POST",
            {"balance": BRIDGE_USER_BALANCE, "operation": "set", "notes": "Bridge user top-up (internal pool, billed in New API)"},
            headers=s2a_headers,
        )
        print(f"    Topped up bridge user balance to {BRIDGE_USER_BALANCE:.0f}")


def ensure_admin_api_key(s2a_base, s2a_headers):
    """Gives the gateway a Sub2API admin API key for its pool page.

    The key is written to runtime/.env (SUB2API_ADMIN_API_KEY), which start.sh
    passes to New API. Sub2API shows a key only when it is generated, so a key
    that exists but is missing from runtime/.env is left alone.
    """
    if load_env(ENV_PATH).get("SUB2API_ADMIN_API_KEY"):
        return
    _, status = http_json(f"{s2a_base}/api/v1/admin/settings/admin-api-key", "GET", headers=s2a_headers)
    if status["data"].get("exists"):
        print("    Sub2API already has an admin API key; set SUB2API_ADMIN_API_KEY in runtime/.env to enable the pool page")
        return
    try:
        _, created = http_json(f"{s2a_base}/api/v1/admin/settings/admin-api-key/regenerate", "POST", {}, headers=s2a_headers)
        key = created["data"]["key"]
        print("    Generated a Sub2API admin API key and saved it to runtime/.env (restart New API to load it)")
    except RuntimeError as e:
        # sub2api >= 0.2.27 no longer issues legacy admin keys; create an
        # equivalent full-access permission-managed (scoped) key instead.
        if "403" not in str(e):
            raise
        _, created = http_json(
            f"{s2a_base}/api/v1/admin/settings/admin-api-keys",
            "POST",
            {
                "name": "rainuo-gateway-pool",
                "description": "Rainuo gateway pool page (full access, replaces legacy admin key)",
                "enabled": True,
                "confirm_full_access": True,
                "policy": {"full_access": True},
            },
            headers=s2a_headers,
        )
        key = created["data"]["key"]
        print("    Legacy admin keys are retired; created a full-access scoped admin key and saved it to runtime/.env (restart New API to load it)")
    with open(ENV_PATH, "a", encoding="utf-8") as f:
        f.write(f"\n# Sub2API admin API key used by the gateway's pool page\nSUB2API_ADMIN_API_KEY={key}\n")


def main():
    env = load_env(ENV_PATH)
    s2a_base = f"http://127.0.0.1:{env['SUB2API_PORT']}"
    na_base = f"http://127.0.0.1:{env['NEWAPI_PORT']}"
    mock_base = f"http://127.0.0.1:{env['MOCK_UPSTREAM_PORT']}"

    print("==> [1/4] Logging into Sub2API Admin...")
    s2a_headers, s2a_user_id = sub2api_login(env, s2a_base)

    _, comp = http_json(f"{s2a_base}/api/v1/admin/compliance", "GET", headers=s2a_headers)
    if comp["data"].get("required") and not comp["data"].get("acknowledged"):
        http_json(
            f"{s2a_base}/api/v1/admin/compliance/accept",
            "POST",
            {"phrase": comp["data"]["ack_phrase_zh"], "language": "zh"},
            headers=s2a_headers,
        )

    ensure_bridge_user_limits(s2a_base, s2a_headers, s2a_user_id)
    ensure_admin_api_key(s2a_base, s2a_headers)

    print("==> [2/4] Provisioning Sub2API Groups, Accounts & API Keys...")
    _, groups_res = http_json(f"{s2a_base}/api/v1/admin/groups/all", "GET", headers=s2a_headers)
    groups_by_name = {g["name"]: g for g in groups_res["data"]}

    for gname, platform, desc in [
        ("openai-pool", "openai", "OpenAI / Codex 号池分组"),
        ("gemini-pool", "gemini", "Google Gemini 号池分组"),
    ]:
        if gname not in groups_by_name:
            _, created = http_json(
                f"{s2a_base}/api/v1/admin/groups",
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

    anthropic_group_id = groups_by_name["default"]["id"]
    openai_group_id = groups_by_name["openai-pool"]["id"]

    # List existing accounts
    _, acc_res = http_json(f"{s2a_base}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=s2a_headers)
    acc_items = acc_res["data"]["items"] if isinstance(acc_res["data"], dict) and "items" in acc_res["data"] else acc_res["data"]
    acc_by_name = {a["name"]: a for a in acc_items}

    for acc_name, platform, api_key, group_id in [
        ("demo-openai-upstream", "openai", "sk-mock-openai", openai_group_id),
        ("demo-claude-upstream", "anthropic", "sk-mock-anthropic", anthropic_group_id),
    ]:
        group_has_accounts = any(group_id in (a.get("group_ids") or []) for a in acc_items)
        if acc_name not in acc_by_name and not group_has_accounts:
            http_json(
                f"{s2a_base}/api/v1/admin/accounts",
                "POST",
                {
                    "name": acc_name,
                    "platform": platform,
                    "type": "apikey",
                    "credentials": {"api_key": api_key, "base_url": mock_base},
                    "concurrency": 20,
                    "priority": 1,
                    "group_ids": [group_id],
                },
                headers=s2a_headers,
            )
            print(f"    Created Sub2API upstream account: {acc_name} -> {mock_base}")

    # Create Sub2API API keys
    _, keys_res = http_json(f"{s2a_base}/api/v1/keys?page=1&page_size=100", "GET", headers=s2a_headers)
    key_items = keys_res["data"]["items"] if isinstance(keys_res["data"], dict) and "items" in keys_res["data"] else keys_res["data"]
    keys_by_name = {k["name"]: k for k in key_items}

    for kname, gid in [
        ("newapi-openai-bridge", openai_group_id),
        ("newapi-claude-bridge", anthropic_group_id),
    ]:
        if kname not in keys_by_name:
            _, created_k = http_json(
                f"{s2a_base}/api/v1/keys",
                "POST",
                {"name": kname, "group_id": gid},
                headers=s2a_headers,
            )
            keys_by_name[kname] = created_k["data"]
            print(f"    Created Sub2API API key: {kname}")

    s2a_openai_key = keys_by_name["newapi-openai-bridge"]["key"]
    s2a_claude_key = keys_by_name["newapi-claude-bridge"]["key"]

    print("==> [3/4] Logging into New API & Wiring Native Sub2API Channels...")
    na_headers, opener = newapi_login(env, na_base)

    # Ensure claude-sonnet-4-5 short alias has explicit token pricing in New API
    # BEFORE upstream model auto-sync runs (unpriced models are staged, not mounted).
    _, mp_res = http_json(f"{na_base}/api/option/model_pricing", "GET", headers=na_headers, opener=opener)
    mp_data = mp_res["data"]
    existing_mp = {e["model_name"]: e for e in mp_data.get("entries", [])}
    if "claude-sonnet-4-5" not in existing_mp:
        _, patch_mp = http_json(
            f"{na_base}/api/option/model_pricing",
            "PATCH",
            {
                "changes": [
                    {
                        "model_name": "claude-sonnet-4-5",
                        "expected_version": mp_data["empty_version"],
                        "pricing": {
                            "ModelRatio": 1.5,
                            "CompletionRatio": 5,
                            "CacheRatio": 0.1,
                            "CreateCacheRatio": 1.25,
                        },
                    }
                ]
            },
            headers=na_headers,
            opener=opener,
        )
        print("    Configured New API pricing for claude-sonnet-4-5:", patch_mp.get("success"))

    _, ch_list = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    ch_items = ch_list["data"]["items"] if isinstance(ch_list.get("data"), dict) and "items" in ch_list["data"] else (ch_list.get("data") or [])
    ch_by_name = {c["name"]: c for c in ch_items}

    channel_group_map = {
        "Sub2API-OpenAI号池": openai_group_id,
        "Sub2API-Claude号池": anthropic_group_id,
    }
    if "mock-pool" in groups_by_name:
        channel_group_map["Sub2API-Mock号池"] = groups_by_name["mock-pool"]["id"]

    for ch_name, ch_key, gid in [
        ("Sub2API-OpenAI号池", s2a_openai_key, openai_group_id),
        ("Sub2API-Claude号池", s2a_claude_key, anthropic_group_id),
    ]:
        if ch_name not in ch_by_name:
            _, add_res = http_json(
                f"{na_base}/api/channel/",
                "POST",
                {
                    "mode": "single",
                    "channel": {
                        "name": ch_name,
                        "type": CHANNEL_TYPE_SUB2API,
                        "key": ch_key,
                        "base_url": s2a_base,
                        "models": "",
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
                raise RuntimeError(f"Failed to add New API channel {ch_name}: {add_res}")
            print(f"    Created New API native Sub2API channel: {ch_name} (group_id={gid})")

    # Idempotent check for every Sub2API channel: ensure priority/auto_ban defaults,
    # persist sub2api_group_id mapping, and trigger priced upstream model sync.
    _, ch_list = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    for ch in ch_list["data"]["items"]:
        if ch.get("type") != CHANNEL_TYPE_SUB2API:
            continue
        patch = {}
        # Above the default priority 0, so ordinary channels added for the same
        # models act as fallback instead of sharing traffic with the pool.
        if not ch.get("priority"):
            patch["priority"] = SUB2API_CHANNEL_PRIORITY
        # One pool account's failure must never disable the whole pool channel.
        if ch.get("auto_ban") != 0:
            patch["auto_ban"] = 0
        if patch:
            _, upd = http_json(f"{na_base}/api/channel/", "PUT", {"id": ch["id"], **patch}, headers=na_headers, opener=opener)
            if not upd.get("success"):
                raise RuntimeError(f"Failed to apply pool settings to channel {ch['name']}: {upd}")
            print(f"    Applied pool channel settings to {ch['name']}: {', '.join(sorted(patch))}")

        try:
            current_settings = json.loads(ch.get("settings") or "{}")
        except ValueError:
            current_settings = {}
        expected_gid = channel_group_map.get(ch["name"])
        if expected_gid and current_settings.get("sub2api_group_id") != expected_gid:
            _, cfg_res = http_json(
                f"{na_base}/api/pool/channels/{ch['id']}/config",
                "PUT",
                {"sub2api_group_id": expected_gid},
                headers=na_headers,
                opener=opener,
            )
            if not cfg_res.get("success"):
                raise RuntimeError(f"Failed to map Sub2API group on {ch['name']}: {cfg_res}")
            print(f"    Mapped {ch['name']} -> sub2api_group_id={expected_gid}")

        if ch["name"] in ("Sub2API-OpenAI号池", "Sub2API-Claude号池"):
            _, sync_res = http_json(
                f"{na_base}/api/pool/channels/{ch['id']}/sync-models",
                "POST",
                {},
                headers=na_headers,
                opener=opener,
            )
            if sync_res.get("success") and sync_res.get("data"):
                sdata = sync_res["data"]
                unpriced = sdata.get("unpriced_models") or []
                print(
                    f"    Synced upstream models for {ch['name']}: "
                    f"+{sdata.get('auto_added_models', 0)} priced"
                    + (f" ({len(unpriced)} unpriced staged)" if unpriced else "")
                )

    # Fallback needs one retry: attempt 0 uses the highest priority (the pool),
    # attempt 1 the next priority. Sub2API already fails over between accounts,
    # so more retries would only repeat the last priority.
    _, options = http_json(f"{na_base}/api/option/", "GET", headers=na_headers, opener=opener)
    opt_map = {o["key"]: o["value"] for o in options["data"]}
    retry_times = opt_map.get("RetryTimes", "0")
    if int(retry_times or 0) < 1:
        http_json(f"{na_base}/api/option/", "PUT", {"key": "RetryTimes", "value": "1"}, headers=na_headers, opener=opener)
        print("    Set New API RetryTimes to 1")

    # Ensure Rainuo site content & console API info routes are provisioned idempotently
    if opt_map.get("general_setting.docs_link") == "https://docs.newapi.pro":
        _, docs_res = http_json(
            f"{na_base}/api/option/",
            "PUT",
            {"key": "general_setting.docs_link", "value": ""},
            headers=na_headers,
            opener=opener,
        )
        if not docs_res.get("success"):
            raise RuntimeError(f"Failed to clear legacy general_setting.docs_link: {docs_res}")
        print("    Cleared legacy general_setting.docs_link to built-in /docs")

    api_info_raw = (opt_map.get("console_setting.api_info") or "").strip()
    if not api_info_raw or api_info_raw == "[]":
        api_info_items = [
            {
                "id": 1,
                "url": f"http://localhost:{env['NEWAPI_PORT']}/v1",
                "route": "OpenAI / Codex / Cursor",
                "description": "原生支持 /v1/responses 与 /v1/chat/completions，多号池高可用自动容灾",
                "color": "amber",
            },
            {
                "id": 2,
                "url": f"http://localhost:{env['NEWAPI_PORT']}",
                "route": "Claude Code / Anthropic",
                "description": "原生直连 /v1/messages，完整保留 Thinking 思考块与 Prompt Cache 折扣",
                "color": "blue",
            },
            {
                "id": 3,
                "url": f"http://localhost:{env['NEWAPI_PORT']}/v1beta",
                "route": "Google Gemini SDK",
                "description": "原生兼容 Google GenAI /v1beta 同步与 SSE 零缓冲流式推理接口",
                "color": "teal",
            },
        ]
        _, api_info_res = http_json(
            f"{na_base}/api/option/",
            "PUT",
            {
                "key": "console_setting.api_info",
                "value": json.dumps(api_info_items, ensure_ascii=False),
            },
            headers=na_headers,
            opener=opener,
        )
        if not api_info_res.get("success"):
            raise RuntimeError(f"Failed to set console_setting.api_info: {api_info_res}")
        print(f"    Provisioned {len(api_info_items)} Rainuo console API info endpoints")

    if opt_map.get("console_setting.api_info_enabled") == "false":
        _, en_res = http_json(
            f"{na_base}/api/option/",
            "PUT",
            {"key": "console_setting.api_info_enabled", "value": "true"},
            headers=na_headers,
            opener=opener,
        )
        if not en_res.get("success"):
            raise RuntimeError(f"Failed to enable console_setting.api_info_enabled: {en_res}")
        print("    Enabled console_setting.api_info_enabled")

    # Refresh channel list and sync balances / pool capacities
    _, ch_list = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
    ch_items = ch_list["data"]["items"]
    for ch in ch_items:
        _, bal_res = http_json(f"{na_base}/api/channel/update_balance/{ch['id']}", "GET", headers=na_headers, opener=opener)
        cap = bal_res.get("pool_capacity")
        if cap and cap.get("is_pool"):
            print(
                f"    Synced pool capacity for channel [{ch['id']}] {ch['name']}: "
                f"{cap.get('available_accounts')}/{cap.get('total_accounts')} schedulable accounts"
            )
        else:
            print(f"    Synced balance for channel [{ch['id']}] {ch['name']}: {bal_res.get('balance')}")

    print("==> [4/4] Creating Downstream Client API Token in New API...")
    _, tok_list = http_json(f"{na_base}/api/token/?p=1&size=100", "GET", headers=na_headers, opener=opener)
    tok_items = tok_list["data"]["items"] if isinstance(tok_list.get("data"), dict) and "items" in tok_list["data"] else (tok_list.get("data") or [])
    tok_by_name = {t["name"]: t for t in tok_items}

    if "rainuo-local-client" not in tok_by_name:
        _, add_tok = http_json(
            f"{na_base}/api/token/",
            "POST",
            {
                "name": "rainuo-local-client",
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
            raise RuntimeError(f"Failed to create New API token: {add_tok}")
        _, tok_list = http_json(f"{na_base}/api/token/?p=1&size=100", "GET", headers=na_headers, opener=opener)
        tok_items = tok_list["data"]["items"]
        tok_by_name = {t["name"]: t for t in tok_items}

    tok_id = tok_by_name["rainuo-local-client"]["id"]
    _, full_key_res = http_json(f"{na_base}/api/token/{tok_id}/key", "POST", data={}, headers=na_headers, opener=opener)
    na_client_key = full_key_res["data"]["key"]
    if not na_client_key.startswith("sk-"):
        na_client_key = f"sk-{na_client_key}"

    summary = {
        "new_api": {
            "console_url": f"http://localhost:{env['NEWAPI_PORT']}",
            "openai_base_url": f"http://localhost:{env['NEWAPI_PORT']}/v1",
            "anthropic_base_url": f"http://localhost:{env['NEWAPI_PORT']}",
            "admin_username": env["NEWAPI_ADMIN_USERNAME"],
            "admin_password": env["NEWAPI_ADMIN_PASSWORD"],
            "client_api_key": na_client_key,
        },
        "sub2api": {
            "console_url": f"http://localhost:{env['SUB2API_PORT']}",
            "admin_email": env["SUB2API_ADMIN_EMAIL"],
            "admin_password": env["SUB2API_ADMIN_PASSWORD"],
            "openai_bridge_key": s2a_openai_key,
            "claude_bridge_key": s2a_claude_key,
        },
        "infrastructure": {
            "postgres": f"{env['PG_HOST']}:{env['PG_PORT']} (dbs: {env['SUB2API_DB']}, {env['NEWAPI_DB']})",
            "redis": f"{env['REDIS_HOST']}:{env['REDIS_PORT']} (dbs: 0, 1)",
            "mock_upstream": mock_base,
        },
    }
    with open(CREDS_PATH, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    os.chmod(CREDS_PATH, 0o600)
    print(f"\nSaved full relay credentials to {CREDS_PATH}")
    print(f"Downstream New API Key: {na_client_key[:10]}...{na_client_key[-6:]}")


if __name__ == "__main__":
    main()
