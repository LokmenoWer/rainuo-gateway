#!/usr/bin/env python3
"""
Local Codex OAuth Callback & Live 2FA Onboarding Assistant on http://localhost:1455
- Serves /auth/callback (Sub2API's DefaultRedirectURI) to auto-import Codex OAuth tokens into Sub2API's openai-pool.
- Computes live RFC 6238 6-digit TOTP codes for both accounts so login in a visible browser takes seconds.
- Includes a 1-click full-pipeline test (Client -> New API :3000 -> Sub2API :8080 -> Real Codex Pool).
"""
import base64
import hashlib
import hmac
import html
import json
import os
import socket
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, "runtime", ".env")
CREDS_PATH = os.path.join(ROOT_DIR, "runtime", "credentials.json")
PORT = 1455
REDIRECT_URI = f"http://localhost:{PORT}/auth/callback"

def load_env():
    env = {}
    if not os.path.exists(ENV_PATH):
        return env
    with open(ENV_PATH, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k] = v
    return env


_DEFAULT_ENV = load_env()

ACCOUNTS = [
    {
        "slot": 1,
        "label": "第 1 张 Codex 账号",
        "email": os.environ.get(
            "CODEX_ACC1_EMAIL",
            _DEFAULT_ENV.get("CODEX_ACC1_EMAIL", "account1@example.com"),
        ),
        "password": os.environ.get("CODEX_ACC1_PASSWORD", "<imported>"),
        "totp_secret": os.environ.get("CODEX_ACC1_TOTP", ""),
    },
    {
        "slot": 2,
        "label": "第 2 张 Codex 账号",
        "email": os.environ.get(
            "CODEX_ACC2_EMAIL",
            _DEFAULT_ENV.get("CODEX_ACC2_EMAIL", "account2@example.com"),
        ),
        "password": os.environ.get("CODEX_ACC2_PASSWORD", "<imported>"),
        "totp_secret": os.environ.get("CODEX_ACC2_TOTP", ""),
    },
]

# state -> {"session_id": str, "slot": int, "email": str, "auth_url": str}
PENDING_STATES = {}


def totp_now(secret: str):
    cleaned = secret.strip().replace(" ", "").upper()
    pad = (-len(cleaned)) % 8
    if pad:
        cleaned += "=" * pad
    key = base64.b32decode(cleaned, casefold=True)
    now = int(time.time())
    counter = now // 30
    rem = 30 - (now % 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code:06d}", rem


def http_json(url, method="GET", data=None, headers=None, timeout=30):
    h = {"Content-Type": "application/json", "User-Agent": "rainuo-oauth-helper/1.0"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code}: {raw}") from e


def get_sub2api_context():
    env = load_env()
    creds = json.load(open(CREDS_PATH, "r", encoding="utf-8"))
    s2a_base = f"http://127.0.0.1:{env['SUB2API_PORT']}"
    _, login = http_json(
        f"{s2a_base}/api/v1/auth/login",
        "POST",
        {"email": env["SUB2API_ADMIN_EMAIL"], "password": env["SUB2API_ADMIN_PASSWORD"]},
    )
    headers = {"Authorization": f"Bearer {login['data']['access_token']}"}
    return env, creds, s2a_base, headers


def list_imported_openai_accounts():
    _, _, s2a_base, headers = get_sub2api_context()
    _, res = http_json(f"{s2a_base}/api/v1/admin/accounts?page=1&page_size=100", "GET", headers=headers)
    items = res["data"]["items"] if isinstance(res["data"], dict) and "items" in res["data"] else res["data"]
    return [a for a in items if a.get("platform") == "openai"]


def generate_slot_oauth_url(slot: int):
    _, creds, s2a_base, headers = get_sub2api_context()
    proxy_id = creds["sub2api"]["proxy_id"]
    _, res = http_json(
        f"{s2a_base}/api/v1/admin/openai/generate-auth-url",
        "POST",
        {"proxy_id": proxy_id, "redirect_uri": REDIRECT_URI},
        headers=headers,
    )
    auth_url = res["data"]["auth_url"]
    session_id = res["data"]["session_id"]
    parsed = urllib.parse.urlparse(auth_url)
    qs = urllib.parse.parse_qs(parsed.query)
    state = qs.get("state", [""])[0]
    acc = next((a for a in ACCOUNTS if a["slot"] == slot), ACCOUNTS[0])
    PENDING_STATES[state] = {
        "session_id": session_id,
        "slot": slot,
        "email": acc["email"],
        "auth_url": auth_url,
    }
    return auth_url, session_id, state


