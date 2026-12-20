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
export type ReferralGuideTabId = 'overview' | 'features' | 'enterprise' | 'faq'

export const REFERRAL_SUBHASH_TO_TAB: Record<string, ReferralGuideTabId> = {
  'referral-agent': 'overview',
  'referral-quickstart': 'overview',
  'referral-features': 'features',
  'referral-enterprise': 'enterprise',
  'referral-faq': 'faq',
}

export const REFERRAL_TAB_TO_HASH: Record<ReferralGuideTabId, string> = {
  overview: 'referral-agent',
  features: 'referral-features',
  enterprise: 'referral-enterprise',
  faq: 'referral-faq',
}

export function isReferralGuideTabId(
  value: string
): value is ReferralGuideTabId {
  return (
    value === 'overview' ||
    value === 'features' ||
    value === 'enterprise' ||
    value === 'faq'
  )
}

export interface ReferralIdentityCardItem {
  id: 'user' | 'personal' | 'enterprise'
  index: string
  badge: string
  title: string
  summary: string
  highlights: readonly string[]
  highlighted?: boolean
}

export const REFERRAL_IDENTITY_CARDS: readonly ReferralIdentityCardItem[] = [
  {
    id: 'user',
    index: '01',
    badge: 'Standard Member',
    title: 'Ordinary User',
    summary:
      'Every registered account automatically receives a personal referral link and QR code with zero setup.',
    highlights: [
      'Share your link or QR code in one click from /affiliate',
      'Earn referral rewards when invited friends register or recharge',
      'Transfer available rewards straight into your main API wallet balance',
    ],
  },
  {
    id: 'personal',
    index: '02',
    badge: 'Individual Channel',
    title: 'Personal Agent',
    summary:
      'Built for KOLs, developer advocates, community owners, and independent resellers scaling multi-channel growth.',
    highlights: [
      'Create multiple user_invite & sub_agent_invite codes with labels, caps & expiry',
      'Track registrations, paying conversions, recharge volume & commissions per code',
      'Grow a multi-level Org Tree, promote L1 sub-agents, export CSV statements & cash out',
    ],
  },
  {
    id: 'enterprise',
    index: '03',
    badge: 'B2B Partner',
    title: 'Enterprise Partner',
    summary:
      'Designed for AI integrators, distributors, and corporate teams operating branded B2B channel businesses.',
    highlights: [
      'Co-branded /sign-up?aff=... onboarding card with verified HTTPS logo & support contact',
      'Multi-seat Team RBAC (owner / manager / sales / finance) & Workspace Switcher',
      'Downline Quota Allocation with single/daily caps, Corporate Bank + VAT invoices & Signed HTTPS Webhooks',
    ],
    highlighted: true,
  },
]

export interface ReferralQuickStartStep {
  id: string
  step: string
  title: string
  description: string
}

export const REFERRAL_QUICKSTART_STEPS: readonly ReferralQuickStartStep[] = [
  {
    id: 'step-1',
    step: 'STEP 01',
    title: 'Open Referral Center & Share',
    description:
      'Visit /affiliate to copy your personal /sign-up?aff=... link or download a scannable QR code. Invited sign-ups are attributed automatically.',
  },
  {
    id: 'step-2',
    step: 'STEP 02',
    title: 'Apply as Personal Agent or Enterprise Partner',
    description:
      'Submit an in-console application inside /affiliate to unlock multi-invite codes, sub-agent recruitment, and cash payouts—or upgrade in-place from Personal to Enterprise anytime.',
  },
  {
    id: 'step-3',
    step: 'STEP 03',
    title: 'Track Attribution, Grow Team & Settle',
    description:
      'Monitor per-code and per-operator conversion analytics, expand your interactive Org Tree, export monthly reconciliation CSVs, and withdraw to wallet or payout channels.',
  },
]

export interface ReferralCoreFeatureItem {
  id: string
  code: string
  title: string
  summary: string
  specChip: string
  bullets: readonly string[]
}

