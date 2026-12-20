package common

// DefaultNotice is the built-in system announcement banner/popover content for Rainuo.
const DefaultNotice = `### 欢迎使用 Rainuo（雨诺）统一多协议 AI 模型网关

Rainuo 为开发者与研发团队提供**单一端点、多协议原生直连、多号池高可用容灾**的生产级大模型算力基础设施，零月租按实际 Token 精确至 ` + "`$0.000001`" + ` 结算。

#### 核心接入端点速查
- **OpenAI Chat / Codex CLI / Cursor**：Base URL 配置为 ` + "`<网关地址>/v1`" + `（支持 ` + "`/v1/chat/completions`" + ` 与 ` + "`/v1/responses`" + `）
- **Claude Code / Anthropic SDK**：Base URL 配置为 ` + "`<网关地址>`" + `（原生兼容 ` + "`/v1/messages`" + `）
- **Google Gemini SDK**：Endpoint 配置为 ` + "`<网关地址>/v1beta`" + `

#### 使用与安全提示
1. **Prompt Cache 自动降本**：长系统提示词与多轮代码仓库上下文命中缓存时自动按缓存倍率折算；保持 ` + "`session_id`" + ` / ` + "`conversation_id`" + ` 可稳定路由至同一号池节点。
2. **子密钥作用域护栏**：建议在「[API 密钥](/keys)」为不同项目分别签发独立密钥，并设置额度上限、有效期、模型白名单与 IP 白名单。
3. **快捷导航**：[浏览模型与费率](/pricing) · [平台文档与接入指南](/docs) · [用户服务协议](/user-agreement) · [隐私政策](/privacy-policy)`
