/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { DocsSectionId } from '@/components/docs-link'

export interface DocsTextItem {
  key: string
  defaultValue: string
}

export interface DocsTopicBlock {
  id: string
  title: DocsTextItem
  summary: DocsTextItem
  formula?: DocsTextItem
  rules?: DocsTextItem[]
}

export interface DocsSectionConfig {
  id: DocsSectionId
  number: string
  title: DocsTextItem
  lead: DocsTextItem
  routePath: string
  routeLabel: DocsTextItem
  topics: DocsTopicBlock[]
}

export const DOCS_SECTIONS: DocsSectionConfig[] = [
  {
    id: 'overview',
    number: '01',
    title: {
      key: 'docs.overview.title',
      defaultValue: 'Gateway & Dashboard Overview',
    },
    lead: {
      key: 'docs.overview.lead',
      defaultValue:
        'Unified API entrypoints, multi-pool failover SLA, zero-retention streaming guarantees, and how dashboard metrics, uptime, and traffic flows are aggregated.',
    },
    routePath: '/dashboard',
    routeLabel: {
      key: 'docs.overview.routeLabel',
      defaultValue: 'Open Dashboard',
    },
    topics: [
      {
        id: 'overview-endpoints',
        title: {
          key: 'docs.overview.endpoints.title',
          defaultValue: 'Unified Gateway Endpoints & Protocol Fidelity',
        },
        summary: {
          key: 'docs.overview.endpoints.summary',
          defaultValue:
            'Connect OpenAI, Anthropic, Google GenAI, Vercel AI, or LangChain SDKs—and CLI/IDE clients like Codex CLI, Claude Code, Cursor, Windsurf, and Cherry Studio—to one gateway base URL without schema rewrites.',
        },
        formula: {
          key: 'docs.overview.endpoints.formula',
          defaultValue:
            'POST /v1/chat/completions  |  POST /v1/responses  |  POST /v1/messages  |  /v1beta',
        },
        rules: [
          {
            key: 'docs.overview.endpoints.rule1',
            defaultValue:
              'Preserves native reasoning blocks, tool-use schemas, and prompt-cache prefixes across supported wire formats.',
          },
          {
            key: 'docs.overview.endpoints.rule2',
            defaultValue:
              'Continuous TTFT and rate-headroom health probes trigger automatic sub-50ms failover on upstream 429 or 5xx faults (99.95% availability target; <45ms zero-buffer SSE streaming overhead).',
          },
          {
            key: 'docs.overview.endpoints.rule3',
            defaultValue:
              'Zero prompt retention: request payloads stream strictly in encrypted memory and are never persisted for training; usage settles at $0.000001 sub-cent USD precision with no monthly seat fees.',
          },
        ],
      },
      {
        id: 'overview-kpis',
        title: {
          key: 'docs.overview.kpis.title',
          defaultValue: 'Setup Guide, KPIs & Health Telemetry',
        },
        summary: {
          key: 'docs.overview.kpis.summary',
          defaultValue:
            'Overview combines a 3-step onboarding flow (Create API Key, Add credits, Send a request), 24h and total usage cards, rolling 24h Performance Health, Uptime Kuma service monitors, and gateway endpoint latency checks.',
        },
        rules: [
          {
            key: 'docs.overview.kpis.rule1',
            defaultValue:
              'Model Analytics KPIs summarize Total Count, Total Quota, Total Tokens, Cache Read, Cache Write, Average RPM, and Average TPM for the selected time range and user filter.',
          },
          {
            key: 'docs.overview.kpis.rule2',
            defaultValue:
              'Cache Read and Cache Write counters reflect traffic recorded after cache accounting was enabled; historical records prior to upgrade are not backfilled.',
          },
          {
            key: 'docs.overview.kpis.rule3',
            defaultValue:
              'Performance Health tracks rolling 24h success rate, average latency, throughput, and top active models.',
          },
        ],
      },
      {
        id: 'overview-flow',
        title: {
          key: 'docs.overview.flow.title',
          defaultValue: 'Analytics Preferences & Traffic Flow',
        },
        summary: {
          key: 'docs.overview.flow.summary',
          defaultValue:
            'Chart Preferences control default time windows, granularity, distribution charts, and active analytics tabs; Traffic Flow visualizes routing stages end-to-end.',
        },
        rules: [
          {
            key: 'docs.overview.flow.rule1',
            defaultValue:
              'Flow link widths scale By quota, By tokens, or By requests.',
          },
          {
            key: 'docs.overview.flow.rule2',
            defaultValue:
              'Top-node limits (10–100) merge long-tail nodes into Other or hide them; stage toggles customize visible columns while keeping at least 2 stages active.',
          },
        ],
      },
    ],
  },
  {
    id: 'models',
    number: '02',
    title: {
      key: 'docs.models.title',
      defaultValue: 'Models, Pricing & Availability',
    },
    lead: {
      key: 'docs.models.lead',
      defaultValue:
        'Standard vs. recharge views, /1M and /1K unit scaling, token/request/task billing formulas, group multipliers, prompt caching, dynamic pricing rules, and availability telemetry.',
    },
    routePath: '/pricing',
    routeLabel: {
      key: 'docs.models.routeLabel',
      defaultValue: 'Open Model Square',
    },
    topics: [
      {
        id: 'models-billing',
        title: {
          key: 'docs.models.billing.title',
          defaultValue: 'Billing Modes, Units & Group Multipliers',
        },
        summary: {
          key: 'docs.models.billing.summary',
          defaultValue:
            'Model Square supports Standard vs. Recharge price views and /1M vs. /1K token unit toggles across token-based (Input, Output, Cache, Image, Audio In/Out), fixed per-request, and task usage-based (billing_usage_schema) models.',
        },
        formula: {
          key: 'docs.models.billing.formula',
          defaultValue:
            'Token Cost = ((Input × Model Ratio) + (Output × Model Ratio × Completion Ratio)) × Group Ratio',
        },
        rules: [
          {
            key: 'docs.models.billing.rule1',
            defaultValue:
              'Per-request models deduct a flat quota per successful call multiplied by the active Group Ratio; approximate spec prices marked with ≈ indicate derived unit estimates.',
          },
          {
            key: 'docs.models.billing.rule2',
            defaultValue:
              'Group Ratio scales base model rates per user or token group; Auto Group Chain defines the fallback evaluation order across groups.',
          },
          {
            key: 'docs.models.billing.rule3',
            defaultValue:
              'Models without configured upstream pricing are flagged as unpriced and do not display calculated rates until pricing metadata is added.',
          },
        ],
      },
      {
        id: 'models-cache-dynamic',
        title: {
          key: 'docs.models.cacheDynamic.title',
          defaultValue: 'Prompt Caching & Dynamic Pricing Rules',
        },
        summary: {
          key: 'docs.models.cacheDynamic.summary',
          defaultValue:
            'Automatic prompt caching reduces repeated input costs (up to 75% savings via cache ratios), while Dynamic Pricing expressions (billing_expr) evaluate conditional rates per request.',
        },
        rules: [
          {
            key: 'docs.models.cacheDynamic.rule1',
            defaultValue:
              'Cache Hit Rate multiplies cached prompt tokens by the model cache read/write ratio instead of the standard input price.',
          },
          {
            key: 'docs.models.cacheDynamic.rule2',
            defaultValue:
              'Dynamic Pricing rules adjust rates based on usage tiers, prompt or media parameters, request headers, or scheduled time windows.',
          },
        ],
      },
      {
        id: 'models-telemetry',
        title: {
          key: 'docs.models.telemetry.title',
          defaultValue: 'Model Specs, Rate Limits, Rankings & Availability',
        },
        summary: {
          key: 'docs.models.telemetry.summary',
          defaultValue:
            'Model drawers expose Context (max input window), Max output (max completion tokens), per-group rate limits, sustained throughput (TPS), latency/TTFT, and 24h/30-day availability.',
        },
        rules: [
          {
            key: 'docs.models.telemetry.rule1',
            defaultValue:
              'Rate limits are enforced per token group: RPM (requests per minute), TPM (tokens per minute), and RPD (requests per day).',
          },
          {
            key: 'docs.models.telemetry.rule2',
            defaultValue:
              'Availability (last 24h) and 30-day uptime measure upstream completion success excluding client business rejections and include the current partial hour.',
          },
          {
            key: 'docs.models.telemetry.rule3',
            defaultValue:
              'TTFT measures milliseconds from gateway receipt to the first streamed chunk; Rankings aggregate platform token usage, vendor share, and movers across today (24h), week, month, and year windows.',
          },
        ],
      },
    ],
  },
  {
    id: 'keys',
    number: '03',
    title: {
      key: 'docs.keys.title',
      defaultValue: 'API Keys & Access Guardrails',
    },
    lead: {
      key: 'docs.keys.lead',
      defaultValue:
        'Authentication headers, key quota accounting, auto-group routing, cross-group retries, batch creation, model allowlists, and IP/CIDR restrictions.',
    },
    routePath: '/keys',
    routeLabel: {
      key: 'docs.keys.routeLabel',
      defaultValue: 'Manage API Keys',
    },
    topics: [
      {
        id: 'keys-quota',
        title: {
          key: 'docs.keys.quota.title',
          defaultValue:
            'Authentication Headers, Quota Formula & Batch Creation',
        },
        summary: {
          key: 'docs.keys.quota.summary',
          defaultValue:
            'API keys (sk-...) authenticate client requests and enforce per-key quota caps and expiration at the gateway edge.',
        },
        formula: {
          key: 'docs.keys.quota.formula',
          defaultValue:
            'Authorization: Bearer <TOKEN>  |  Anthropic: x-api-key: <TOKEN>  |  Capped Total = Used + Remaining',
        },
        rules: [
          {
            key: 'docs.keys.quota.rule1',
            defaultValue:
              'For capped keys, changing Remaining updates Total (used + remaining) and percentage—it is not an initial allocation or periodic budget.',
          },
          {
            key: 'docs.keys.quota.rule2',
            defaultValue:
              'Unlimited Quota keys enforce no per-key cap, but requests still require available wallet or subscription quota on the owning account.',
          },
          {
            key: 'docs.keys.quota.rule3',
            defaultValue:
              'Batch creation (Quantity > 1) assigns the entered name to the first key and appends random suffixes to additional keys.',
          },
        ],
      },
      {
        id: 'keys-routing',
        title: {
          key: 'docs.keys.routing.title',
          defaultValue:
            'Group Routing, Cross-Group Retry & Access Restrictions',
        },
        summary: {
          key: 'docs.keys.routing.summary',
          defaultValue:
            'Configure per-key group selection, automatic failover ordering, callable model subsets, IP allowlists, and quota-query permissions.',
        },
        rules: [
          {
            key: 'docs.keys.routing.rule1',
            defaultValue:
              'Cross-group (auto) selects the best available group with circuit-breaker protection; Auto group order inherits the global order or specifies a custom list.',
          },
          {
            key: 'docs.keys.routing.rule2',
            defaultValue:
              'When Cross-group retry is enabled, channel failures in the current group automatically retry across the next group in order per routing policies.',
          },
          {
            key: 'docs.keys.routing.rule3',
            defaultValue:
              'Model Limits restrict callable models; IP Whitelist supports IPs/CIDR ranges (note: IP headers can be spoofed—enforce behind trusted nginx, CDN, or proxy layers); Allow querying user quota lets the key read account balance.',
          },
        ],
      },
    ],
  },
  {
    id: 'usage-logs',
    number: '04',
    title: {
      key: 'docs.usageLogs.title',
      defaultValue: 'Usage Logs & Request Tracing',
    },
    lead: {
      key: 'docs.usageLogs.lead',
      defaultValue:
        'Common, Audit, Task, and Drawing log scopes, response model mismatch causes, and detailed token, timing, and billing attribution fields.',
    },
    routePath: '/usage-logs',
    routeLabel: {
      key: 'docs.usageLogs.routeLabel',
      defaultValue: 'Open Usage Logs',
    },
    topics: [
      {
        id: 'usage-logs-categories',
        title: {
          key: 'docs.usageLogs.categories.title',
          defaultValue: 'Log Categories & Historical Migration',
        },
        summary: {
          key: 'docs.usageLogs.categories.summary',
          defaultValue:
            'Usage Logs separate API consumption, security/administrative audits, and asynchronous job executions across dedicated tabs.',
        },
        rules: [
          {
            key: 'docs.usageLogs.categories.rule1',
            defaultValue:
              'Common Logs track API usage, top-ups, and system quota/subscription adjustments. Deprecated Manage and Login type filters match historical records only; newer actions appear in Audit Logs.',
          },
          {
            key: 'docs.usageLogs.categories.rule2',
            defaultValue:
              'Audit Logs provide a structured security, token, and admin operation trail (event_id, actor, action, target resource, and HTTP method/route/status in Technical details).',
          },
          {
            key: 'docs.usageLogs.categories.rule3',
            defaultValue:
              'Task Logs and Drawing Logs record asynchronous job lifecycles (timestamps, plugin metadata, progress, fail reason, prompt, and outputs); synchronous inline responses are not persisted as retained task artifacts.',
          },
        ],
      },
      {
        id: 'usage-logs-trace',
        title: {
          key: 'docs.usageLogs.trace.title',
          defaultValue: 'Response Model Mismatch, Token Breakdown & Audit Info',
        },
        summary: {
          key: 'docs.usageLogs.trace.summary',
          defaultValue:
            'Request detail dialogs expose full token accounting, streaming latency metrics, and billing settlement metadata without cluttering table rows.',
        },
        rules: [
          {
            key: 'docs.usageLogs.trace.rule1',
            defaultValue:
              'A Response Model mismatch (returned model differs from requested model) indicates channel model mapping/redirection, upstream aliasing, or silent upstream substitution/downgrade.',
          },
          {
            key: 'docs.usageLogs.trace.rule2',
            defaultValue:
              'Token and timing breakdowns capture input, output, cached read/write tokens (including 5m/1h cache tiers where reported), reasoning/audio tokens, total duration, TTFT, and TPS.',
          },
          {
            key: 'docs.usageLogs.trace.rule3',
            defaultValue:
              'Detail views show Wallet vs. Subscription settlement, dynamic pricing/anomaly flags, and Top-up Audit Info (historical top-ups before structured audit tracking omit payment/grant metadata).',
          },
        ],
      },
    ],
  },
  {
    id: 'wallet',
    number: '05',
    title: {
      key: 'docs.wallet.title',
      defaultValue: 'Wallet, Billing & Subscriptions',
    },
    lead: {
      key: 'docs.wallet.lead',
      defaultValue:
        'Quota/USD conversion, online top-ups and redemption codes, subscription billing priorities, affiliate reward transfers, daily check-ins, and billing history.',
    },
    routePath: '/wallet',
    routeLabel: {
      key: 'docs.wallet.routeLabel',
      defaultValue: 'Open Wallet',
    },
    topics: [
      {
        id: 'wallet-recharge',
        title: {
          key: 'docs.wallet.recharge.title',
          defaultValue: 'Recharge, Quota Conversion & Billing History',
        },
        summary: {
          key: 'docs.wallet.recharge.summary',
          defaultValue:
            'Quota and USD amounts convert via the configured system exchange rate and priceRatio, supporting preset discounts, online gateways, and redemption codes.',
        },
        rules: [
          {
            key: 'docs.wallet.recharge.rule1',
            defaultValue:
              'Online top-up channels (Stripe, Creem, Epay, Waffo) enforce gateway minimum amounts and admin compliance confirmation gates when enabled.',
          },
          {
            key: 'docs.wallet.recharge.rule2',
            defaultValue:
              'Redemption codes credit non-expiring quota immediately upon successful verification.',
          },
          {
            key: 'docs.wallet.recharge.rule3',
            defaultValue:
              'Billing History tracks order status, trade numbers, and payment metadata, with manual admin completion support where permitted.',
          },
        ],
      },
      {
        id: 'wallet-subscriptions',
        title: {
          key: 'docs.wallet.subscriptions.title',
          defaultValue: 'Subscription Plans, Referrals & Daily Check-In',
        },
        summary: {
          key: 'docs.wallet.subscriptions.summary',
          defaultValue:
            'Configure how periodic subscription allowances interact with wallet balance, transfer referral earnings, and claim daily check-in rewards.',
        },
        rules: [
          {
            key: 'docs.wallet.subscriptions.rule1',
            defaultValue:
              'Billing preference modes: Subscription First (subscription then wallet), Wallet First (wallet then subscription), Subscription Only (rejects when active subscription quota is exhausted or wallet overflow is disabled), and Wallet Only.',
          },
          {
            key: 'docs.wallet.subscriptions.rule2',
            defaultValue:
              'Subscription plans configure reset cycles (No Reset, Daily, Weekly, Monthly, or custom intervals), per-user purchase limits, and post-expiry downgrade groups.',
          },
          {
            key: 'docs.wallet.subscriptions.rule3',
            defaultValue:
              'Referral rewards from invite links can be transferred to main wallet balance once above the minimum threshold; Daily Check-in awards one random quota bonus per day (with Turnstile check if enabled).',
          },
        ],
      },
    ],
  },
  {
    id: 'account-security',
    number: '06',
    title: {
      key: 'docs.accountSecurity.title',
      defaultValue: 'Account, Preferences & Security Controls',
    },
    lead: {
      key: 'docs.accountSecurity.lead',
      defaultValue:
        'Step-up verification, 2FA, WebAuthn Passkeys, OAuth bindings, active login sessions, dashboard Access Tokens, notification channels, and IP privacy.',
    },
    routePath: '/security',
    routeLabel: {
      key: 'docs.accountSecurity.routeLabel',
      defaultValue: 'Open Security Settings',
    },
    topics: [
      {
        id: 'account-security-auth',
        title: {
          key: 'docs.accountSecurity.auth.title',
          defaultValue: '2FA, Passkeys, OAuth Bindings & Sessions',
        },
        summary: {
          key: 'docs.accountSecurity.auth.summary',
          defaultValue:
            'Secure sign-ins and sensitive step-up verification using TOTP authenticators, hardware/platform Passkeys, OAuth providers, and session revocation.',
        },
        rules: [
          {
            key: 'docs.accountSecurity.auth.rule1',
            defaultValue:
              'Step-up verification and challenge logins accept a 6-digit TOTP code (or single-use backup code), a WebAuthn Passkey, or a linked OAuth provider.',
          },
          {
            key: 'docs.accountSecurity.auth.rule2',
            defaultValue:
              'Passkeys show browser compatibility, backup/sync status, and last-used timestamps; removing a Passkey or unbinding OAuth requires retaining at least one active login method.',
          },
          {
            key: 'docs.accountSecurity.auth.rule3',
            defaultValue:
              'Password resets email a recovery link to your registered address and revoke all active sessions; Sign out other sessions revokes remote devices immediately.',
          },
        ],
      },
      {
        id: 'account-security-prefs',
        title: {
          key: 'docs.accountSecurity.prefs.title',
          defaultValue: 'Access Tokens, Preferences, Notifications & Privacy',
        },
        summary: {
          key: 'docs.accountSecurity.prefs.summary',
          defaultValue:
            'Manage dashboard Access Tokens (nap_...), synced language/sidebar settings, alert destinations, and log IP recording.',
        },
        rules: [
          {
            key: 'docs.accountSecurity.prefs.rule1',
            defaultValue:
              'Dashboard Access Tokens (nap_...) are scoped for account/management APIs with max_tokens and expiry (separate from sk-... inference API keys); legacy tokens follow stop-date retirement and record Access records after audit enablement.',
          },
          {
            key: 'docs.accountSecurity.prefs.rule2',
            defaultValue:
              'Interface language syncs across signed-in devices and sets API error message language; Sidebar Personal Settings customizes visible console modules.',
          },
          {
            key: 'docs.accountSecurity.prefs.rule3',
            defaultValue:
              'Notifications support Email (defaults to account email if blank), Webhook, Bark templates, and Gotify (server URL, app token, priority 0–10), plus low-balance thresholds, Accept Unpriced Models opt-in, and Record IP Address privacy toggle.',
          },
        ],
      },
    ],
  },
  {
    id: 'playground-chat',
    number: '07',
    title: {
      key: 'docs.playgroundChat.title',
      defaultValue: 'Playground & Chat Workspace',
    },
    lead: {
      key: 'docs.playgroundChat.lead',
      defaultValue:
        'Sampling parameter defaults and toggles, streaming SSE behavior, browser-scoped persistence, and external Chat2Link client presets.',
    },
    routePath: '/playground',
    routeLabel: {
      key: 'docs.playgroundChat.routeLabel',
      defaultValue: 'Open Playground',
    },
    topics: [
      {
        id: 'playground-chat-params',
        title: {
          key: 'docs.playgroundChat.params.title',
          defaultValue: 'Sampling Parameters, Streaming & Persistence',
        },
        summary: {
          key: 'docs.playgroundChat.params.summary',
          defaultValue:
            'Only toggled-on parameters are included in Playground completion payloads; temperature, top_p, frequency_penalty, presence_penalty, and max_tokens start enabled while seed starts disabled.',
        },
        rules: [
          {
            key: 'docs.playgroundChat.params.rule1',
            defaultValue:
              'Defaults & bounds: Temperature (0.1–1, default 0.7), Top P (0.1–1, default 1), Max Tokens (0–200,000 tokens, default 4,096), Frequency Penalty (-2–2, default 0), Presence Penalty (-2–2, default 0), Seed (0–2,147,483,647, default Not set; clearing resets to unset).',
          },
          {
            key: 'docs.playgroundChat.params.rule2',
            defaultValue:
              'Streaming defaults to true for incremental SSE chunks; disabling it returns a single JSON completion payload.',
          },
          {
            key: 'docs.playgroundChat.params.rule3',
            defaultValue:
              'Parameter configs and chat history (latest 24 messages rendered in view) persist in localStorage scoped to the signed-in account.',
          },
        ],
      },
      {
        id: 'playground-chat-links',
        title: {
          key: 'docs.playgroundChat.links.title',
          defaultValue:
            'Chat Presets & External Client Placeholders (chat2link)',
        },
        summary: {
          key: 'docs.playgroundChat.links.summary',
          defaultValue:
            'Chat presets detect web (http(s)://), fluent (fluent:// via fluent:prefill event), or custom desktop protocol URLs and inject key/server templates.',
        },
        formula: {
          key: 'docs.playgroundChat.links.formula',
          defaultValue:
            '{key}  |  {address}  |  {cherryConfig}  |  {deepchatConfig}  |  {aionuiConfig}  |  {aqbotConfig}',
        },
        rules: [
          {
            key: 'docs.playgroundChat.links.rule1',
            defaultValue:
              '{key} resolves your first enabled sk- API key (required for key and client config placeholders); {address} inserts the URL-encoded server address.',
          },
          {
            key: 'docs.playgroundChat.links.rule2',
            defaultValue:
              '{cherryConfig} and {deepchatConfig} encode Base64 { id: "new-api", baseUrl, apiKey }; {aionuiConfig} encodes { platform: "new-api", baseUrl, apiKey }; {aqbotConfig} formats name=Rainuo&baseurl=...&apikey=...&type=openai.',
          },
        ],
      },
    ],
  },
  {
    id: 'referral-agent',
    number: '08',
    title: {
      key: 'docs.referralAgent.title',
      defaultValue: 'Referral Center & Agent System',
    },
    lead: {
      key: 'docs.referralAgent.lead',
      defaultValue:
        'Public guide to the Referral Center and dual-mode (Personal Agent + Enterprise B2B Partner) distribution system—covering multi-invite codes, channel attribution, multi-level org trees, commission reconciliation, atomic-escrow payouts, multi-seat RBAC, quota allocation, and signed webhooks.',
    },
    routePath: '/affiliate',
    routeLabel: {
      key: 'docs.referralAgent.routeLabel',
      defaultValue: 'Open Referral Center',
    },
    topics: [],
  },
]

export const DOCS_SECTION_IDS: DocsSectionId[] = DOCS_SECTIONS.map(
  (section) => section.id
)