export const REFERRAL_CORE_FEATURES: readonly ReferralCoreFeatureItem[] = [
  {
    id: 'overview-sharing',
    code: 'F1',
    title: 'Overview & 1-Click Sharing',
    summary:
      'Everything needed to distribute links and monitor live earnings from a single command deck.',
    specChip: '/affiliate · Link + QR + Wallet Transfer + Escrowed KPIs',
    bullets: [
      'One-click copy for your /sign-up?aff=... invite link plus a ready-to-share QR code modal.',
      'Transfer available referral rewards (aff_quota) directly into your main API wallet balance above the minimum threshold.',
      'Real-time KPI cards track available rewards, escrowed payout balance (locked during review), 30-day and lifetime commissions, direct referrals, and team totals.',
    ],
  },
  {
    id: 'multi-invite-attribution',
    code: 'F2',
    title: 'Multi-Invite Codes & Channel Attribution Analytics',
    summary:
      'Separate acquisition campaigns, recruit sub-agents with preset terms, and measure exact ROI per channel and sales operator.',
    specChip: 'user_invite | sub_agent_invite · Code & Operator Attribution',
    bullets: [
      'Supports user_invite codes (standard customer acquisition) and sub_agent_invite codes (grants L1 sub-agent tier, rate caps, and sub-agent creation rights on sign-up).',
      'Configure custom code aliases, campaign labels, max uses, expiration dates, and default invitee groups; disable or revoke any code instantaneously.',
      'Channel attribution analytics break down registrations, active paying conversions, conversion rates, recharge volume, and settled commissions by invite code and by operator.',
    ],
  },
  {
    id: 'team-org-tree',
    code: 'F3',
    title: 'Multi-Level Team & Interactive Org Tree',
    summary:
      'Inspect your entire referral lineage with fast list filtering and on-demand multi-level tree expansion.',
    specChip: 'Filtered List + Lazy Org Tree + L1 Sub-Agent Promotion',
    bullets: [
      'Filter team members by level depth, agent/user status, and search query with privacy-masked contact details and contributed commission totals.',
      'Expand downline branches lazily inside the interactive Org Tree to audit sub-agent networks without loading bottlenecks.',
      'Promote eligible direct (L1) users into sub-agents and update their status, rate caps (within your own effective rate), sub-agent rights, and remarks.',
    ],
  },
  {
    id: 'ledger-statements',
    code: 'F4',
    title: 'Transparent Commission Ledger & Reconciliation Statements',
    summary:
      'Auditable, event-level commission accounting with period rollups built for finance reconciliation.',
    specChip: 'Event Ledger + Monthly/Custom Statements + CSV Export',
    bullets: [
      'Every commission entry records source user, depth level, event type (online top-up, subscription, redemption, manual top-up, registration), base quota, rate, and Settled / Pending / Reversed status.',
      'Generate monthly or custom date-range reconciliation statements summarizing gross settled commissions, reversals/clawbacks, net earnings, and payouts.',
      'Export reconciliation statements as CSV in one click for external bookkeeping, ERP imports, and financial audits.',
    ],
  },
  {
    id: 'payouts-settlement',
    code: 'F5',
    title: 'Flexible Payouts & Corporate Settlement',
    summary:
      'Withdraw settled commissions through personal or corporate banking rails with strict balance safety.',
    specChip:
      'Alipay / WeChat / Personal Bank / USDT + Corporate Bank & VAT Invoice',
    bullets: [
      'Supports Alipay, WeChat Pay, Personal Bank Card, and USDT for agents, plus Corporate Bank Transfer with VAT Normal or VAT Special invoice tracking for Enterprise Partners.',
      'Atomic Balance Escrow: submitting a payout immediately locks the requested quota in escrowed balance so funds cannot be double-spent while under review.',
      'Automatic Refund Guarantee: if a payout request is rejected or cancelled, the entire escrowed balance is atomically refunded back to your available commission balance.',
    ],
  },
]

export interface ReferralComparisonRow {
  id: string
  capability: string
  ordinaryUser: string
  personalAgent: string
  enterprisePartner: string
}