def complete_oauth_callback(code: str, state: str):
    info = PENDING_STATES.get(state)
    if not info:
        raise RuntimeError("未找到匹配的 OAuth state（可能服务重启或链接已过期），请返回 http://localhost:1455 重新点击授权按钮。")
    _, creds, s2a_base, headers = get_sub2api_context()
    proxy_id = creds["sub2api"]["proxy_id"]
    group_id = creds["sub2api"]["openai_group_id"]

    _, created = http_json(
        f"{s2a_base}/api/v1/admin/openai/create-from-oauth",
        "POST",
        {
            "session_id": info["session_id"],
            "code": code,
            "state": state,
            "redirect_uri": REDIRECT_URI,
            "proxy_id": proxy_id,
            "concurrency": 10,
            "priority": 1,
            "group_ids": [group_id],
        },
        headers=headers,
        timeout=60,
    )
    PENDING_STATES.pop(state, None)
    return created["data"]


PAGE_HTML = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>Sub2API Codex 号池授权与联调助手</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #e2e8f0; max-width: 900px; margin: 28px auto; padding: 0 20px; }
  h1 { font-size: 22px; margin-bottom: 6px; color: #f8fafc; }
  .sub { color: #94a3b8; font-size: 14px; margin-bottom: 20px; line-height: 1.6; }
  .banner { background: #064e3b; border: 1px solid #10b981; color: #d1fae5; padding: 12px 16px; border-radius: 10px; margin-bottom: 18px; display: none; }
  .err { background: #7f1d1d; border-color: #ef4444; color: #fee2e2; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 18px 20px; margin-bottom: 16px; }
  .card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .badge-wait { background: #334155; color: #cbd5e1; }
  .badge-ok { background: #065f46; color: #6ee7b7; }
  .row { display: flex; align-items: center; gap: 10px; margin: 8px 0; font-size: 14px; flex-wrap: wrap; }
  .label { width: 85px; color: #94a3b8; }
  code { background: #0f172a; padding: 5px 10px; border-radius: 6px; color: #38bdf8; font-size: 14px; }
  .totp { font-size: 20px; font-weight: 700; letter-spacing: 3px; color: #fbbf24; }
  button, a.btn { cursor: pointer; background: #2563eb; color: #fff; border: none; padding: 7px 13px; border-radius: 7px; font-size: 13px; text-decoration: none; display: inline-block; }
  button.sec { background: #334155; color: #e2e8f0; }
  button.green, a.green { background: #059669; }
  button:hover, a.btn:hover { opacity: 0.92; }
  pre { background: #020617; border: 1px solid #1e293b; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 13px; color: #a7f3d0; }
  input[type=text] { flex: 1; background: #0f172a; border: 1px solid #334155; color: #f8fafc; padding: 7px 10px; border-radius: 6px; font-size: 13px; }
</style>
</head>
<body>
  <h1>Sub2API × New API — Codex 号池一键授权与联调台</h1>
  <div class="sub">
    由于 <code>auth.openai.com</code> 启用了 Cloudflare 真人验证，请在当前浏览器完成登录。<br/>
    登录成功后浏览器会自动跳回 <code>http://localhost:1455/auth/callback</code>，本服务将自动完成 PKCE 换取 Token、绑定本地出站代理并挂载到 <code>openai-pool</code> 号池！
  </div>
  <div id="banner" class="banner"></div>
  <div id="cards"></div>

  <div class="card">
    <div class="card-head">
      <strong>备选：手动粘贴回调 URL（若在无痕窗口/其他浏览器端未自动跳转时使用）</strong>
    </div>
    <div class="row">
      <input id="manualUrl" type="text" placeholder="粘贴形如 http://localhost:1455/auth/callback?code=...&state=... 的完整地址" />
      <button onclick="submitManual()">手动提交导入</button>
    </div>
  </div>

  <div class="card">
    <div class="card-head">
      <strong>全链路实测：Client → New API (:3000) → Sub2API (:8080) → Codex 真实号池</strong>
      <button class="green" onclick="runE2E()">🚀 发送 gpt-5.4 真机测试请求</button>
    </div>
    <pre id="testOut">导入至少 1 张 Codex 账号后，点击右上角按钮即可发起全链路实测。</pre>
  </div>

<script>
const params = new URLSearchParams(location.search);
if (params.get('imported')) {
  const b = document.getElementById('banner');
  b.style.display = 'block';
  b.textContent = '✅ 成功导入并激活 Codex 账号：' + params.get('imported') + '（已自动绑定本地出站代理与 openai-pool 分组）';
} else if (params.get('error')) {
  const b = document.getElementById('banner');
  b.style.display = 'block';
  b.className = 'banner err';
  b.textContent = '❌ 导入失败：' + params.get('error');
}

async function copyText(txt, btn) {
  await navigator.clipboard.writeText(txt);
  const old = btn.textContent;
  btn.textContent = '已复制 ✓';
  setTimeout(() => btn.textContent = old, 1200);
}

async function copyAuthLink(slot, btn) {
  btn.textContent = '生成中...';
  const r = await fetch('/api/auth-url?slot=' + slot);
  const d = await r.json();
  await navigator.clipboard.writeText(d.auth_url);
  btn.textContent = '已复制授权链接 ✓（请去无痕窗口粘贴访问）';
  setTimeout(() => btn.textContent = '复制授权链接（无痕窗口用）', 3000);
}

async function refreshStatus() {
  const r = await fetch('/api/status');
  const d = await r.json();
  const wrap = document.getElementById('cards');
  wrap.innerHTML = d.accounts.map(a => `
    <div class="card">
      <div class="card-head">
        <strong>${a.label}</strong>
        <span class="badge ${a.imported ? 'badge-ok' : 'badge-wait'}">
          ${a.imported ? '✅ 已导入 Sub2API (ID: ' + a.account_id + ', 状态: ' + a.status + ')' : '⏳ 待浏览器授权'}
        </span>
      </div>
      <div class="row">
        <span class="label">登录邮箱</span>
        <code>${a.email}</code>
        <button class="sec" onclick='copyText(${JSON.stringify(a.email)}, this)'>复制邮箱</button>
      </div>
      <div class="row">
        <span class="label">登录密码</span>
        <code>${a.password}</code>
        <button class="sec" onclick='copyText(${JSON.stringify(a.password)}, this)'>复制密码</button>
      </div>
      <div class="row">
        <span class="label">2FA 动态码</span>
        <code class="totp">${a.totp}</code>
        <span style="color:#94a3b8;font-size:12px;">(${a.rem}s 后刷新)</span>
        <button class="sec" onclick='copyText(${JSON.stringify(a.totp)}, this)'>复制 6 位验证码</button>
      </div>
      <div class="row" style="margin-top:14px;">
        <a class="btn green" href="/start?slot=${a.slot}" target="_blank">🔑 直接打开 OpenAI 授权登录</a>
        <button class="sec" onclick="copyAuthLink(${a.slot}, this)">复制授权链接（无痕窗口用）</button>
      </div>
    </div>
  `).join('');
}

async function submitManual() {
  const val = document.getElementById('manualUrl').value.trim();
  if (!val) return;
  const r = await fetch('/api/manual-callback', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({callback_url: val})
  });
  const d = await r.json();
  if (d.ok) {
    alert('导入成功：' + d.name);
    location.href = '/?imported=' + encodeURIComponent(d.name);
  } else {
    alert('导入失败：' + d.error);
  }
}

async function runE2E() {
  const out = document.getElementById('testOut');
  out.textContent = '正在请求 http://localhost:3000/v1/chat/completions (model: gpt-5.4) ...';
  const r = await fetch('/api/test-relay', {method: 'POST'});
  const d = await r.json();
  out.textContent = JSON.stringify(d, null, 2);
}

refreshStatus();
setInterval(refreshStatus, 2000);
</script>
</body>
</html>
"""


class DualStackServer(ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[codex-oauth-helper] {fmt % args}", flush=True)

    def _json(self, status: int, obj: dict):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _html(self, status: int, content: str):
        raw = content.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _redirect(self, location: str):
        self.send_response(302)
        self.send_header("Location", location)
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if parsed.path == "/health":
            self._json(200, {"status": "ok"})
            return

        if parsed.path == "/":
            self._html(200, PAGE_HTML)
            return

        if parsed.path == "/api/status":
            imported = list_imported_openai_accounts()
            by_email = {}
            for item in imported:
                em = (item.get("name") or "").lower()
                extra_em = str((item.get("extra") or {}).get("email", "")).lower()
                cred_em = str((item.get("credentials") or {}).get("email", "")).lower()
                for k in (em, extra_em, cred_em):
                    if k:
                        by_email[k] = item

            out = []
            for acc in ACCOUNTS:
                code, rem = totp_now(acc["totp_secret"])
                match = by_email.get(acc["email"].lower())
                out.append(
                    {
                        "slot": acc["slot"],
                        "label": acc["label"],
                        "email": acc["email"],
                        "password": acc["password"],
                        "totp": code,
                        "rem": rem,
                        "imported": match is not None,
                        "account_id": match["id"] if match else None,
                        "status": match["status"] if match else None,
                    }
                )
            self._json(200, {"accounts": out, "total_openai_accounts": len(imported)})
            return

        if parsed.path == "/api/auth-url":
            slot = int(qs.get("slot", ["1"])[0])
            auth_url, session_id, state = generate_slot_oauth_url(slot)
            self._json(200, {"auth_url": auth_url, "session_id": session_id, "state": state})
            return

        if parsed.path == "/start":
            slot = int(qs.get("slot", ["1"])[0])
            auth_url, _, _ = generate_slot_oauth_url(slot)
            self._redirect(auth_url)
            return

        if parsed.path == "/auth/callback":
            if "error" in qs:
                err_msg = qs.get("error_description", qs.get("error", ["OAuth error"]))[0]
                self._redirect("/?error=" + urllib.parse.quote(err_msg))
                return
            code = qs.get("code", [""])[0]
            state = qs.get("state", [""])[0]
            try:
                created = complete_oauth_callback(code, state)
                self._redirect("/?imported=" + urllib.parse.quote(created.get("name", "Codex Account")))
            except Exception as e:
                self._redirect("/?error=" + urllib.parse.quote(str(e)))
            return

        self._html(404, f"Not found: {html.escape(parsed.path)}")

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        body = json.loads(raw.decode("utf-8")) if raw else {}

        if self.path == "/api/manual-callback":
            cb = body.get("callback_url", "")
            parsed = urllib.parse.urlparse(cb)
            qs = urllib.parse.parse_qs(parsed.query)
            code = qs.get("code", [""])[0]
            state = qs.get("state", [""])[0]
            try:
                created = complete_oauth_callback(code, state)
                self._json(200, {"ok": True, "name": created.get("name"), "account": created})
            except Exception as e:
                self._json(400, {"ok": False, "error": str(e)})
            return

        if self.path == "/api/test-relay":
            creds = json.load(open(CREDS_PATH, "r", encoding="utf-8"))
            na_url = creds["new_api"]["console_url"]
            na_key = creds["new_api"]["client_api_key"]
            try:
                st, res = http_json(
                    f"{na_url}/v1/chat/completions",
                    "POST",
                    {
                        "model": "gpt-5.4",
                        "messages": [{"role": "user", "content": "请简短回复：确认 Codex 号池经 Sub2API 与 New API 中转成功！"}],
                    },
                    headers={"Authorization": f"Bearer {na_key}"},
                    timeout=90,
                )
                self._json(st, res)
            except Exception as e:
                self._json(500, {"error": str(e)})
            return

        self._json(404, {"error": "unknown endpoint"})


if __name__ == "__main__":
    srv = DualStackServer(("::", PORT), Handler)
    print(f"[codex-oauth-helper] Listening on http://localhost:{PORT}", flush=True)
    srv.serve_forever()
