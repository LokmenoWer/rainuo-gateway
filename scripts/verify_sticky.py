#!/usr/bin/env python3
"""
Verifies that client session identity survives the New API -> Sub2API hop, so
Sub2API's sticky scheduler keeps one conversation on one upstream account.

It uses an isolated mock pool (group "mock-pool", two API-key accounts that
point at the local mock upstream) and never touches real pool accounts:

  Client -> New API (:3000) -> Sub2API (:8080, mock-pool) -> Mock Upstream (:18080)

It interleaves unpinned requests with requests that carry a session_id header
or a prompt_cache_key, all with different message content, and reports which
Sub2API accounts served each kind (read from Sub2API usage logs).

  --passthrough on|off   set the mock channel's header passthrough before testing
"""
import argparse
import json
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import (  # noqa: E402
    CREDS_PATH,
    ENV_PATH,
    SUB2API_HEADER_OVERRIDE,
    http_json,
    load_env,
    newapi_login,
    sub2api_login,
)

MOCK_GROUP = "mock-pool"
MOCK_ACCOUNTS = ["mock-openai-a", "mock-openai-b"]
MOCK_KEY = "newapi-mock-bridge"
MOCK_CHANNEL = "Sub2API-Mock号池"
MOCK_MODEL = "gpt-4o-mini"
MIN_ROUNDS = 6
MAX_ROUNDS = 40


def items_of(res):
    data = res.get("data")
    if isinstance(data, dict) and "items" in data:
        return data["items"] or []
    return data or []


def setup_sub2api(s2a_base, headers, mock_base):
    _, res = http_json(f"{s2a_base}/api/v1/admin/groups/all", "GET", headers=headers)
    groups = {g["name"]: g for g in res["data"]}
    if MOCK_GROUP not in groups:
        _, created = http_json(
            f"{s2a_base}/api/v1/admin/groups",
            "POST",
            {
                "name": MOCK_GROUP,
                "description": "Mock upstream pool for sticky-session verification",
                "platform": "openai",
                "rate_multiplier": 1.0,
                "is_exclusive": False,
                "subscription_type": "standard",
            },
            headers=headers,
        )
        groups[MOCK_GROUP] = created["data"]
    group_id = groups[MOCK_GROUP]["id"]

    _, res = http_json(f"{s2a_base}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=headers)
    accounts = {a["name"]: a for a in items_of(res)}
    for name in MOCK_ACCOUNTS:
        if name not in accounts:
            _, created = http_json(
                f"{s2a_base}/api/v1/admin/accounts",
                "POST",
                {
                    "name": name,
                    "platform": "openai",
                    "type": "apikey",
                    "credentials": {"api_key": f"sk-{name}", "base_url": mock_base},
                    "concurrency": 20,
                    "priority": 1,
                    "group_ids": [group_id],
                },
                headers=headers,
            )
            accounts[name] = created["data"]
    account_names = {accounts[n]["id"]: n for n in MOCK_ACCOUNTS}

    _, res = http_json(f"{s2a_base}/api/v1/keys?page=1&page_size=100", "GET", headers=headers)
    keys = {k["name"]: k for k in items_of(res)}
    if MOCK_KEY not in keys:
        _, created = http_json(f"{s2a_base}/api/v1/keys", "POST", {"name": MOCK_KEY, "group_id": group_id}, headers=headers)
        keys[MOCK_KEY] = created["data"]
    return keys[MOCK_KEY], account_names


def setup_newapi_channel(na_base, headers, opener, s2a_base, bridge_key, passthrough, group_id=None):
    """Returns True when the channel was created or changed."""
    # New API rejects models without a price; the mock model needs one.
    _, pricing = http_json(f"{na_base}/api/option/model_pricing", "GET", headers=headers, opener=opener)
    entry = next((e for e in pricing["data"].get("entries", []) if e["model_name"] == MOCK_MODEL), None)
    if entry is None or "ModelRatio" not in entry.get("effective", {}):
        configured = dict(entry.get("configured", {})) if entry else {}
        configured.update({"ModelRatio": 0.075, "CompletionRatio": 4})
        http_json(
            f"{na_base}/api/option/model_pricing",
            "PATCH",
            {
                "changes": [
                    {
                        "model_name": MOCK_MODEL,
                        "expected_version": entry["version"] if entry else pricing["data"]["empty_version"],
                        "pricing": configured,
                    }
                ]
            },
            headers=headers,
            opener=opener,
        )

    header_override = json.dumps(SUB2API_HEADER_OVERRIDE) if passthrough else ""
    _, res = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=headers, opener=opener)
    channels = {c["name"]: c for c in items_of(res)}
    changed = False
    if MOCK_CHANNEL not in channels:
        _, added = http_json(
            f"{na_base}/api/channel/",
            "POST",
            {
                "mode": "single",
                "channel": {
                    "name": MOCK_CHANNEL,
                    "type": 59,
                    "key": bridge_key,
                    "base_url": s2a_base,
                    "models": MOCK_MODEL,
                    "group": "default",
                    "groups": ["default"],
                    "priority": 10,
                    "weight": 0,
                    "header_override": header_override,
                },
            },
            headers=headers,
            opener=opener,
        )
        if not added.get("success"):
            raise RuntimeError(f"Failed to add mock channel: {added}")
        _, res = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=headers, opener=opener)
        channels = {c["name"]: c for c in items_of(res)}
        changed = True
    channel = channels[MOCK_CHANNEL]
    if (channel.get("header_override") or "") != header_override:
        _, updated = http_json(
            f"{na_base}/api/channel/",
            "PUT",
            {"id": channel["id"], "header_override": header_override},
            headers=headers,
            opener=opener,
        )
        if not updated.get("success"):
            raise RuntimeError(f"Failed to update mock channel: {updated}")
        changed = True
    if group_id:
        try:
            cur_settings = json.loads(channel.get("settings") or "{}")
        except ValueError:
            cur_settings = {}
        if cur_settings.get("sub2api_group_id") != group_id:
            http_json(
                f"{na_base}/api/pool/channels/{channel['id']}/config",
                "PUT",
                {"sub2api_group_id": group_id},
                headers=headers,
                opener=opener,
            )
            changed = True
    return changed


