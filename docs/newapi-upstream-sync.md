# New API 上游同步指南（Layered Upstream Sync）

Rainuo 的 `new-api/` 目录基于上游 [`QuantumNous/new-api`](https://github.com/QuantumNous/new-api.git) 构建，并在其上叠加了两类定制：

1. **后端核心定制（`core`）**：Sub2API 号池渠道（Type=59）、熔断器与容量统计、上下文原文采集与清理、成本对账模型、个人 + 企业双模式多级代理分销与邀请码引擎（`affiliate_setting` / `agent_profiles` / `agent_relations` / `invite_codes` / `affiliate_commissions` / `agent_applications` / `agent_members` / `agent_quota_allocations` / `affiliate_payouts`）、访问令牌路由作用域及 `SystemName = "Rainuo"` 品牌常量。
2. **前端设计语言重构（`web`）**：**Mist & Prism（雾白与矿绿棱镜）** / **Lyber Neo-Brutalist** 视觉与用户侧体验重构，以及号池管理页面（`web/src/features/pool/`）和多级代理与推广中心（`web/src/features/affiliate/`、`web/src/features/agents/`）。

为避免前端重度改版阻塞后端上游安全补丁与协议适配，Rainuo 采用**分层作用域 + 双水位线（Dual-Watermark）**同步机制，核心工具为 [`scripts/sync_newapi_upstream.py`](../scripts/sync_newapi_upstream.py)，状态与作用域配置位于 [`new-api/.upstream-sync.json`](../new-api/.upstream-sync.json)。

---

## 1. 分层架构与作用域划分

| 作用域（`--scope`） | 对应水位线 | 覆盖路径范围 | 排除 / 保护范围 |
| :--- | :--- | :--- | :--- |
| `core` | `watermarks.core` | `new-api/` 下所有非前端文件（Go 代码、独立模块 `relaykit/` 与 `tokenkit/`、`plugins/`、`i18n/`、`docker*` 等） | `new-api/web/`、`new-api/.upstream-sync.json` |
| `web-admin` | `watermarks.web` | 管理后台功能与路由：`channels/`、`task-plugins/`、`system-settings/`、`users/`、`usage-logs/`、`models/`、`model-pricing/`、`redemption-codes/`、`redemptions/`、`topup-logs/`、`wallet/`、`system-info/`、`system-update/`、`performance-metrics/`、`subscriptions/`、`security/` 及对应 `_authenticated/` 路由 | **Mist & Prism 品牌/用户侧及 Rainuo 独占功能保护路径**：`web/src/styles/rainuo.css`、`web/src/styles/theme.css`、`web/src/features/home/`、`web/src/features/auth/`、`web/src/features/dashboard/`、`web/src/features/pricing/`、`web/src/features/pool/`、`web/src/features/affiliate/`、`web/src/features/agents/`、`web/src/features/about/`、`web/src/features/docs/`、`web/src/routes/_authenticated/pool/`、`web/src/routes/_authenticated/affiliate/`、`web/src/routes/_authenticated/agents/`、`web/src/features/system-settings/billing/affiliate-settings-section.tsx` |
| `web-all` | `watermarks.web` | `new-api/web/` 下全部文件 | `web/src/features/pool/`、`web/src/features/affiliate/`、`web/src/features/agents/`、`web/src/features/docs/`、`web/src/routes/_authenticated/pool/`、`web/src/routes/_authenticated/affiliate/`、`web/src/routes/_authenticated/agents/`、`web/src/routes/docs/`、`web/src/features/system-settings/billing/affiliate-settings-section.tsx`、`web/src/styles/rainuo.css` |
| `all` | `watermarks.core` + `watermarks.web` | `core` + `web-all` 组合 | 同上各自排除规则 |

> **品牌与合规边界**：同步过程必须保留 `QuantumNous` 与 `new-api` 的原有版权声明、开源协议、`NOTICE`、README 归属与 Go module 路径，同时保护 `new-api/common/constants.go` 中的 `SystemName = "Rainuo"`。

---

## 2. 双水位线机制（Dual-Watermark Rationale）

`new-api/.upstream-sync.json` 记录仓库溯源基线与两条彼此独立的上游水位线：

- **Rainuo 初始导入提交**：`392a980be0035c57055df63a14cf2162bc383845`
- **初始上游基线提交**：`579573ac74513736e83842b6ed243c261de16dd4`（`2026-11-11T05:48:49Z`）
- **`watermarks.core`**：独立跟踪后端与非 `web/` 文件已同步到的上游 commit / tag 与时间。
- **`watermarks.web`**：独立跟踪前端管理控制台（或全量前端）已同步到的上游 commit / tag 与时间。

**设计动机**：

1. **脏工作区隔离**：`--apply` 默认只阻止**所选 `--scope` 内部**存在未提交改动的文件。当 `new-api/web/` 正在进行 Mist & Prism 改版并保留大量未提交改动时，`--scope core` 完全不受影响，`new-api/web/` 也不会被任何操作触碰。
2. **独立推进节奏**：后端可高频跟进上游 `v1.0.0-rc.*` 协议与插件更新并只推进 `watermarks.core`，`watermarks.web` 保持在原水位线等待前端就绪后再单独合并。
3. **幂等检查**：同步对比时以上游 `BASE`（`watermarks[layer].commit`）、上游 `TARGET` 与本地文件（干净文件读 `HEAD:new-api/<path>`，脏文件读工作区磁盘）做三方比对；已合入并提交的变更再次 `--check` 会报告 0 待合并项。

---

## 3. 核心同步标准作业程序（SOP）

### Step 1：配置上游远端并执行干跑检查（`--check`）

```bash
# 可选：显式配置 newapi-upstream 远端（--check / --apply 也会自动执行）
python3 scripts/sync_newapi_upstream.py --ensure-remote

# 检查 core 层到最新语义化 tag（或指定 --target v1.0.0-rc.50）
python3 scripts/sync_newapi_upstream.py --check --scope core --target latest-tag

# 机器可读 JSON 输出
python3 scripts/sync_newapi_upstream.py --check --scope core --target v1.0.0-rc.50 --json
```

`--check` 不会写入任何工作区文件，并将变更分类为：
- `fast_forward_add` / `fast_forward_modify` / `fast_forward_delete`：Rainuo 未修改过，可直接快进（保留 `100755`/`100644` 权限位，删除时自动清理空父目录）。
- `already_identical`：本地内容与目标一致，跳过。
- `three_way_clean`：双方均修改但无行级冲突（已通过 `git merge-file -p` 校验）。
- `three_way_conflict`：存在行级冲突并附带冲突 hunk 数。
- `delete_modify_conflict`：一侧删除而另一侧修改，需人工裁决。

### Step 2：应用同步（`--apply`）

```bash
python3 scripts/sync_newapi_upstream.py --apply --scope core --target v1.0.0-rc.50
```

- **若 0 冲突**：工具自动写入合并结果并更新 `watermarks.core`，返回退出码 `0`。
- **若存在冲突**：工具使用 `git merge-file -L rainuo -L upstream-base -L upstream-<target>` 写入冲突标记，**不会**推进水位线，并以退出码 `2` 列出冲突路径与后续步骤。

### Step 3：解决冲突与代码规范检查

1. 逐一检查冲突文件，确保 **Rainuo 定制逻辑与上游新特性同时保留**，删除所有 `<<<<<<<`、`=======`、`>>>>>>>` 冲突标记。
2. 对所有修改的 Go 文件执行 `gofmt -w`。
3. 核对 `new-api/AGENTS.md` 规范：根模块业务代码禁止直接调用 `encoding/json` 进行编解码，必须使用 `common.Marshal` / `common.Unmarshal`；`relaykit/` 使用 `kitutil.*`。

### Step 4：校验 Rainuo 不变量（`--verify-invariants`）

```bash
python3 scripts/sync_newapi_upstream.py --verify-invariants
```

该命令校验全部 15 项核心契约（16 个检查项，含品牌常量、13 处核心触点符号/路由、10 个 Rainuo 独占文件存在性以及非 `web/` 零冲突标记）。

### Step 5：Go 模块构建、单测与数据库验证

详见第 6 节验证清单，全部通过后再推进水位线。

### Step 6：更新水位线并分域提交

```bash
# 仅推进 core 水位线，保留 watermarks.web 不变
python3 scripts/sync_newapi_upstream.py --update-watermark --scope core --target v1.0.0-rc.50

# 再次验证 core 无待同步变更且 web-admin 水位线仍留在基线
python3 scripts/sync_newapi_upstream.py --check --scope core --target v1.0.0-rc.50
python3 scripts/sync_newapi_upstream.py --check --scope web-admin --target v1.0.0-rc.50
```

> **分域提交原则**：使用精确路径暂存（例如 `git add new-api/.upstream-sync.json` 及本次同步涉及的 `new-api/` 非 `web/` 路径），**严禁**执行 `git add new-api/` 或 `git add -A`，避免将 `new-api/web/` 下未就绪的改动混入同步提交。

---

## 4. Rainuo 核心定制区完整映射

以基线 `579573ac` 同步至 `v1.0.0-rc.50` 为例，上游 `core` 层共变更 252 个文件，其中 **19 个重叠触点**（10 个 `three_way_clean` + 9 个 `three_way_conflict`）：

### 4.1 冲突高频触点（9 个 `three_way_conflict`）

| 文件 | Rainuo 必须保留的核心契约 |
| :--- | :--- |
| `new-api/controller/channel.go` | `BuildChannelPoolCapacity`、`redactChannelOtherSettingsSecrets`、`protectChannelOtherSettingsSecrets`、`applyDefaultPoolChannelSettings` |
| `new-api/controller/channel_authz.go` | `channelReadOnlyFields` 中的 `"pool_capacity"`、`clearChannelReadOnlyFields` 对 `PoolCapacity` 的清零，以及与 `model.Channel` 新字段匹配的字段分类集合（受 `TestChannelFieldsAreClassified` 约束） |
| `new-api/controller/relay.go` | `StartRawContextCapture`、`FinishRawContext`、`RecordPoolChannelSuccess`、`RecordPoolChannelFailure`、`UpstreamRetryAfterKey`（并与上游 `requestplugin.Report` 等生命周期共存） |
| `new-api/controller/system_task_handlers.go` | `RegisterScheduledSystemTasks()` 中同时注册 `poolSnapshotHandler{}`、`poolReconcileHandler{}` 与上游新增系统任务处理器 |
| `new-api/model/channel.go` | `Channel` 结构中的 `PoolCapacity *ChannelPoolCapacity` 及 `ChannelPoolCapacity` 定义 |
| `new-api/model/option.go` | `validateOptionValue` 中的 `operation_setting.ValidateContextSetting(key, value)` |
| `new-api/model/system_task.go` | `SystemTaskTypePoolSnapshot`、`SystemTaskTypePoolReconcile` 常量与上游任务类型常量 |
| `new-api/relay/channel/api_request.go` | `doRequest` 失败分支保留 `c.Set(common2.UpstreamTransportErrorKey, err)` |
| `new-api/relaykit/dto/channel_settings.go` | `ChannelOtherSettings` 中的 `Sub2APIGroupID`、`Sub2APIAdminAPIKeyEncrypted` 等 Sub2API 配置字段 |

### 4.2 可自动合并重叠触点（10 个 `three_way_clean`）

| 文件 | Rainuo 定制内容 |
| :--- | :--- |
| `new-api/constant/context_key.go` | `ContextKeyTokenRecordContext` 上下文键 |
| `new-api/controller/channel-billing.go` | 号池渠道计费与余额同步保护 |
| `new-api/controller/channel_upstream_update.go` | 渠道上游模型同步与号池配置守护 |
| `new-api/controller/user.go` | 用户态接口与关联扩展 |
| `new-api/middleware/access_token_routes.go` | `/api/pool/*`（`ops:read` / `ops:write`）与 `/api/log/context*`（`log:read` / `log:write`）访问令牌路由鉴权规则 |
| `new-api/model/channel_cache.go` | 渠道缓存对号池字段的支持 |
| `new-api/model/channel_constraint.go` | 渠道约束扩展 |
| `new-api/model/log.go` | 日志清理中联动 `countOldContextRecords` 与 `deleteOldContextRecordsBatch` |
| `new-api/router/api-router.go` | `/pool` 路由组与 `/log/context` 路由注册 |
| `new-api/service/channel_select.go` | `filtersWithPoolAvailability` 与 `IsPoolChannelRoutable` 号池路由健康度过滤 |

### 4.3 Rainuo 独占文件与额外非冲突触点

- **Rainuo 独占核心文件（`--verify-invariants` 强制校验存在）**：
  - `new-api/controller/pool.go`（及 `pool_test.go`、`context_record_test.go`）
  - `new-api/service/pool_circuit_breaker.go`
  - `new-api/service/pool_ops.go`（及 `pool_ops_test.go`）
  - `new-api/service/pool_reconcile.go`（及 `pool_reconcile_test.go`）
  - `new-api/service/sub2api_pool.go`（及 `sub2api_pool_test.go`）
  - `new-api/service/raw_context.go`（及 `raw_context_test.go`）
  - `new-api/model/context_record.go`（及 `context_record_test.go`）
  - `new-api/model/pool_cost_record.go`
  - `new-api/setting/operation_setting/pool_setting.go`
  - `new-api/setting/operation_setting/context_setting.go`（及 `context_setting_test.go`）
  - **个人 + 企业双模式多级代理分销与邀请码独占文件**：`new-api/setting/operation_setting/affiliate_setting.go`（及 `affiliate_setting_test.go`）、`new-api/model/agent.go`、`new-api/model/agent_enterprise.go`、`new-api/service/affiliate.go`（及 `affiliate_test.go`）、`new-api/service/affiliate_enterprise.go`（及 `affiliate_enterprise_test.go`）、`new-api/service/affiliate_webhook.go`、`new-api/controller/affiliate.go`（及 `affiliate_test.go`）、`new-api/controller/affiliate_enterprise.go`（及 `affiliate_enterprise_test.go`）
- **其他 Rainuo 定制文件**：`new-api/common/constants.go`（`SystemName = "Rainuo"`、`UpstreamRetryAfterKey`、`UpstreamTransportErrorKey`）、`new-api/common/crypto.go`、`new-api/controller/audit.go`、`new-api/controller/log.go`、`new-api/controller/misc.go`（`/api/status` 暴露 `affiliate_enabled` 与 `invite_only_register`）、`new-api/controller/oauth.go` / `wechat.go` / `option.go`（多级邀请绑定与合规校验）、`new-api/controller/token.go`、`new-api/dto/channel_constraints.go`、`new-api/middleware/auth.go`、`new-api/model/main.go`、`new-api/model/token.go`、`new-api/model/token_cache.go`、`new-api/model/topup.go`、`new-api/model/subscription.go`、`new-api/model/user.go`、`new-api/pkg/jsplugin/host.go` 与 `new-api/pluginkit/host.go`（`reservedRouteNamespaces` 与 `newAPIReservedKeys` 中保留 `"pool"`、`"affiliate"`、`"agents"` 以通过 `TestReservedRouteNamespacesCoverConsolePages` 与 `TestNewAPIReservedKeysMatchHostRoutes`）、`new-api/relay/channel/sub2api/*`、`new-api/relaykit/dto/user_settings.go`、`new-api/service/access_token_scope.go` 等。

---

## 5. 后续 `web-admin` 同步流程（前端工作区就绪后）

当 `new-api/web/` 的 Mist & Prism 改动提交完毕、工作区处于干净状态后，按以下顺序同步管理端界面：

1. **检查管理端范围差异**：
   ```bash
   python3 scripts/sync_newapi_upstream.py --check --scope web-admin --target v1.0.0-rc.50
   ```
2. **确认受保护路径未被纳入**：核对 `new-api/.upstream-sync.json` 中 `web-admin` 排除的 Mist & Prism 及 Rainuo 独占路径（`rainuo.css`、`theme.css`、`home/`、`auth/`、`dashboard/`、`pricing/`、`pool/`、`affiliate/`、`agents/`、`about/`、`docs/`、`affiliate-settings-section.tsx`）。
3. **应用并手工合并**：
   ```bash
   python3 scripts/sync_newapi_upstream.py --apply --scope web-admin --target v1.0.0-rc.50
   ```
   合并冲突时保留 Mist & Prism 主题 Token（禁止回退成硬编码色值）与 Rainuo 扩展字段（如渠道中的 `pool_capacity` / Sub2API 字段、日志中的原文上下文查看器）。
4. **重新生成路由清单与多语言字典**：
   ```bash
   cd new-api/web
   bun install --frozen-lockfile
   # 重新生成 routeTree.gen.ts（构建或 dev 启动时触发 TanStack Router 生成）并同步 7 语言 locale
   bun run i18n:sync
   bun run build
   bun test
   ```
5. **推进 `watermarks.web` 并单独提交**：
   ```bash
   python3 scripts/sync_newapi_upstream.py --update-watermark --scope web-admin --target v1.0.0-rc.50
   ```

---

## 6. 同步后完整验证清单

每次同步 `core` 后，必须按顺序完成以下验证（参考 [`new-api/AGENTS.md`](../new-api/AGENTS.md)）：

1. **Rainuo 不变量检查**：
   ```bash
   python3 scripts/sync_newapi_upstream.py --verify-invariants
   ```
2. **`relaykit` 与 `tokenkit` 独立模块验证**（严禁引入根模块依赖，`tokenkit` 严禁依赖 `relaykit`）：
   ```bash
   cd new-api/relaykit && GOWORK=off go build ./... && GOWORK=off go test ./...
   cd new-api/tokenkit && GOWORK=off go build ./... && GOWORK=off go test ./...
   ```
3. **根模块编译与核心包测试**：
   ```bash
   cd new-api && GOWORK=off go build ./...
   cd new-api && GOWORK=off go test ./common/... ./constant/... ./controller/... ./middleware/... ./model/... ./pkg/jsplugin/... ./plugins/... ./relay/... ./router/... ./service/... ./setting/...
   ```
   重点关注 `TestChannelFieldsAreClassified`、`TestAccessToken*`、号池/原文上下文测试及上游新增插件/body-storage 测试。
4. **`new-api/AGENTS.md` 三数据库兼容性矩阵**：
   若同步涉及 `model/`、ORM/驱动升级、迁移逻辑、索引/约束或原生 SQL，**必须**在真实 **SQLite、MySQL >= 5.7.8、PostgreSQL >= 9.6** 上运行启动与双次 `AutoMigrate` 幂等性验证（含独立日志库路径），并记录各数据库版本与执行结果。若当前环境缺少任一数据库实例，必须在交付报告中明确声明未覆盖项作为阻塞/风险提示。
5. **隔离性验证**（仅同步 `core` 时）：
   - `new-api/.upstream-sync.json` 中 `watermarks.web` 保持原提交不变。
   - `git status --porcelain -- new-api/web/` 与 `git diff -- new-api/web/` 与同步前完全一致。

---

## 7. 回滚命令

### 7.1 同步尚未提交（仅在工作区修改）

> **警告**：如果 `new-api/web/` 中存在尚未提交的开发改动，**切勿**运行 `git checkout -- new-api/` 或 `git clean -fd new-api/`！必须排除 `new-api/web/`：

```bash
# 仅还原 new-api/ 下非 web 的已跟踪文件（保留 new-api/web/）
git restore --source=HEAD -- 'new-api/' ':(exclude)new-api/web/'

# 仅清理本次同步新增的未跟踪非 web 文件（先用 -n 干跑确认！）
git clean -nd -- 'new-api/' ':(exclude)new-api/web/'
git clean -fd -- 'new-api/' ':(exclude)new-api/web/'
```

### 7.2 同步已提交到 Git 历史

```bash
# 安全回滚指定同步提交（生成反向提交，保留历史）
git revert <sync_commit_sha>

# 回滚后校验 Rainuo 不变量与水位线
python3 scripts/sync_newapi_upstream.py --verify-invariants
```
