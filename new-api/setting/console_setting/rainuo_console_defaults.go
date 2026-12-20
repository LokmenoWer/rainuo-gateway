package console_setting

// DefaultRainuoAnnouncementsJSON defines the built-in system announcements timeline for Rainuo.
// Each item conforms strictly to validateAnnouncements constraints:
// - content <= 500 UTF-16 characters
// - extra <= 100 UTF-16 characters
// - publishDate in RFC3339 format
// - type in {default, ongoing, success, warning, error}
const DefaultRainuoAnnouncementsJSON = `[
  {
    "id": 1,
    "content": "Rainuo 统一多协议 AI 模型网关全新控制台与文档中心上线：原生支持 /v1/responses、/v1/chat/completions、/v1/messages 与 /v1beta 四大协议，Codex CLI、Claude Code 与 Cursor 零改造直连。",
    "publishDate": "2026-11-13T10:00:00+08:00",
    "type": "success",
    "extra": "前往 /docs 查看 30 秒快速接入指南与计费公式说明。"
  },
  {
    "id": 2,
    "content": "多号池高可用调度引擎完成会话粘性（Sticky Session）升级：自动透传 session_id 与 conversation_id 请求头，长上下文多轮对话稳定命中同一节点缓存，遇 429/5xx 毫秒级无感故障转移。",
    "publishDate": "2026-11-12T15:30:00+08:00",
    "type": "ongoing",
    "extra": "号池渠道默认最高优先级调度，保障生产流量连续性。"
  },
  {
    "id": 3,
    "content": "全线支持模型的 Prompt Cache 自动折扣结算已全面开启：多轮代码仓库检索与长系统提示词命中缓存时，自动按模型缓存读取倍率结算，逐笔账单精确至 $0.000001。",
    "publishDate": "2026-11-10T11:00:00+08:00",
    "type": "success",
    "extra": "可在「使用日志」详情弹窗中核对每次调用的缓存命中 Token 明细。"
  },
  {
    "id": 4,
    "content": "API 子密钥安全护栏支持独立配置额度上限、过期时间、IP/CIDR 白名单与允许调用的模型列表。建议研发团队为不同微服务、CI 流水线及本地终端分别签发最小权限密钥。",
    "publishDate": "2026-11-08T09:30:00+08:00",
    "type": "default",
    "extra": "前往「API 密钥」页面即可创建或编辑作用域护栏。"
  },
  {
    "id": 5,
    "content": "安全与合规提醒：请使用环境变量（如 RAINUO_API_KEY）注入密钥，切勿将 sk- 密钥或账户凭证提交至公开 Git 仓库或客户端代码中。如怀疑密钥泄露，请立即禁用并轮换新密钥。",
    "publishDate": "2026-11-05T18:00:00+08:00",
    "type": "warning",
    "extra": "系统已启用密钥泄露特征识别与异常并发保护机制。"
  }
]`