def usage_rows(s2a_base, headers, api_key_id):
    _, res = http_json(
        f"{s2a_base}/api/v1/admin/usage?page=1&page_size=50&api_key_id={api_key_id}",
        "GET",
        headers=headers,
    )
    return items_of(res)


def served_by(na_base, client_key, s2a_base, s2a_headers, api_key_id, account_names, extra_headers, extra_body):
    """Sends one request through New API and returns the Sub2API account that served it."""
    seen = {r["id"] for r in usage_rows(s2a_base, s2a_headers, api_key_id)}
    body = {"model": MOCK_MODEL, "messages": [{"role": "user", "content": f"sticky probe {uuid.uuid4()}"}]}
    body.update(extra_body)
    req_headers = {"Authorization": f"Bearer {client_key}"}
    req_headers.update(extra_headers)
    http_json(f"{na_base}/v1/chat/completions", "POST", body, headers=req_headers)
    for _ in range(100):  # usage logs are written asynchronously
        new_rows = [r for r in usage_rows(s2a_base, s2a_headers, api_key_id) if r["id"] not in seen]
        if new_rows:
            account_id = new_rows[0]["account_id"]
            return account_names.get(account_id, f"account#{account_id}")
        time.sleep(0.1)
    raise RuntimeError("Sub2API did not log usage for the probe request")


def run_sticky_rounds(common):
    session_header = {"session_id": str(uuid.uuid4())}
    cache_key_body = {"prompt_cache_key": str(uuid.uuid4())}
    control, by_header, by_body = set(), set(), set()
    # Interleave the three kinds of request so they see the same scheduler
    # state. Unpinned requests only move between accounts now and then, so
    # keep going until the control has visibly moved.
    rounds = 0
    for i in range(MAX_ROUNDS):
        control.add(served_by(*common, {}, {}))
        by_header.add(served_by(*common, session_header, {}))
        by_body.add(served_by(*common, {}, cache_key_body))
        rounds = i + 1
        if rounds >= MIN_ROUNDS and len(control) > 1:
            break
    print(f"  rounds: {rounds}")
    print(f"  no session signal (control)   -> {sorted(control)}")
    print(f"  session_id header             -> {sorted(by_header)}")
    print(f"  prompt_cache_key body field   -> {sorted(by_body)}")
    return control, by_header, by_body