export const REFERRAL_COMPARISON_ROWS: readonly ReferralComparisonRow[] = [
  {
    id: 'target',
    capability: 'Target Audience & Onboarding',
    ordinaryUser: 'All registered users (automatic)',
    personalAgent: 'KOLs, creators & solo resellers (application)',
    enterprisePartner: 'B2B distributors & integrators (corporate review)',
  },
  {
    id: 'sharing',
    capability: '1-Click Link, QR & Wallet Transfer',
    ordinaryUser: 'Included',
    personalAgent: 'Included',
    enterprisePartner: 'Included (owner wallet transfer)',
  },
  {
    id: 'codes-attribution',
    capability: 'Multi-Invite Codes & Channel Attribution',
    ordinaryUser: 'Default personal code',
    personalAgent: 'user_invite + sub_agent_invite, per-code analytics',
    enterprisePartner: 'Higher code quota + per-code & per-operator analytics',
  },
  {
    id: 'org-tree',
    capability: 'Multi-Level Team, Org Tree & L1 Promotion',
    ordinaryUser: 'Direct invite summary',
    personalAgent: 'Full list filters, lazy Org Tree & L1 management',
    enterprisePartner: 'Full list filters, lazy Org Tree & L1 management',
  },
  {
    id: 'statements',
    capability: 'Commission Ledger, Statements & CSV Export',
    ordinaryUser: 'Basic reward history',
    personalAgent: 'Full ledger, monthly/custom statements & CSV',
    enterprisePartner: 'Full ledger, monthly/custom statements & CSV',
  },
  {
    id: 'payouts',
    capability: 'Payout Channels & VAT Invoicing',
    ordinaryUser: 'Wallet transfer',
    personalAgent: 'Alipay, WeChat, Personal Bank, USDT (atomic escrow)',
    enterprisePartner:
      'All personal rails + Corporate Bank & VAT Normal/Special invoice tracking',
  },
  {
    id: 'branding-rbac',
    capability: 'Co-Branded Sign-Up & Multi-Seat Team RBAC',
    ordinaryUser: '—',
    personalAgent: '—',
    enterprisePartner:
      '/sign-up?aff=... partner card + owner/manager/sales/finance seats & Workspace Switcher',
  },
  {
    id: 'allocation-webhooks',
    capability: 'Downline Quota Allocation & Signed Webhooks',
    ordinaryUser: '—',
    personalAgent: '—',
    enterprisePartner:
      'Wallet/aff_quota allocation with single/daily caps + HMAC-SHA256 HTTPS Webhooks',
  },
]

export interface EnterprisePillarItem {
  id: string
  code: string
  title: string
  spec: string
  description: string
  details: readonly string[]
}

export const ENTERPRISE_PILLARS: readonly EnterprisePillarItem[] = [
  {
    id: 'co-branding',
    code: 'E1',
    title: 'Co-Branded Partner Sign-Up Page',
    spec: '/sign-up?aff=<CODE>',
    description:
      'Turn every enterprise referral link into a verified co-branded onboarding experience for your customers.',
    details: [
      'Displays your brand name, Verified Enterprise Partner badge, custom welcome message, and partner support contact.',
      'Loads HTTPS brand logos with strict no-referrer protection and falls back cleanly to a generated brand monogram if unreachable.',
    ],
  },
  {
    id: 'multi-seat-rbac',
    code: 'E2',
    title: 'Multi-Seat Team RBAC & Workspace Switcher',
    spec: 'owner | manager | sales | finance',
    description:
      'Delegate channel operations across your organization without sharing the primary account credentials.',
    details: [
      'Four least-privilege roles: owner (full control & wallet transfer), manager (operations, codes, team & seats), sales (invite codes, attribution & downline view), and finance (commissions, statements, payouts & quota allocations).',
      'Members holding enterprise seats switch effortlessly between personal and delegated enterprise workspaces via the top Workspace Switcher.',
    ],
  },
  {
    id: 'quota-allocation',
    code: 'E3',
    title: 'Downline Quota Allocation with Caps',
    spec: 'wallet | aff_quota · Single & Daily Caps',
    description:
      'Deliver prepaid API credits directly to downline customers or sub-agents in real time for B2B contract fulfillment.',
    details: [
      'Fund allocations from either your main wallet (wallet) or available commission balance (aff_quota).',
      'Protected by configurable single-transfer caps, rolling daily quota caps, and idempotency keys to prevent duplicate transfers.',
    ],
  },
  {
    id: 'signed-webhooks',
    code: 'E4',
    title: 'Signed HTTPS Outbound Webhooks',
    spec: 'X-Rainuo-Signature: sha256=HMAC_SHA256(secret, "<ts>.<body>")',
    description:
      'Automate CRM sync, billing alerts, and partner back-office workflows with cryptographically signed events.',
    details: [
      'Subscribe to invite.registered, commission.settled, payout.updated, and allocation.completed over strict HTTPS-only endpoints with SSRF protection.',
      'Verify authenticity via X-Rainuo-Signature, X-Rainuo-Timestamp, X-Rainuo-Event, and X-Rainuo-Delivery headers; supports one-click test delivery and secret rotation.',
    ],
  },
]

