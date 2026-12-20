# 原始上下文记录（`context_records`）卸载至 Cloudflare R2 / S3 实施方案

> **隐私与合规提示**：Rainuo 开源版默认**关闭**原始上下文记录（`context_setting.enabled = false`），且默认采用 `selective` 模式并启用静态加密（`encrypt_at_rest = true`）。管理员按需显式开启前，应先完善隐私政策并向终端用户明示数据收集范围与保留周期。
>
> **状态**：设计待实施  
> **适用范围**：`new-api/` 后端（`model` / `service` / `controller` / `setting` / `router` / `middleware`）及 `new-api/web/` 管理后台  
> **目标存储**：Cloudflare R2（首选，零出流量费）及任何 S3 兼容对象存储（AWS S3、Backblaze B2、MinIO 等）

---

## 1. 背景与目标（Goals & Non-Goals）

### 1.1 背景痛点
当前 Rainuo 网关的原始上下文记录（`context_records`）将完整的 `request`、`response` 及提取后的 `conversation_json` 直接保存在关系型数据库（`LOG_DB`，生产为 PostgreSQL 16，也支持 MySQL / SQLite / ClickHouse）中：

1. **存储膨胀极快**：单条多轮对话或流式 SSE/WebSocket 响应往往在数十 KB 到数 MB 之间，`context_records` 体积通常占日志库总容量的 **90%–98%**。
2. **托管数据库成本高且难回收**：在托管 PostgreSQL 上，存储与实例规格绑定，大量 `DELETE` 清理过期记录会产生高额 WAL 写入与 VACUUM IO 抖动，且不执行 `VACUUM FULL` / `pg_repack` 磁盘空间无法退还操作系统。
3. **先加密后无法压缩**：目前 [raw_context.go](../new-api/service/raw_context.go#L375-L391) 在启用 `EncryptAtRest` 时直接对明文分别加密，密文熵接近随机，导致存储侧无法压缩。

### 1.2 设计目标（Goals）
- **元数据留库、大文本进 R2**：保留结构化索引、摘要与风控列在数据库中，确保列表页（`OmitBody: true`）、关键词搜索（`search_text` / `preview_text`）及黑名单聚合统计 **0 次 R2 请求**；仅在查看详情、审查拉黑、导出 NDJSON 时按需回读 R2。
- **主链路零阻塞**：复用现有异步批量队列 [raw_context_writer.go](../new-api/service/raw_context_writer.go)（每 200ms 或 64 条一刷），LLM 转发热路径延迟增加为 **0ms**。
- **先压缩再加密**：将载荷统一打包后先执行 `zstd`（或 `gzip`）压缩（文本典型压缩比 **5–10×**），再按 `EncryptAtRest` 配置执行 AES-256-GCM 加密。
- **零停机平滑切换与可逆回退**：历史 DB 数据与 R2 数据可无缝混读；将配置切回 `db` 后新记录立即回落数据库，旧 R2 数据依然可读。
- **清理闭环无泄漏**：单条删除、批量筛选删除及日志保留周期清理同步删除 R2 对象，并配合 Cloudflare R2 Lifecycle Rule 兜底孤儿对象。

### 1.3 非目标（Non-Goals）
- 本方案**不卸载** `logs`（消费计费日志）与 `audit_logs`（审计日志）——两者单行体积小、聚合查询频次高，继续保留在 `DB` / `LOG_DB`（或 ClickHouse）。
- 不向终端用户或公网暴露 R2 Bucket 公开访问权限（所有读取均经管理员鉴权后的后端代理/水合返回）。

---

## 2. 总体架构与数据流

```mermaid
flowchart TB
    subgraph HotPath["转发热路径（零阻塞）"]
        A["Relay / WebSocket 响应结束"] --> B["CaptureRawContext 构建 ContextRecord"]
        B --> C["rawContextWriter 内存队列 (64条 / 200ms)"]
    end

    subgraph AsyncFlush["异步批处理落盘"]
        C --> D{"storage_mode == s3 ?"}
        D -- "否 或 <= inline_max_bytes" --> E["按旧逻辑可选 EncryptAtRest 后写 DB"]
        D -- "是" --> F["JSON打包 -> zstd/gzip压缩 -> 可选 AES-GCM"]
        F --> G["并发 PutObject 至 Cloudflare R2 (8~16并发)"]
        G -- "成功" --> H["置空 Request/Response/ConversationJSON, 写入 payload_object_key"]
        G -- "失败 (fallback_to_db=true)" --> E
        G -- "失败 (fallback_to_db=false)" --> I["标记 payload_storage='failed' 仅留元数据"]
        H --> J["CreateContextRecordsBatch 批量写 LOG_DB"]
        I --> J
        E --> J
        J -- "DB写入失败" --> K["异步补偿 DeleteObjects 清理刚上传对象"]
    end

    subgraph ReadPath["管理员按需读取路径"]
        L["详情页 / 黑名单提取 / NDJSON导出"] --> M["LOG_DB 读取 ContextRecord"]
        M --> N{"payload_storage == 's3' ?"}
        N -- "否" --> O["DecryptContextRecordForView"]
        N -- "是" --> P["进程内短TTL LRU缓存 (60s)"]
        P -- "命中" --> Q["按 view 投影返回"]
        P -- "未命中" --> R["R2 GetObject -> 解密 -> 解压 -> 写入LRU"]
        R --> Q
    end

    subgraph DeletePath["删除与过期清理"]
        S["单条删 / 条件删 / DeleteOldLogBatch"] --> T["先查出待删 payload_object_key"]
        T --> U["删除 LOG_DB 记录"]
        U --> V["分批 S3 DeleteObjects (<=1000/批)"]
        W["R2 Bucket Lifecycle 规则 (保留天数+1)"] -. "兜底清理孤儿对象" .-> V
    end
```

### 职责划分
| 层次 | 保留在 `LOG_DB` | 卸载至 Cloudflare R2 |
|---|---|---|
| 检索与关联 | `id`, `request_id`, `upstream_request_id`, `session_id`, `user_id`, `username`, `token_id`, `token_name`, `model_name`, `channel_id`, `ip`, `status`, `is_stream`, `created_at` | — |
| 摘要与全文检索 | `preview_text` (≤ 512 B), `search_text` (≤ 16 KiB), `request_bytes`, `response_bytes`, `media_stripped`, `truncated` | — |
| 合规与审查 | `risk_level`, `risk_tags`, `risk_summary`, `review_status`, `reviewed_by`, `reviewed_at`, `review_note` | — |
| 对象索引 | `payload_storage`, `payload_object_key`, `payload_encoding` | — |
| 原始大载荷 | *卸载成功时置空 `""`* | `request`, `response`, `conversation_json` |

---

## 3. 数据模型与数据库迁移

### 3.1 `model.ContextRecord` 新增字段
在 [context_record.go](../new-api/model/context_record.go#L105-L138) 结构体中新增 3 个字段：

```go
PayloadStorage   string `json:"payload_storage" gorm:"type:varchar(16);index;default:''"`
PayloadObjectKey string `json:"payload_object_key" gorm:"type:varchar(512);default:''"`
PayloadEncoding  string `json:"payload_encoding" gorm:"type:varchar(32);default:''"`
```

### 3.2 各数据库方言迁移
1. **PostgreSQL / MySQL / SQLite**：
   `model.MigrateContextRecords()`（[context_record.go](../new-api/model/context_record.go#L190-L196)）非 ClickHouse 分支已执行 `LOG_DB.AutoMigrate(&ContextRecord{})`，重启自动补齐列与索引，**无需人工停机迁移**。
   *注意*：为确保已有大表加列无锁阻塞，PostgreSQL 11+ 对带常量 `DEFAULT ''` 的 `ADD COLUMN` 为瞬时元数据操作（`O(1)`）；索引若历史表极大，可先建索引（生产建议在低峰期 `CREATE INDEX CONCURRENTLY idx_context_records_payload_storage ON context_records (payload_storage);`）。
2. **ClickHouse**：
   同步更新 [context_record.go](../new-api/model/context_record.go#L168-L229) 中的 `clickHouseContextRecordCreateTableSQL` 与 `ALTER TABLE context_records ADD COLUMN IF NOT EXISTS` 列表：
   - `payload_storage String DEFAULT ''`
   - `payload_object_key String DEFAULT ''`
   - `payload_encoding String DEFAULT ''`

### 3.3 向后兼容状态矩阵
| `payload_storage` | 含义 | 读取行为 |
|---|---|---|
| `""` 或 `"db"` | 历史数据 / 未卸载 / 小载荷内联 / 降级回写 DB | 走现有 `DecryptContextRecordForView`，不访问 R2 |
| `"s3"` | 正文已成功卸载到 R2（或兼容 S3） | 通过 `payload_object_key` 从缓存或 R2 拉取并解码 |
| `"failed"` | R2 上传失败且 `s3_fallback_to_db=false` | 正文缺失，详情接口明确返回空正文并提示状态，列表/检索/审核不受影响 |

---

## 4. 对象键规范、载荷信封格式与 R2 成本评估

### 4.1 对象键命名规范（每条记录 1 个对象）
```text
<key_prefix>/<YYYY>/<MM>/<DD>/<request_id>-<8位随机hex>.ctx
```
示例：`contexts/2026/12/04/202612040150119823410023-a9f3c21b.ctx`

- **为何不把 `conversation_json` 和 `request/response` 拆成 2 个对象**：
  Cloudflare R2 按操作次数计费时，**Class A（PutObject）为 \$4.50/百万次**（每月前 100 万次免费），而 **Class B（GetObject）仅 \$0.36/百万次**（前 1000 万次免费）、**DeleteObject 免费**。
  若拆成 2 个对象，写入 Class A 成本直接翻倍；合并为单对象并通过本地短 TTL LRU 缓存复用读取，写入和删除成本均最优。
- **随机后缀必要性**：同一 `request_id` 在罕见重试/测试场景下若出现重复快照，随机后缀可避免对象键覆盖导致旧快照丢失或误删。

### 4.2 载荷信封格式与编解码顺序
1. **信封 JSON 结构**（版本化，便于未来演进）：
   ```go
   type ContextPayloadEnvelope struct {
       Version          int    `json:"v"` // 固定为 1
       Request          string `json:"request,omitempty"`
       Response         string `json:"response,omitempty"`
       ConversationJSON string `json:"conversation_json,omitempty"`
   }
   ```
2. **强制先压缩、再加密**：
   - **当 `storage_mode == "s3"` 且允许卸载时**，在 `CaptureRawContext`（[raw_context.go](../new-api/service/raw_context.go#L375-L391)）先跳过 DB 字段逐列加密，将明文交给 `rawContextWriter` 统一打包：
     `Marshal JSON` → **`zstd`（推荐，Level 3）或 `gzip` 压缩** → **若 `EncryptAtRest == true`，调用 `common.EncryptSecret`（或复用其 AES-256-GCM 密文块）加密**。
   - 相比原实现先加密再存库，文本/SSE JSON 体积可压缩 **5–10 倍**。
   - **若 R2 上传失败且 `s3_fallback_to_db == true`**：在回退写 DB 前，补做与当前一致的逐列 `common.EncryptSecret` 加密并设置 `Encrypted = true`、`PayloadStorage = "db"`，确保安全策略不降级。
   - `PayloadEncoding` 取值规范：`none`、`gzip`、`zstd`、`none+aesgcm`、`gzip+aesgcm`、`zstd+aesgcm`。
3. **小体积内联阈值（`s3_inline_max_bytes`）**：
   - 默认 `0`（只要开启 `s3` 模式即全部卸载到 R2）；
   - 若请求量极大且包含大量极短错误响应（如 401/429 几百字节），可设为 `2048`：当 `len(Request)+len(Response)+len(ConversationJSON) <= 2048` 时直接走 DB 存储，可砍掉大量无谓的 Class A PUT 费用。

### 4.3 Cloudflare R2 成本估算（按 5–10× 压缩后平均每条 8 KB 估算）
| 月记录数 | 原始总大小 | R2 压缩后存储 (30天) | 存储费 (\$0.015/GB) | PUT 费 (\$4.50/1M, 扣1M免费) | 预估月总成本 |
|---:|---:|---:|---:|---:|---:|
| 100 万条 | ~60 GB | ~8 GB | \$0.12 | \$0（免费额度内） | **< \$0.20 / 月** |
| 500 万条 | ~300 GB | ~40 GB | \$0.60 | \$18.00 | **~ \$18.60 / 月** |
| 2000 万条 | ~1.2 TB | ~160 GB | \$2.40 | \$85.50 | **~ \$87.90 / 月** |

---

## 5. 核心模块设计与代码改动清单

### 5.1 依赖清单（[go.mod](../new-api/go.mod)）
- **已有可直接复用**：
  - `github.com/aws/aws-sdk-go-v2 v1.41.5`
  - `github.com/aws/aws-sdk-go-v2/credentials v1.19.10`
  - `github.com/klauspost/compress v1.18.7`（直接提供 `zstd` 编解码，无额外引入）
  - `github.com/samber/hot v0.11.0`（与项目其他内存缓存一致，可用于短 TTL 详情 LRU 缓存）
- **需新增 1 个官方 S3 子包**：
  - `github.com/aws/aws-sdk-go-v2/service/s3`

#### R2 + `aws-sdk-go-v2` 关键兼容性配置
新版 `aws-sdk-go-v2/service/s3` 默认启用灵活校验和计算，部分 S3 兼容服务（包括 Cloudflare R2）在特定版本下会对默认 `CRC32` trailer / checksum 头报错。初始化 S3 Client 时**必须显式配置**：
```go
s3.New(s3.Options{
    Region:                       region, // R2 固定填 "auto"
    BaseEndpoint:                 aws.String(endpoint), // https://<ACCOUNT_ID>.r2.cloudflarestorage.com
    Credentials:                  credentials.NewStaticCredentialsProvider(accessKeyID, secretAccessKey, ""),
    UsePathStyle:                 forcePathStyle, // 建议默认 true
    RequestChecksumCalculation:   aws.RequestChecksumCalculationWhenRequired,
    ResponseChecksumValidation:   aws.ResponseChecksumValidationWhenRequired,
    HTTPClient:                   pooledHTTPClient, // 设置 10s 超时与连接池复用
})
```

### 5.2 新增存储抽象层：`new-api/service/context_payload_store.go`
```go
type ContextPayloadStore interface {
    Put(ctx context.Context, key string, data []byte, contentType string) error
    Get(ctx context.Context, key string) ([]byte, error)
    DeleteBatch(ctx context.Context, keys []string) error // 内部按 <=1000 个切片调用 DeleteObjects
    Ping(ctx context.Context) error                       // Put 临时探测键 -> Get 校验 -> Delete 清理
}
```
核心职责：
1. **客户端缓存与热更新**：根据配置指纹（`endpoint|region|bucket|ak|sk_hash|path_style`）懒加载并复用 `s3.Client`，配置修改后自动重建连接，避免每次写入重新分配 HTTP 连接池。
2. **信封编解码**：`EncodeContextPayload(record, compression, encrypt bool)` 与 `DecodeContextPayload(raw []byte, encoding string)`。
3. **短 TTL 详情读缓存（`samber/hot`）**：
   - 按 `payload_object_key` 缓存解压解密后的 `ContextPayloadEnvelope`（TTL 60s，条目上限如 256 条或按字节上限 32–64 MiB 控制，单条超大如 > 4 MiB 不入缓存）。
   - **收益**：前端详情弹窗先请求 `?view=conversation`，用户点击「原始请求/响应」Tab 再请求 `?view=raw` 时，第二次直接命中内存，省掉重复 R2 GET。
4. **统一的读水合函数**：
   - `HydrateContextRecord(ctx context.Context, record *model.ContextRecord) error`
   - `HydrateContextRecordForView(ctx context.Context, record *model.ContextRecord, view model.ContextRecordView) error`
   - 分支逻辑：
     - `PayloadStorage == "" || PayloadStorage == "db"`：透传调用现有 `DecryptContextRecordForView(record, view)`。
     - `PayloadStorage == "failed"`：直接返回 `nil`（不覆盖、不报错，前端展示提示）。
     - `PayloadStorage == "s3"`：查缓存或 `Get` R2 对象 → 解码 → **仅按 `view` 填充目标字段**（`conversation` 只填 `ConversationJSON`，`raw` 只填 `Request`/`Response`，`full` 全部填充）。

### 5.3 配置与热更新：`new-api/setting/operation_setting/context_setting.go` & `model/option.go`
在 `ContextSetting` 与 `OptionMap` 中增加如下配置项（同时支持可选环境变量兜底，方便生产直接用 `docker-compose.yml` 托管密钥）：

| Option Key | 字段名 | 默认值 | 环境变量覆盖（可选） | 说明 |
|---|---|---|---|---|
| `context_setting.storage_mode` | `StorageMode` | `"db"` | `CONTEXT_STORAGE_MODE` | `"db"` \| `"s3"` |
| `context_setting.s3_endpoint` | `S3Endpoint` | `""` | `CONTEXT_S3_ENDPOINT` | R2 为 `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `context_setting.s3_region` | `S3Region` | `"auto"` | `CONTEXT_S3_REGION` | R2 填 `auto` |
| `context_setting.s3_bucket` | `S3Bucket` | `""` | `CONTEXT_S3_BUCKET` | 私有 Bucket 名称 |
| `context_setting.s3_key_prefix` | `S3KeyPrefix` | `"contexts"` | `CONTEXT_S3_KEY_PREFIX` | 对象路径前缀 |
| `context_setting.s3_access_key_id` | `S3AccessKeyId` | `""` | `CONTEXT_S3_ACCESS_KEY_ID` | R2 Access Key ID |
| `context_setting.s3_secret_access_key` | `S3SecretAccessKey` | `""` | `CONTEXT_S3_SECRET_ACCESS_KEY` | 入库时 `common.EncryptSecret` 加密；读取接口返回脱敏哨兵（如 `""` + `has_s3_secret: true`）；保存为空时不覆盖原密钥 |
| `context_setting.s3_force_path_style` | `S3ForcePathStyle` | `true` | `CONTEXT_S3_FORCE_PATH_STYLE` | R2 / MinIO 建议开启 |
| `context_setting.s3_compression` | `S3Compression` | `"zstd"` | `CONTEXT_S3_COMPRESSION` | `"zstd"` \| `"gzip"` \| `"none"` |
| `context_setting.s3_inline_max_bytes` | `S3InlineMaxBytes` | `0` | `CONTEXT_S3_INLINE_MAX_BYTES` | 小于此字节数的载荷直接存 DB |
| `context_setting.s3_fallback_to_db` | `S3FallbackToDb` | `true` | `CONTEXT_S3_FALLBACK_TO_DB` | R2 上传失败是否回退写 DB |

> **安全注意**：`Option` 表在 `/api/option/` 返回或 `model/option.go` 同步时需确保 `context_setting.s3_secret_access_key` 不以明文回传前端，遵循项目现有的敏感 Option 脱敏与加密规范。

### 5.4 异步写入路径改造
涉及文件：[raw_context.go](../new-api/service/raw_context.go)、[raw_context_writer.go](../new-api/service/raw_context_writer.go)

1. **`CaptureRawContext`（[raw_context.go](../new-api/service/raw_context.go#L375-L423)）**：
   - 增加辅助标志（或直接传入当前 `StorageMode` / `InlineMaxBytes`）：当确定本批将尝试走 S3 卸载时，暂不在此处对 `reqBody` / `respBody` / `convJSON` 分别调用 `EncryptSecret`，保留明文并在 `record` 上标记需要加密（或由 `rawContextWriter` 在刷盘时读取最新 `SnapshotContextSetting()` 决定）。
2. **`rawContextWriter.flushAll()`（[raw_context_writer.go](../new-api/service/raw_context_writer.go#L135-L154)）**：
   - 在 `CreateContextRecordsBatch(batch)` 之前调用 `offloadContextRecordsBatch(ctx, batch)`：
     - 过滤出需要上云的记录（`StorageMode == "s3"` 且配置完整且正文大小 `> InlineMaxBytes`）。
     - 使用有界并发（例如 `errgroup` / semaphore 限制 **12 个并发**，单条上传 `context.WithTimeout(..., 8*time.Second)`）打包压缩加密并执行 `store.Put(key, encodedBytes)`。
     - **上传成功**：记录 `key` 至 `uploadedKeys`，将 `PayloadStorage = "s3"`、`PayloadObjectKey = key`、`PayloadEncoding = encoding`，并清空 `Request = ""`、`Response = ""`、`ConversationJSON = ""`、`Encrypted = false`（或保留 `Encrypted` 表示对象内已加密，需在编解码语义中明确：推荐用 `PayloadEncoding` 含 `+aesgcm` 标识对象内加密，`Encrypted` 专指 DB 列加密，互不混淆）。
     - **上传失败**：
       - 若 `s3_fallback_to_db == true`：若全局 `EncryptAtRest == true` 则补做逐列 `EncryptSecret` 加密后落 DB（`PayloadStorage = "db"`）；
       - 若 `s3_fallback_to_db == false`：置空正文、标记 `PayloadStorage = "failed"` 落库并输出告警日志。
   - 若随后 `model.CreateContextRecordsBatch(batch)` 返回错误：立即异步调用 `store.DeleteBatch(bgCtx, uploadedKeys)` 补偿删除，避免产生孤儿对象。

### 5.5 读取路径全量替换（列出全部调用点）
1. **`model/context_record.go`**：
   - 修改 [GetContextRecordByIdWithView](../new-api/model/context_record.go#L452-L484)：无论 `view` 为 `conversation`、`raw` 还是 `full`，**`Omit(...)` 绝不能排除 `payload_storage`、`payload_object_key`、`payload_encoding`**（这 3 个字段默认包含在 struct 中，只需确保不被 Omit）。
2. **`controller/log.go`**：
   - `writeContextRecordPage`（L288）：仅当 `!filter.OmitBody` 时调用 `service.HydrateContextRecord(ctx, r)`（列表页 `OmitBody == true` 零开销）。
   - `GetContextRecord`（L435）：改为 `service.HydrateContextRecordForView(ctx, record, view)`（在 `GetContextRecord` 内支持 `context.Canceled` / 499 与超时映射）。
   - `ReviewContextRecord`（L541）：改为 `service.HydrateContextRecord(ctx, record)`，确保基于上下文加入会话黑名单时能读到 R2 中的 `request`/`conversation_json`。
   - `ExportContextRecords`（L638）：改为 `service.HydrateContextRecord(ctx, record)`；针对大批量导出，可在 `StreamContextRecords` 外层或辅助缓冲中做 **4–8 并发预取**，避免串行 GET 拖慢导出。
3. **`controller/conversation_blacklist.go`**：
   - `GetConversationBlacklistContexts`（L231）：当非 `OmitBody` 时改为 `service.HydrateContextRecord(ctx, item.ContextRecord)`。
   - `GetConversationBlacklistContextRecord`（L340）：改为 `service.HydrateContextRecord(ctx, record)`。

### 5.6 删除与定期清理同步回收
涉及文件：[model/context_record.go](../new-api/model/context_record.go)、[service/context_payload_store.go](../new-api/service/context_payload_store.go)

参照现有 `RegisterContextRecordFlushHook` 的无循环依赖模式（`model` 不直接依赖 `service`）：
1. 在 `model/context_record.go` 新增钩子注册：
   ```go
   func RegisterContextRecordObjectDeleteHook(fn func(ctx context.Context, keys []string))
   ```
2. 在以下 3 处删除逻辑中，先查出 `payload_storage = 's3' AND payload_object_key <> ''` 的 `payload_object_key` 切片，待 DB 行删除成功后触发钩子（钩子内投递给有界后台协程或同步带 10s 超时执行 `store.DeleteBatch`，单批不超过 1000 个 key）：
   - `DeleteContextRecordById(id, userId)`（L620）
   - `DeleteContextRecords(filter)`（L656）
   - `deleteOldContextRecordsBatch(ctx, targetTimestamp, limit)`（L696，由 `DeleteOldLogBatch` 周期调用）
3. **ClickHouse 注意事项**：在 ClickHouse 分支执行 `ALTER TABLE context_records DELETE ...` 之前先查询匹配的 `payload_object_key`（分批拉取上限如每次 1000 条循环清理），删完表后再触发 `DeleteBatch`。

### 5.7 管理接口与前端 UI
1. **后端接口**（[api-router.go](../new-api/router/api-router.go)、[access_token_routes.go](../new-api/middleware/access_token_routes.go)）：
   - 新增 `POST /api/option/context_storage/test`（`RootAuth()`，并在 `access_token_routes.go` 声明 `system:write` 或 `accessTokenSessionRule`，确保 `router/access_token_scope_test.go` 校验通过）。
   - 支持直接传入表单未保存的草稿参数测试（若密钥留空则复用已持久化的密文密钥），执行 Put → Get 字节比对 → Delete，返回耗时（ms）与错误信息。
2. **前端页面**：
   - [log-settings-section.tsx](../new-api/web/src/features/system-settings/maintenance/log-settings-section.tsx)：在「原始上下文设置」卡片增加「存储模式（Database / S3 & Cloudflare R2）」切换、Endpoint / Region / Bucket / Key Prefix / Access Key / Secret Key（密码框+已配置占位）、压缩算法、内联阈值、失败兜底开关，以及「测试连接」按钮。
   - [raw-context-detail-dialog.tsx](../new-api/web/src/features/usage-logs/components/raw-context-detail-dialog.tsx)：展示 `payload_storage` 徽标（`DB` / `R2 (S3)` / `Failed`）与编码格式（`zstd` / `zstd+aesgcm`）。
   - 更新 7 份语言文件（`en`/`fr`/`ja`/`ru`/`vi`/`zh`/`zh-TW`）。

---

## 6. Cloudflare R2 侧配置与安全清单

1. **创建 Bucket**：
   - 登录 Cloudflare Dashboard → **R2 Object Storage** → **Create bucket**。
   - 命名建议：`rainuo-context-prod`。
   - **Location Hint**：选择 **Western North America (WNAM)**（贴近洛杉矶网关 `144.34.138.22`，最小化上传延迟）。
   - **Public access**：保持完全关闭（禁止开启 `r2.dev` 子域和公开自定义域名）。
2. **签发最小权限 API Token**：
   - R2 → **Manage R2 API Tokens** → **Create API Token**。
   - Permissions：**Object Read & Write**。
   - Specify bucket(s)：**仅勾选 `rainuo-context-prod`**，TTL 按安全策略设定或永久有效。
   - 记录 `Access Key ID`、`Secret Access Key` 以及 S3 Endpoint：`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`。
3. **配置 Lifecycle Rule（必配安全网）**：
   - 进入 `rainuo-context-prod` → **Settings** → **Object lifecycle rules** → **Add rule**。
   - Prefix：`contexts/`
   - Action：**Delete uploaded objects** → **After N days**（设为 `系统日志保留天数 + 1`，例如保留 30 天则设为 31 天）。
   - 作用：彻底兜底进程崩溃、补偿删除失败或 ClickHouse TTL 自动淘汰产生的任何孤儿对象。

---

## 7. 存量历史数据迁移方案（可选 Phase 3）

若迁移前 PostgreSQL 的 `context_records` 已积累大量历史数据，按以下安全流程迁移：

1. **新增限流搬迁任务 / CLI 子命令**（`--migrate-context-to-s3` 或后台 SystemTask）：
   - 按主键游标（`WHERE id > last_id AND payload_storage IN ('', 'db') AND (request <> '' OR response <> '' OR conversation_json <> '') ORDER BY id ASC LIMIT 100`）分批读取。
   - 若原记录 `Encrypted == true`，先解密再按新信封「先压缩后加密」打包上传 R2。
   - 原子条件更新 DB：
     ```sql
     UPDATE context_records
     SET payload_storage = 's3',
         payload_object_key = $1,
         payload_encoding = $2,
         request = '',
         response = '',
         conversation_json = '',
         encrypted = false
     WHERE id = $3 AND payload_storage IN ('', 'db');
     ```
   - 每批之间 `time.Sleep(100ms)` 限流，避免打满线上 DB IOPS 或触发 R2 突发限流。
2. **回收 PostgreSQL 物理磁盘空间**：
   - 搬迁完成后，普通 `VACUUM` 只能释放空间供 PG 内部复用；如需将磁盘归还宿主机，推荐使用 **`pg_repack`** 在线无锁重组 `context_records` 表，或在维护窗口执行 `VACUUM FULL context_records;`。

---

## 8. 测试与验收矩阵

| 测试层级 | 覆盖场景 | 预期结果 |
|---|---|---|
| 单元测试（Mock S3） | `Encode`/`Decode`（`none`/`gzip`/`zstd` × 明文/`EncryptAtRest`） | 字节级无损还原；开启 `EncryptAtRest` 时压缩后密文体积明显小于原逐列加密 |
| 单元测试（Writer） | 批量 64 条并发上传成功、部分失败（`fallback_to_db=true` vs `false`）、DB 写入失败触发补偿删除 | 回退 DB 记录仍加密可读；DB 失败后 Mock S3 内无残留对象 |
| 单元测试（Read/LRU） | 混读历史 DB 记录 + 新 S3 记录；连续调用 `view=conversation` 与 `view=raw` | 第二次切换 `view` 命中进程内 LRU，Mock S3 `Get` 计数仅为 1 |
| 单元测试（Delete） | `DeleteContextRecordById`、`DeleteContextRecords`、`deleteOldContextRecordsBatch`（含 >1000 条切片） | DB 行与对应 S3 key 全部被分批清除 |
| 单元测试（API/Router） | `POST /api/option/context_storage/test` 权限、Secret 脱敏、空白密码保留、`access_token_scope_test.go` | 未授权 403；GET 接口绝不返回明文 `s3_secret_access_key` |
| 集成测试（R2 Staging） | 使用真实 Cloudflare R2 测试 Bucket 跑通写→查→导出→删及 `Ping` | `aws-sdk-go-v2` 无 checksum 头兼容错误，单次详情加载 < 150ms |

### 可观测性指标建议
上线后通过日志或指标关注以下信号：
- `raw_context_writer` 队列丢弃计数（`queue full`）；
- R2 `PutObject` / `GetObject` / `DeleteObjects` 成功率与 P95 耗时；
- `fallback_to_db` 触发次数（异常飙升说明 R2 凭证失效或网络抖动）；
- 平均压缩率（`original_bytes / encoded_bytes`）。

---

## 9. 分阶段实施排期与灰度上线 / 回滚 Runbook

### 分阶段实施
1. **Phase 1 — 后端核心闭环**：引入 `service/s3` 依赖、实现 `context_payload_store.go`、扩展 `ContextRecord` 表结构、改造写入/水合/删除链路、补齐 Mock S3 单测。
2. **Phase 2 — 配置与管理后台**：完善 `context_setting` 密文保存与脱敏、新增「测试连接」接口与前端设置表单、详情页显示存储标签与 7 国语言 i18n。
3. **Phase 3 — 存量搬迁与磁盘回收（按需）**：运行限流迁移工具清理历史 `context_records` 正文，执行 `pg_repack` / `VACUUM FULL`。

### 灰度上线步骤
1. 先在 Cloudflare R2 建好私有 Bucket、API Token 及 Lifecycle Rule。
2. 升级 `new-api` 二进制/镜像（此时 `storage_mode` 默认仍为 `db`，零行为变化，先完成 `context_records` 加列）。
3. 在管理后台填入 R2 凭证（或通过 `.env` 注入 `CONTEXT_S3_*`），点击 **「测试连接」** 确认 Put/Get/Delete 全部通过。
4. 将 `storage_mode` 切换为 `s3`（建议初期保持 `s3_fallback_to_db = true`）。
5. 发起一轮真实对话请求：确认 `context_records` 表中对应新行 `payload_storage = 's3'`、`request`/`response`/`conversation_json` 为空，并在管理后台正常打开「对话视图」与「原始数据视图」及执行「删除」。

### 零停机回滚 Runbook
- 若线上出现 R2 故障或延迟异常：立即在管理后台将 `storage_mode` 切回 **`db`**（或修改环境变量重启 `new-api`）。
- 切换瞬间起所有新请求正文直接落回数据库；此前已卸载至 R2 的记录在 R2 恢复后仍可正常读取，整个过程无需回退数据库结构。
