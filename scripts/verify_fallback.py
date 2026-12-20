#!/usr/bin/env python3
"""
Verifies priority fallback from a Sub2API pool channel to a lower-priority
channel, and that a failing pool is not hit more than once per request.

  Client -> New API -> [priority 10] Sub2API mock-pool (2 accounts) -> Mock Upstream
                    -> [priority  0] direct channel ------------------> Mock Upstream

The mock upstream fails only requests made with pool account keys, so each case
shows where a request ended up and how many upstream calls it cost. Uses the
isolated mock pool only; needs New API's RetryTimes >= 1 (provision_relay.py
sets it).
"""
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import CREDS_PATH, ENV_PATH, ROOT_DIR, http_json, load_env, newapi_login, sub2api_login  # noqa: E402
from verify_sticky import MOCK_CHANNEL, MOCK_MODEL, items_of, setup_newapi_channel, setup_sub2api  # noqa: E402

FALLBACK_CHANNEL = "Mock-Direct兜底"
FALLBACK_KEY = "sk-direct-fallback"
POOL_KEY_PART = "mock-openai"
POOL_PRIORITY = 10
SUB2API_PID_PATH = os.path.join(ROOT_DIR, "runtime", "pids", "sub2api.pid")
SUB2API_LOG_PATH = os.path.join(ROOT_DIR, "runtime", "logs", "sub2api.log")


def setup_fallback(na_base, headers, opener, mock_base, group_id=None):
    """Returns (changed, pool_channel_id, fallback_channel_id)."""
    _, res = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=headers, opener=opener)
    channels = {c["name"]: c for c in items_of(res)}
    changed = False
    if FALLBACK_CHANNEL not in channels:
        _, added = http_json(
            f"{na_base}/api/channel/",
            "POST",
            {
                "mode": "single",
                "channel": {
                    "name": FALLBACK_CHANNEL,
                    "type": 1,
                    "key": FALLBACK_KEY,
                    "base_url": mock_base,
                    "models": MOCK_MODEL,
                    "group": "default",
                    "groups": ["default"],
                    "priority": 0,
                    "weight": 0,
                },
            },
            headers=headers,
            opener=opener,
        )
        if not added.get("success"):
            raise RuntimeError(f"Failed to add fallback channel: {added}")
        _, res = http_json(f"{na_base}/api/channel/?p=1&page_size=100", "GET", headers=headers, opener=opener)
        channels = {c["name"]: c for c in items_of(res)}
        changed = True
    pool = channels[MOCK_CHANNEL]
    if pool.get("priority") != POOL_PRIORITY or pool.get("auto_ban") != 0:
        http_json(
            f"{na_base}/api/channel/",
            "PUT",
            {"id": pool["id"], "priority": POOL_PRIORITY, "auto_ban": 0},
            headers=headers,
            opener=opener,
        )
        changed = True
    if group_id:
        try:
            cur_settings = json.loads(pool.get("settings") or "{}")
        except ValueError:
            cur_settings = {}
        if cur_settings.get("sub2api_group_id") != group_id:
            http_json(
                f"{na_base}/api/pool/channels/{pool['id']}/config",
                "PUT",
                {"sub2api_group_id": group_id},
                headers=headers,
                opener=opener,
            )
            changed = True
    return changed, pool["id"], channels[FALLBACK_CHANNEL]["id"]