// DefaultRainuoFAQJSON defines the built-in FAQ items for Rainuo.
// Each item conforms strictly to validateFAQ constraints:
// - question <= 200 UTF-16 characters
// - answer <= 1000 UTF-16 characters
const DefaultRainuoFAQJSON = `[
  {
    "id": 1,
    "question": "如何快速将 Codex CLI、Claude Code 或 Cursor 接入 Rainuo？",
    "answer": "在「API 密钥」页创建 ` + "`sk-`" + ` 密钥后，直接配置对应客户端即可，无需任何中转插件：\n- **OpenAI SDK / Codex CLI / Cursor**：Base URL 填 ` + "`<网关地址>/v1`" + `\n- **Claude Code / Anthropic SDK**：Base URL 填 ` + "`<网关地址>`" + `（自动挂载 ` + "`/v1/messages`" + `）\n- **Google Gemini SDK**：Endpoint 填 ` + "`<网关地址>/v1beta`" + `\n具体命令片段可在首页「30 秒接入工作台」或 ` + "`/docs`" + ` 一键复制。"
  },
  {
    "id": 2,
    "question": "Rainuo 支持哪些原生 API 协议？思考链和工具调用会丢失吗？",
    "answer": "Rainuo 原生直连四大协议线格式：**OpenAI Chat**（` + "`/v1/chat/completions`" + `）、**OpenAI Responses**（` + "`/v1/responses`" + `）、**Anthropic Messages**（` + "`/v1/messages`" + `）及 **Google Gemini**（` + "`/v1beta`" + `）。\n网关采用零损耗透传与 SSE 零缓冲流式转发，完整保留 Reasoning 思考块、Function/Tool Calling、Structured Outputs 与 Prompt Cache 前缀。"
  },
  {
    "id": 3,
    "question": "模型调用如何计费？什么是模型倍率、补全倍率与分组倍率？",
    "answer": "标准按 Token 计费公式为：\n` + "`扣费额度 = ((输入 × 模型倍率) + (输出 × 模型倍率 × 补全倍率) + 缓存折算) × 分组倍率`" + `\n- **模型倍率**：决定模型输入的基础单价（如 1 倍 = $0.002 / 1K tokens = $2 / 1M tokens）；\n- **补全倍率**：输出 Token 相对输入 Token 的系数；\n- **分组倍率**：当前密钥/用户所属分组的系数。\n账本结算精度达 ` + "`$0.000001`" + `，可在「模型广场」随时查看实时费率。"
  },
  {
    "id": 4,
    "question": "Prompt Cache（提示词缓存）折扣需要手动开启吗？如何提升命中率？",
    "answer": "无需手动开启。只要所调用的上游模型支持 Prompt Cache，网关会自动透传并按缓存读取倍率结算（最高可节省 **75%–90%** 重复输入成本）。\n**提升命中率建议**：保持 System Prompt 与前缀工具定义稳定，并在多轮 Agent 会话中保持 ` + "`session_id`" + ` / ` + "`conversation_id`" + ` 一致，网关会话粘性会自动将请求路由至同一上游节点。"
  },
  {
    "id": 5,
    "question": "遇到上游 429 限流或 5xx 波动时会扣费吗？如何保障高可用？",
    "answer": "Rainuo 底层持续对多算力号池进行健康度与首字延迟（TTFT）探测。当单节点触发 429 限流或 5xx 异常时，网关会自动熔断切换号池节点，并支持兜底优先级渠道重试。\n对于未产生有效模型推理输出的网关级失败请求，系统不会扣除您的实际消费余额。"
  },
  {
    "id": 6,
    "question": "如何保护团队 API 密钥安全、防止账单超支或越权调用？",
    "answer": "建议遵循最小权限原则：在「API 密钥」页面为不同成员、CI/CD 流水线或项目分别创建独立子密钥，并开启**独立额度上限**、**过期时间**、**IP/CIDR 白名单**以及**允许调用的模型白名单**。切勿将密钥提交至 Git 仓库，怀疑泄露请立即禁用并重新生成。"
  },
  {
    "id": 7,
    "question": "我的代码库上下文与提示词数据安全吗？会被用于训练模型吗？",
    "answer": "Rainuo 绝不出售用户数据，也绝不将用户的提示词、专有代码库或模型回复用于训练任何大模型。全链路采用 TLS 传输加密，网页端演练场（Playground）对话默认仅存储在您的浏览器本地（LocalStorage）。详情请参阅 [隐私政策](/privacy-policy)。"
  },
  {
    "id": 8,
    "question": "如何为账户充值或使用兑换码？钱包余额会过期吗？",
    "answer": "登录控制台后前往「[钱包](/wallet)」页面，可通过系统启用的支付通道在线充值，或输入管理员发放的兑换码即时兑换额度。主钱包余额长期有效（另有说明的活动赠送或周期订阅额度除外），子密钥可单独设置有效期。"
  },
  {
    "id": 9,
    "question": "调用接口返回 401、403、429 或 503 状态码时分别如何排查？",
    "answer": "- **401 Unauthorized**：检查 ` + "`Authorization: Bearer sk-...`" + ` 密钥是否正确、未过期且未超出额度上限；\n- **403 Forbidden**：检查该密钥是否配置了模型白名单、IP 白名单或分组访问限制；\n- **429 Too Many Requests**：触发了分组/令牌级 RPM、TPM 速率限制或并发上限，请适当退避重试；\n- **503 Service Unavailable**：当前模型暂无可用健康渠道或正在切换算力节点，请稍后重试。"
  },
  {
    "id": 10,
    "question": "在哪里核对每笔 API 请求的 Token 明细、缓存节省与延迟指标？",
    "answer": "前往「[使用日志](/usage-logs)」即可按时间区间、模型名称、API 密钥与请求 ID 检索每一次调用的输入/输出/缓存 Token 数、精确费用（USD）、首字延迟（TTFT）与总耗时，并支持一键导出数据；「[概览仪表盘](/dashboard)」提供多维趋势图表与汇总分析。"
  },
  {
    "id": 11,
    "question": "推广中心与个人代理如何参与？多邀请码、返佣与提现如何结算？",
    "answer": "所有注册用户均可前往「[推广中心](/affiliate)」一键复制邀请链接或二维码分享，返佣达到门槛即可划转主钱包。申请成为**个人代理**后，可创建带标签、次数上限与有效期的 ` + "`user_invite`" + ` / ` + "`sub_agent_invite`" + ` 多邀请码，按码与按操作人统计注册、付费转化、充值额与佣金，管理多级团队与交互式组织树、提拔一级下级代理，并按月/自定义区间导出对账单 CSV。提现支持支付宝、微信、个人银行卡与 USDT；提交时自动原子冻结余额，驳回或取消自动退回可用余额。详见 [推广与代理帮助指南](/docs#referral-agent)。"
  },
  {
    "id": 12,
    "question": "企业渠道合伙人（Enterprise Partner）有哪些专属能力？个人代理能否无损升级？",
    "answer": "支持。个人代理可在「[推广中心](/affiliate)」原位无损升级为**企业渠道合伙人**，原有邀请谱系、生效邀请码、可用/冻结余额与历史佣金流水 100% 保留。企业模式提供四大 B2B 专属能力：\n- **联名注册页**（` + "`/sign-up?aff=...`" + `）：展示企业品牌名、HTTPS Logo、欢迎语与专属客服；\n- **多席位团队 RBAC**：支持 ` + "`owner`" + ` / ` + "`manager`" + ` / ` + "`sales`" + ` / ` + "`finance`" + ` 最小权限分工与工作区切换器；\n- **下级额度划拨**：支持钱包/返佣池直发额度及单笔/日上限风控；\n- **对公结算与签名 Webhook**：支持对公银行卡 + 增值税普票/专票追踪，以及 HMAC-SHA256 签名 HTTPS Webhook。详见 [企业合伙人指南](/docs#referral-enterprise)。"
  }
]`