export interface ReferralFaqItem {
  id: string
  code: string
  question: string
  answer: string
}

export const REFERRAL_FAQ_ITEMS: readonly ReferralFaqItem[] = [
  {
    id: 'ref-faq-1',
    code: 'Q1',
    question:
      'What is the difference between an Ordinary User, a Personal Agent, and an Enterprise Partner?',
    answer:
      'All registered users can immediately share their default referral link and transfer rewards to their wallet. Personal Agents add multi-invite codes, channel attribution analytics, multi-level Org Trees, sub-agent recruitment, reconciliation statements with CSV export, and cash payouts. Enterprise Partners unlock full B2B capabilities: Co-Branded /sign-up?aff=... pages, Multi-Seat RBAC (owner/manager/sales/finance) with Workspace Switcher, Downline Quota Allocation with single/daily caps, Corporate Bank + VAT invoice settlement, and Signed HTTPS Webhooks.',
  },
  {
    id: 'ref-faq-2',
    code: 'Q2',
    question:
      'If I upgrade from Personal Agent to Enterprise Partner, will I lose my existing downlines, invite codes, or balances?',
    answer:
      'No. The Personal → Enterprise upgrade happens seamlessly in-place. Your existing multi-level referral lineage, active invite codes, available and escrowed commission balances, and complete historical commission ledger are 100% preserved with zero disruption.',
  },
  {
    id: 'ref-faq-3',
    code: 'Q3',
    question:
      'How do user_invite and sub_agent_invite codes differ, and how is channel attribution tracked?',
    answer:
      'user_invite codes onboard regular end-users under your referral lineage, while sub_agent_invite codes automatically grant approved recruits L1 sub-agent status with your preset tier, rate caps, and sub-agent creation permissions. Every code supports campaign labels, usage caps (max_uses), and expiry dates, and the Attribution view reports registrations, paying conversions, recharge volume, and commissions both per code and per operator.',
  },
  {
    id: 'ref-faq-4',
    code: 'Q4',
    question:
      'How does payout escrow work, and what happens if a payout request is rejected or cancelled?',
    answer:
      'When you submit a payout request (Alipay, WeChat Pay, Personal Bank, USDT, or Enterprise Corporate Bank), the requested amount is atomically moved from your available commission balance into escrowed payout balance during review. If an administrator rejects the request or you cancel a pending payout, the full escrowed amount is automatically refunded to your available balance.',
  },
  {
    id: 'ref-faq-5',
    code: 'Q5',
    question:
      'How do Enterprise VAT invoices and Multi-Seat RBAC permissions work for corporate finance teams?',
    answer:
      'Enterprise Partners can save corporate bank settlement details and attach VAT Normal or VAT Special invoice types to Corporate Bank payout requests, tracking invoice status (Pending / Received) end-to-end. Using Multi-Seat RBAC, you can assign your finance staff the finance role so they can view commission ledgers, export reconciliation CSVs, submit payouts, and execute quota allocations without exposing owner-only settings or credentials.',
  },
  {
    id: 'ref-faq-6',
    code: 'Q6',
    question:
      'How should our backend verify Enterprise Outbound Webhook signatures?',
    answer:
      'Enterprise webhooks are delivered over strict HTTPS (port 443, SSRF-protected) with X-Rainuo-Event, X-Rainuo-Timestamp, X-Rainuo-Delivery, and X-Rainuo-Signature headers. Compute HMAC-SHA256 using your configured webhook secret over "<timestamp>.<raw_request_body>" and verify it matches the sha256=<hex> signature in constant time.',
  },
]