def stop_sub2api():
    if os.name == "nt":
        # Bash job PIDs are MSYS2-internal and meaningless to Windows APIs;
        # terminate the pool process by image name instead.
        subprocess.run(
            ["taskkill", "/F", "/T", "/IM", "sub2api.exe"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        return
    if not os.path.exists(SUB2API_PID_PATH):
        raise RuntimeError(f"Missing {SUB2API_PID_PATH}")
    pid = int(open(SUB2API_PID_PATH, "r", encoding="utf-8").read().strip())
    try:
        os.kill(pid, signal.SIGTERM)
        for _ in range(40):
            time.sleep(0.1)
            os.kill(pid, 0)
    except ProcessLookupError:
        pass


def ensure_sub2api_running():
    cmd = [os.path.join(ROOT_DIR, "scripts", "start.sh")]
    if os.name == "nt":
        # Windows has no shebang support; run the script through Git Bash.
        cmd = ["bash"] + cmd
    subprocess.run(
        cmd,
        check=True,
        stdout=subprocess.DEVNULL,
    )


class Harness:
    def __init__(self, env):
        self.env = env
        self.s2a_base = f"http://127.0.0.1:{env['SUB2API_PORT']}"
        self.na_base = f"http://127.0.0.1:{env['NEWAPI_PORT']}"
        self.mock_base = f"http://127.0.0.1:{env['MOCK_UPSTREAM_PORT']}"
        with open(CREDS_PATH, "r", encoding="utf-8") as f:
            self.client_key = json.load(f)["new_api"]["client_api_key"]
        self.s2a_headers, _ = sub2api_login(env, self.s2a_base)
        self.na_headers, self.opener = newapi_login(env, self.na_base)
        self.account_ids = []

    def send_with_trace(self, fail_status=None):
        """Returns (client_status, pool_hits, fallback_hits, use_channels, sub2api_chat_hits)."""
        log_offset = os.path.getsize(SUB2API_LOG_PATH) if os.path.exists(SUB2API_LOG_PATH) else 0
        probe_id = uuid.uuid4().hex[:12]
        content = f"mock-probe={probe_id}"
        if fail_status:
            content += f" mock-fail={POOL_KEY_PART}:{fail_status}"
        req = urllib.request.Request(
            f"{self.na_base}/v1/chat/completions",
            data=json.dumps({"model": MOCK_MODEL, "messages": [{"role": "user", "content": content}]}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.client_key}"},
            method="POST",
        )
        request_id = ""
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                status = resp.status
                request_id = resp.headers.get("X-Oneapi-Request-Id", "")
                resp.read()
        except urllib.error.HTTPError as e:
            status = e.code
            request_id = e.headers.get("X-Oneapi-Request-Id", "") if e.headers else ""
            e.read()

        _, hits = http_json(f"{self.mock_base}/__hits/{probe_id}")
        pool_hits = sum(1 for k in hits["keys"] if POOL_KEY_PART in k)
        fallback_hits = len(hits["keys"]) - pool_hits

        sub2api_chat_hits = 0
        if os.path.exists(SUB2API_LOG_PATH):
            with open(SUB2API_LOG_PATH, "r", encoding="utf-8", errors="replace") as f:
                f.seek(log_offset)
                added_log = f.read()
            for line in added_log.splitlines():
                if "http request completed" in line and '"/v1/chat/completions"' in line:
                    sub2api_chat_hits += 1

        use_channels = []
        if request_id:
            for _ in range(20):
                _, logs = http_json(
                    f"{self.na_base}/api/log/?p=1&page_size=5&request_id={request_id}",
                    headers=self.na_headers,
                    opener=self.opener,
                )
                rows = items_of(logs)
                if rows:
                    other = json.loads(rows[0].get("other") or "{}")
                    use_channels = [int(x) for x in (other.get("admin_info", {}).get("use_channel") or [])]
                    break
                time.sleep(0.1)

        return status, pool_hits, fallback_hits, use_channels, sub2api_chat_hits

    def send(self, fail_status=None):
        status, pool_hits, fallback_hits, _, _ = self.send_with_trace(fail_status=fail_status)
        return status, pool_hits, fallback_hits

    def get_pool_channel_status(self, channel_id):
        _, st = http_json(f"{self.na_base}/api/pool/status", headers=self.na_headers, opener=self.opener)
        for ch in st["data"]["channels"]:
            if ch["id"] == channel_id:
                return ch
        return {}

    def set_schedulable(self, schedulable):
        for account_id in self.account_ids:
            http_json(
                f"{self.s2a_base}/api/v1/admin/accounts/{account_id}/schedulable",
                "POST",
                {"schedulable": schedulable},
                headers=self.s2a_headers,
            )

    def heal_pool(self):
        """Clears account error state and waits out Sub2API's failure cooldown."""
        ensure_sub2api_running()
        self.s2a_headers, _ = sub2api_login(self.env, self.s2a_base)
        for account_id in self.account_ids:
            http_json(f"{self.s2a_base}/api/v1/admin/accounts/{account_id}/recover-state", "POST", {}, headers=self.s2a_headers)
        self.set_schedulable(True)
        # Sub2API still skips an account+model for a while after failures.
        # Two straight pool-served requests mean the pool is back.
        served = 0
        for _ in range(90):
            _, pool_hits, _ = self.send()
            served = served + 1 if pool_hits else 0
            if served >= 2:
                return
            time.sleep(2)
        raise RuntimeError("Mock pool did not recover from its failure cooldown")


def main():
    env = load_env(ENV_PATH)
    h = Harness(env)
    bridge_key, account_names = setup_sub2api(h.s2a_base, h.s2a_headers, h.mock_base)
    h.account_ids = list(account_names)
    changed = setup_newapi_channel(
        h.na_base,
        h.na_headers,
        h.opener,
        h.s2a_base,
        bridge_key["key"],
        True,
        group_id=bridge_key.get("group_id"),
    )
    fb_changed, pool_ch_id, fallback_ch_id = setup_fallback(
        h.na_base,
        h.na_headers,
        h.opener,
        h.mock_base,
        group_id=bridge_key.get("group_id"),
    )
    if changed or fb_changed:
        print("==> Channels changed; waiting for New API channel cache to refresh...")
        time.sleep(2)

    pool_size = len(h.account_ids)
    failures = []

    def check(label, result, want_status, want_fallback, max_pool_hits):
        status, pool_hits, fallback_hits = result
        ok = status == want_status and fallback_hits == want_fallback and pool_hits <= max_pool_hits
        print(f"  {'ok  ' if ok else 'FAIL'} {label:<42} client={status} pool_hits={pool_hits} fallback_hits={fallback_hits}")
        if not ok:
            failures.append(label)

    print("==> [1/3] Standard priority fallback check")
    try:
        h.heal_pool()
        check("healthy pool", h.send(), 200, 0, 1)
        for upstream_status in (500, 429, 401):
            h.heal_pool()
            check(f"pool accounts return {upstream_status}", h.send(upstream_status), 200, 1, pool_size)

        print("\n==> [2/3] Pool exhausted -> snapshot skip from 2nd request -> auto recovery")
        h.heal_pool()
        h.set_schedulable(False)

        # Request #1 hits Sub2API (503 no accounts), falls back, and triggers reactive snapshot refresh.
        st1, p1, f1, uc1, s2a1 = h.send_with_trace()
        ok1 = st1 == 200 and f1 == 1 and p1 == 0 and pool_ch_id in uc1
        print(f"  {'ok  ' if ok1 else 'FAIL'} {'exhausted req #1 (reactive refresh)':<42} client={st1} use_channel={uc1} sub2api_hits={s2a1}")
        if not ok1:
            failures.append("exhausted req #1")

        # Wait briefly for async reactive snapshot goroutine to persist available_accounts=0.
        for _ in range(25):
            if h.get_pool_channel_status(pool_ch_id).get("available_accounts") == 0:
                break
            time.sleep(0.1)

        # Requests #2 and #3 must skip the pool channel completely (never hitting Sub2API).
        for idx in (2, 3):
            st_n, p_n, f_n, uc_n, s2a_n = h.send_with_trace()
            ok_n = (
                st_n == 200
                and f_n == 1
                and p_n == 0
                and uc_n == [fallback_ch_id]
                and s2a_n == 0
            )
            print(f"  {'ok  ' if ok_n else 'FAIL'} {f'exhausted req #{idx} (skipped pool)':<42} client={st_n} use_channel={uc_n} sub2api_hits={s2a_n}")
            if not ok_n:
                failures.append(f"exhausted req #{idx} did not skip pool")

        # Restore schedulable=True and verify scheduled snapshot task automatically brings traffic back to pool.
        h.set_schedulable(True)
        recovered_exhausted = False
        for _ in range(45):
            time.sleep(1)
            st_r, p_r, f_r, uc_r, _ = h.send_with_trace()
            if st_r == 200 and p_r == 1 and f_r == 0 and uc_r == [pool_ch_id]:
                recovered_exhausted = True
                break
        print(f"  {'ok  ' if recovered_exhausted else 'FAIL'} {'pool restored -> traffic returns to pool':<42} use_channel={uc_r if recovered_exhausted else 'timeout'}")
        if not recovered_exhausted:
            failures.append("traffic did not return after pool accounts re-enabled")

        print("\n==> [3/3] Sub2API stopped -> passive circuit breaker skip from 2nd request -> auto recovery")
        # Ensure pool snapshot is healthy (available_accounts > 0) before stopping Sub2API
        # so Request #1 tests sudden Sub2API outage + passive circuit breaker opening.
        if not recovered_exhausted:
            http_json(f"{h.na_base}/api/channel/update_balance/{pool_ch_id}", "GET", headers=h.na_headers, opener=h.opener)
        stop_sub2api()

        # Request #1 fails to dial Sub2API, falls back, and immediately opens the passive circuit breaker.
        st_d1, p_d1, f_d1, uc_d1, _ = h.send_with_trace()
        cb_state = h.get_pool_channel_status(pool_ch_id).get("circuit_state")
        ok_d1 = st_d1 == 200 and f_d1 == 1 and p_d1 == 0 and pool_ch_id in uc_d1 and cb_state == "open"
        print(f"  {'ok  ' if ok_d1 else 'FAIL'} {'sub2api down req #1 (opens circuit)':<42} client={st_d1} use_channel={uc_d1} circuit={cb_state}")
        if not ok_d1:
            failures.append("sub2api down req #1")

        # Requests #2 and #3 must immediately skip the open circuit without touching pool_ch_id.
        for idx in (2, 3):
            st_dn, p_dn, f_dn, uc_dn, _ = h.send_with_trace()
            ok_dn = st_dn == 200 and f_dn == 1 and p_dn == 0 and uc_dn == [fallback_ch_id]
            print(f"  {'ok  ' if ok_dn else 'FAIL'} {f'sub2api down req #{idx} (skipped pool)':<42} client={st_dn} use_channel={uc_dn}")
            if not ok_dn:
                failures.append(f"sub2api down req #{idx} did not skip pool")

        # Restart Sub2API and verify half-open probe + snapshot recovery automatically return traffic to pool.
        ensure_sub2api_running()
        h.s2a_headers, _ = sub2api_login(env, h.s2a_base)
        recovered_down = False
        for _ in range(45):
            time.sleep(1)
            st_dr, p_dr, f_dr, uc_dr, _ = h.send_with_trace()
            if st_dr == 200 and p_dr == 1 and f_dr == 0 and uc_dr == [pool_ch_id]:
                recovered_down = True
                break
        cb_after = h.get_pool_channel_status(pool_ch_id).get("circuit_state")
        print(f"  {'ok  ' if recovered_down else 'FAIL'} {'sub2api restarted -> traffic returns':<42} use_channel={uc_dr if recovered_down else 'timeout'} circuit={cb_after}")
        if not recovered_down:
            failures.append("traffic did not return after Sub2API restarted")
    finally:
        h.heal_pool()

    if failures:
        print("FAIL: " + "; ".join(failures))
        sys.exit(1)
    print("PASS")


if __name__ == "__main__":
    main()
