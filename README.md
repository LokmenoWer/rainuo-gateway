<div align="center">

# Rainuo（雨诺）

**统一多协议 AI 模型网关与算力中转栈**

[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](./LICENSE)
[![Upstream: new-api](https://img.shields.io/badge/Based%20on-QuantumNous%2Fnew--api-brightgreen)](https://github.com/QuantumNous/new-api)

</div>

**Rainuo（雨诺）** 是基于 [`QuantumNous/new-api`](https://github.com/QuantumNous/new-api) 二次开发的自托管多协议 AI 模型网关。前端采用 **Mist & Prism（雾白与矿绿棱镜） / Lyber** 设计语言重构，后端集成多协议计量计费网关（`new-api`）与内部算力号池引擎（`Sub2API`，独立进程部署）。

> [!IMPORTANT]
> **合规与合理使用声明**
> - 本项目仅面向合法授权的 AI API 网关、组织内部鉴权、多模型管理、用量统计、成本核算和私有化部署场景。
> - 使用者必须合法取得上游 API Key、账号、模型服务或接口权限，并严格遵守上游服务条款及适用法律法规。
> - 若面向公众提供生成式人工智能服务或 API 转售服务，使用者应自行完成所在司法辖区要求的备案、许可、内容安全、实名、日志留存、税务与上游授权等合规义务。

---

## 核心特性

- **统一多协议网关**：原生兼容 OpenAI Chat Completions（`/v1/chat/completions`）、OpenAI / Codex Responses（`/v1/responses`）、Anthropic Messages（`/v1/messages`）与 Google Gemini（`/v1beta`），支持 SSE 零缓冲流式透传、工具调用、推理块与 Prompt Cache 自动折扣结算。
- **Mist & Prism / Lyber 控制台界面**：重构首页、概览仪表盘、模型广场、文档中心、个人资料、钱包、API 密钥与安全中心，并新增号池管理与推广中心视图。
- **Sub2API 号池深度集成（Type 59）**：
  - 自动透传 `session_id`、`conversation_id` 等会话头，实现多轮对话会话粘性（Sticky Session）；
  - 桥接用户并发与额度自动保障，单账号故障不拖垮整个号池渠道（关闭自动禁用，启用熔断器）；
  - 支持高优先级号池 + 低优先级普通渠道自动兜底（默认重试次数 1）；
  - 基于 `X-Client-Request-ID` / `upstream_request_id` 的逐笔收入与上游成本对账（`scripts/reconcile_costs.py`）。
- **分组路由与订阅权益分离**：独立管理用户分组、路由分组与订阅套餐权益，支持前置套餐、按比例升级及活跃订阅分组鉴权。
- **多级代理与企业合伙人体系**：支持多邀请码管理、组织树谱系、佣金结算、提现审核及企业联名注册/RBAC 工作区。
- **可选的审计与对象存储卸载（默认关闭 / Opt-In）**：提供原始上下文记录、关键词/正则合规检查、密钥泄露特征识别、会话黑名单及 S3 / Cloudflare R2 / 本地磁盘压缩加密卸载能力，默认处于关闭状态以保护终端用户隐私（详见下方[隐私、安全与合规说明](#privacy-and-context-recording)）。
- **分层上游同步引擎**：通过 `scripts/sync_newapi_upstream.py` 与 `new-api/.upstream-sync.json` 维护 `core` 与 `web` 双水位线，在不破坏前端定制的前提下持续跟踪 `QuantumNous/new-api` 更新。

---

## 架构拓扑

```text
客户端 / OpenAI SDK / Codex CLI / Cursor / Claude Code / Cherry Studio
          │
          ▼  (对外统一网关：Rainuo UI、令牌鉴权、模型计费、限流与日志审计)
  Rainuo Gateway (:3000)   ── PostgreSQL (db: newapi) + Redis (db: 1)
          │
          ▼  (原生 Sub2API 渠道 Type=59，支持 /v1/usage 余额同步与多协议透传)
    Sub2API (:8080)        ── PostgreSQL (db: sub2api) + Redis (db: 0)
          │
          ▼  (号池负载均衡调度 + 可选出站代理)
        上游多厂商算力与授权账号池
```

关键运行不变量：

1. **内部隔离**：Sub2API 是内部号池引擎，默认仅监听 `127.0.0.1`，客户端只能经 Rainuo Gateway（`:3000`）访问；如需调整绑定地址请设置 `SUB2API_BIND_HOST`。Sub2API 需保持标准模式（`RUN_MODE=standard`），以确保按分组隔离号池。
2. **会话粘性**：每个 Sub2API 渠道（Type 59）需配置会话头透传（`session_id`、`conversation_id` 等）。运行 `scripts/provision_relay.py` 会自动补齐该规则。
3. **桥接用户上限**：网关流量在 Sub2API 侧统一归属于持有桥接 Key 的用户，`provision_relay.py` 会将其用户级并发设为 `1000` 并在余额偏低时补足；终端用户限流与计费由 Rainuo Gateway 执行。
4. **号池优先与兜底**：Sub2API 渠道优先级默认高于普通兜底渠道；`RetryTimes=1` 表示首次走号池，遇 `502` / `429` / `503` 时切换至下一优先级渠道。
5. **成本对账**：网关将 Sub2API 返回的 `X-Client-Request-ID` 写入消费日志的 `upstream_request_id`，`scripts/reconcile_costs.py` 据此逐条关联计算收入、上游标价成本与毛利。

---

## 目录说明

| 路径 | 说明 |
| :--- | :--- |
| `LICENSE` | GNU Affero General Public License v3.0（AGPLv3）全文 |
| `NOTICE` | Rainuo 修改声明、上游 `new-api` 附加条款（AGPLv3 §7(b)）及第三方/关联项目声明 |
| `new-api/` | Rainuo 定制版网关源码（含 Go 后端、`new-api/web/` 前端与上游许可证文档） |
| `deploy/` | 生产环境 Docker Compose、Dockerfile、Nginx 配置模板、`.env.example` 与初始化脚本 |
| `scripts/` | 一键构建、启停、状态检查、号池配网、成本对账、端到端验证与上游同步脚本 |
| `docs/` | 专项设计文档（[上游同步指南](docs/newapi-upstream-sync.md)、[原始上下文 R2/S3 卸载设计](docs/raw-context-r2-offload.md)） |
| `.env.example` | 本地运行环境变量模板（实际配置保存在已忽略的 `runtime/.env`） |
| `bin/` *(不入库)* | 本地编译生成的 `new-api`（内嵌 Rainuo 前端）与 `sub2api` 可执行文件 |
| `runtime/` *(不入库)* | 本地隔离运行状态（PostgreSQL、Redis、`.env`、`credentials.json`、日志与 PID） |
| `sub2api/` *(不入库)* | 独立拉取的未修改上游 Sub2API 源码仓库（LGPLv3） |

---

## 快速开始

### 1. 本地开发与构建

前置依赖：Go、Bun（或 Node.js）、Python 3、PostgreSQL 16、Redis 8，以及自行准备的 `bin/sub2api` 可执行文件。

```bash
# 1. 复制本地环境变量模板并填入强随机密钥
mkdir -p runtime
cp .env.example runtime/.env

# 2. 一键编译 Rainuo 前端并内嵌打包至 bin/new-api
./scripts/build_newapi.sh

# 3. 启动本地服务栈
./scripts/start.sh

# 4. 查看服务运行状态
./scripts/status.sh
```

前端热更新开发（位于 `new-api/web`）：

```bash
cd new-api/web
bun install --frozen-lockfile
bun run dev
```

### 2. 生产环境部署（Docker Compose + Nginx）

1. 复制 `deploy/.env.example` 为服务器上的 `.env`，修改 `PUBLIC_URL`、`SESSION_COOKIE_TRUSTED_URL`、`SUB2API_ADMIN_EMAIL` 及全部随机密码/密钥。
2. 将构建好的 Linux 二进制文件与许可证文件放置于 `deploy/build/newapi/`（含 `new-api`、`LICENSE`、`NOTICE`、`THIRD-PARTY-LICENSES.md`）与 `deploy/build/sub2api/`（含 `sub2api`、`resources/`、`sub2api-entrypoint.sh`）。
3. 启动编排栈并配置反向代理：

```bash
cd deploy
docker compose --env-file .env up -d --build
```

4. 参考 `deploy/nginx/rainuo-maps.conf` 与 `deploy/nginx/rainuo.conf` 配置域名、TLS 证书及 SSE 零缓冲代理（将示例域名 `example.com` 替换为你的实际域名）。
5. 按需运行幂等初始化脚本（不会强制开启上下文记录）：

```bash
python3 deploy/provision_prod.py --env /opt/rainuo/.env --public-url https://your-domain.example
```

---

## 客户端接入配置

| 协议 / 客户端 | Base URL | 鉴权方式 |
| :--- | :--- | :--- |
| **OpenAI Chat / Responses / Codex CLI / Cursor** | `http://localhost:3000/v1`（或 `https://<你的域名>/v1`） | `Authorization: Bearer sk-...` |
| **Claude Code / Anthropic SDK** | `http://localhost:3000`（或 `https://<你的域名>`） | `x-api-key: sk-...` |
| **Google Gemini SDK** | `http://localhost:3000/v1beta`（或 `https://<你的域名>/v1beta`） | `x-goog-api-key: sk-...` |

在控制台「API 密钥」页面创建子密钥，建议按项目配置额度上限、过期时间、模型白名单与 IP/CIDR 白名单。

---

<a id="privacy-and-context-recording"></a>

## 隐私、安全与合规：上下文记录与会话黑名单

Rainuo 内置了面向自托管运维排障与安全合规审计的「原始上下文记录（Raw Context Recording）」与「会话黑名单（Conversation Blacklist）」模块。考虑到对话内容可能包含高度敏感的数据，开源版本对相关功能采取了**默认关闭（Opt-In）且隐私优先**的策略：

| 配置项 | 开源默认值 | 说明 |
| :--- | :--- | :--- |
| `context_setting.enabled` | `false` | 默认**不记录**任何 API 请求与响应正文 |
| `context_setting.mode` | `selective` | 即使开启，默认也仅记录定向指定的用户/令牌，而非全量流量 |
| `context_setting.record_on_risk` | `false` | 默认不在非目标流量上执行临时风控抓拍 |
| `context_setting.encrypt_at_rest` | `true` | 开启记录时，默认使用 AES-256-GCM 静态加密存储载荷（依赖 `CRYPTO_SECRET`） |
| `context_setting.strip_inline_media` | `true` | 自动剥离超大内联 Base64 媒体数据 |
| `context_setting.detect_secret_leaks` | `true` | 标记潜在 API 密钥/私钥泄露特征 |
| `conversation_blacklist_setting.enabled` | `false` | 默认关闭会话黑名单拦截 |
| `conversation_blacklist_setting.auto_block_on_request_filter` | `false` | 默认不自动拉黑触发过滤规则的会话 |

**如您计划在自托管实例中显式开启上下文记录，强烈建议：**

1. **先告知再开启**：在您的《隐私政策》与《用户服务协议》中明确披露记录范围、用途、访问权限与保存期限，并遵守适用数据保护法规（如《个人信息保护法》、GDPR 等）。
2. **最小化采集**：优先保持 `selective` 模式，仅针对授权调试的令牌或用户开启记录，并合理设置 `max_bytes` 截断上限。
3. **强制加密与外置隔离**：保持 `encrypt_at_rest = true` 并使用强随机 `CRYPTO_SECRET`；大规模部署建议配合私有 S3 / Cloudflare R2 对象存储与生命周期规则自动过期清理（详见 [docs/raw-context-r2-offload.md](docs/raw-context-r2-offload.md)）。
4. **严格限制留存周期**：通过 `log_setting.max_range_days` 及存储生命周期规则定期物理清理过期记录。
5. **保护管理后台与密钥**：限制管理员访问范围、启用 2FA / Passkey，绝不将 `runtime/.env`、`credentials.json` 或 S3 凭证提交至版本控制。

> 依据 AGPLv3 第 13 条要求，上述功能的完整对应源码仍保留在仓库中供审计与自行构建，您也可以根据自身合规需要自行禁用或移除。

---

## 常用运维、验证与上游同步命令

```bash
# 停止全部本地服务
./scripts/stop.sh

# 端到端全链路验证
python3 ./scripts/verify_codex_e2e.py

# 会话粘性验证（使用独立 mock-pool，不触碰真实账号）
python3 ./scripts/verify_sticky.py

# 桥接并发验证
python3 ./scripts/verify_bridge_concurrency.py

# 优先级兜底验证
python3 ./scripts/verify_fallback.py

# 收入与号池成本对账（默认最近 24 小时）
python3 ./scripts/reconcile_costs.py --hours 24

# 本地出站代理配网（可通过 OUTBOUND_PROXY_HOST / OUTBOUND_PROXY_PORT / OUTBOUND_PROXY_NAME 自定义）
python3 ./scripts/prepare_codex_pool.py
```

上游同步（`QuantumNous/new-api`），完整流程请参阅 [docs/newapi-upstream-sync.md](docs/newapi-upstream-sync.md)：

```bash
# 干跑检查 core 层差异与 3-way 冲突分类
python3 scripts/sync_newapi_upstream.py --check --scope core --target v1.0.0-rc.52

# 应用 core 层同步（不会触碰 new-api/web/）
python3 scripts/sync_newapi_upstream.py --apply --scope core --target v1.0.0-rc.52

# 校验 Rainuo 核心不变量与零冲突标记
python3 scripts/sync_newapi_upstream.py --verify-invariants

# 解决冲突并验证构建后，推进 core 水位线
python3 scripts/sync_newapi_upstream.py --update-watermark --scope core --target v1.0.0-rc.52
```

---

## 开源协议与署名声明

本项目采用 **[GNU Affero General Public License v3.0 (AGPLv3)](./LICENSE)** 授权，完整修改声明与第三方许可证信息请参阅 **[NOTICE](./NOTICE)** 及 [new-api/THIRD-PARTY-LICENSES.md](new-api/THIRD-PARTY-LICENSES.md)。

- **上游项目（AGPLv3）**：本项目基于 [QuantumNous/new-api](https://github.com/QuantumNous/new-api) 进行二次开发与界面重构。根据 AGPLv3 第 7(b) 条附加条款，本项目在界面页脚与文档中保留作者署名：
  > `Frontend design and development by New API contributors.`
  > <https://github.com/QuantumNous/new-api>
- **更早期基础项目（MIT）**：`new-api` 基于 [One API](https://github.com/songquanpeng/one-api)（MIT License）构建。
- **对应源码（AGPLv3 §13）**：如果您将修改后的 Rainuo 作为网络服务向公众提供，必须向远程用户提供您当前运行版本的对应源码（Corresponding Source）。本仓库地址：<https://github.com/LokmenoWer/rainuo-gateway>。
- **配套号池引擎（LGPLv3）**：`Sub2API` 作为独立进程部署，其未修改的上游源码目录 `/sub2api/` 不包含在本仓库中；若您分发或组合 `Sub2API`，请单独遵守 LGPLv3 协议要求。

### AI 训练退出偏好声明（Non-Binding AI Training Opt-Out / AIPREF）

> **声明对象**：仅针对 **Anthropic**（包括 `ClaudeBot`、`anthropic-ai` 等爬虫及其模型训练、微调与数据集收录流程）。

作者在此明确表达**非约束性退出偏好（Opt-Out / TDM / AIPREF Preference）**：**反对并拒绝 Anthropic** 将本仓库中的源代码、文档或相关资源用于任何 AI 模型训练、微调或语料数据集收录。

> **AGPLv3 合规说明**：上述声明仅作为非约束性的行业退出偏好信号（Opt-Out / AIPREF），**不构成 [GNU AGPLv3](./LICENSE) 第 7 条或第 10 条意义上的“进一步限制（Further Restrictions）”**，也不变更、缩减或限制 AGPLv3 授予任何人的复制、修改、分发及使用权利。

*English Summary*: The author states a **non-binding opt-out preference (AIPREF / TDM signal)** specifically requesting that **Anthropic** (including `ClaudeBot`, `anthropic-ai`, and its model training/fine-tuning/dataset ingestion pipelines) **not** use this repository's source code, documentation, or assets for AI training or fine-tuning. This notice is a non-binding preference statement only and **does not constitute a further restriction under AGPLv3 Sections 7 or 10**; all rights granted under [LICENSE](./LICENSE) remain unchanged.