def verify_manual_channel_without_header_override(na_base, na_headers, opener, s2a_base, bridge_key, common):
    """Creates a bare Type=59 channel (no header_override, priority, or auto_ban)
    and verifies built-in defaults + native sticky session header passthrough."""
    manual_name = f"Manual-Sub2API-NoOverride-{uuid.uuid4().hex[:6]}"
    manual_id = None
    print(f"\n==> Manual bare Type=59 channel check ({manual_name}, header_override='')")
    try:
        _, added = http_json(
            f"{na_base}/api/channel/",
            "POST",
            {
                "mode": "single",
                "channel": {
                    "name": manual_name,
                    "type": 59,
                    "key": bridge_key["key"],
                    "base_url": s2a_base,
                    "models": MOCK_MODEL,
                    "group": "default",
                    "groups": ["default"],
                },
            },
            headers=na_headers,
            opener=opener,
        )
        if not added.get("success"):
            raise RuntimeError(f"Failed to create manual Type=59 channel: {added}")

        _, res = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=na_headers, opener=opener)
        created = next((c for c in items_of(res) if c["name"] == manual_name), None)
        if not created:
            raise RuntimeError(f"Manual channel {manual_name} not found after creation")
        manual_id = created["id"]

        # Verify built-in defaults (Items 1, 2, 12)
        settings_obj = json.loads(created.get("settings") or "{}")
        print(
            f"  built-in defaults: priority={created.get('priority')} "
            f"auto_ban={created.get('auto_ban')} "
            f"header_override={created.get('header_override')!r} "
            f"auto_sync={settings_obj.get('upstream_model_update_auto_sync_enabled')}"
        )
        failures = []
        if (created.get("header_override") or "") != "":
            failures.append(f"expected empty header_override, got {created.get('header_override')!r}")
        if created.get("priority") != 10:
            failures.append(f"expected default priority=10, got {created.get('priority')}")
        if created.get("auto_ban") != 0:
            failures.append(f"expected default auto_ban=0, got {created.get('auto_ban')}")
        if not settings_obj.get("upstream_model_update_auto_sync_enabled"):
            failures.append("expected upstream_model_update_auto_sync_enabled=true")

        # Raise priority above MOCK_CHANNEL (10) so all probes route through this
        # manual channel while keeping header_override completely empty.
        http_json(
            f"{na_base}/api/channel/",
            "PUT",
            {"id": manual_id, "priority": 25},
            headers=na_headers,
            opener=opener,
        )

        control, by_header, by_body = run_sticky_rounds(common)
        if len(control) < 2:
            print("INCONCLUSIVE: unpinned requests never changed account on manual channel.")
            sys.exit(2)
        if len(by_header) != 1:
            failures.append("manual channel without header_override did not pin session_id to one account")
        if len(by_body) != 1:
            failures.append("manual channel without header_override did not pin prompt_cache_key to one account")
        return failures
    finally:
        if manual_id is not None:
            http_json(f"{na_base}/api/channel/{manual_id}", "DELETE", headers=na_headers, opener=opener)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--passthrough", choices=["on", "off"], default="on")
    args = parser.parse_args()
    passthrough = args.passthrough == "on"

    env = load_env(ENV_PATH)
    s2a_base = f"http://127.0.0.1:{env['SUB2API_PORT']}"
    na_base = f"http://127.0.0.1:{env['NEWAPI_PORT']}"
    mock_base = f"http://127.0.0.1:{env['MOCK_UPSTREAM_PORT']}"
    with open(CREDS_PATH, "r", encoding="utf-8") as f:
        client_key = json.load(f)["new_api"]["client_api_key"]

    s2a_headers, _ = sub2api_login(env, s2a_base)
    bridge_key, account_names = setup_sub2api(s2a_base, s2a_headers, mock_base)
    na_headers, opener = newapi_login(env, na_base)
    if setup_newapi_channel(
        na_base,
        na_headers,
        opener,
        s2a_base,
        bridge_key["key"],
        passthrough,
        group_id=bridge_key.get("group_id"),
    ):
        print("==> Mock channel changed; waiting for New API channel cache to refresh...")
        time.sleep(2)

    print(f"==> Sticky-session check (header passthrough: {args.passthrough})")
    common = (na_base, client_key, s2a_base, s2a_headers, bridge_key["id"], account_names)
    control, by_header, by_body = run_sticky_rounds(common)

    if len(control) < 2:
        print("INCONCLUSIVE: unpinned requests never changed account, so stickiness cannot be told apart.")
        sys.exit(2)
    failures = []
    if len(by_body) != 1:
        failures.append("prompt_cache_key did not pin one account")
    if passthrough and len(by_header) != 1:
        failures.append("session_id header did not pin one account")

    if passthrough:
        failures.extend(
            verify_manual_channel_without_header_override(
                na_base, na_headers, opener, s2a_base, bridge_key, common
            )
        )

    if failures:
        print("FAIL: " + "; ".join(failures))
        sys.exit(1)
    print("PASS")


if __name__ == "__main__":
    main()
