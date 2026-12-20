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
import { Link } from '@tanstack/react-router'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { formatQuota } from '@/lib/format'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsControlGroup,
  SettingsForm,
  SettingsFormGrid,
  SettingsFormGridItem,
  SettingsSwitchContent,
  SettingsSwitchField,
  SettingsSwitchRow,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

export type AffiliateCommissionMode = 'fixed_by_depth' | 'differential'
export type AffiliateInactiveAncestorPolicy = 'skip' | 'rollup'
export type AffiliatePayoutMethod =
  | 'alipay'
  | 'wechat'
  | 'personal_bank'
  | 'corporate_bank'
  | 'usdt'

export interface AffiliateCommissionSourcesConfig {
  online_topup: boolean
  subscription: boolean
  redemption: boolean
  manual_topup: boolean
}

export interface AffiliateSettingsValues {
  enabled: boolean
  invite_only_register: boolean
  allow_non_agent_invite: boolean
  max_agent_depth: number
  topup_commission_enabled: boolean
  commission_mode: AffiliateCommissionMode
  topup_commission_rates: string
  register_bonus_levels: string
  commission_sources: string
  commission_only_for_agents: boolean
  inactive_ancestor_policy: AffiliateInactiveAncestorPolicy
  max_codes_per_agent: number
  // Dual-mode onboarding & personal defaults
  personal_apply_enabled?: boolean
  personal_auto_approve?: boolean
  personal_can_create_sub_agent?: boolean
  enterprise_apply_enabled?: boolean
  // Enterprise capabilities & limits
  enterprise_max_codes?: number
  enterprise_max_seats?: number
  enterprise_branded_signup_enabled?: boolean
  enterprise_quota_allocation_enabled?: boolean
  enterprise_allocation_single_cap?: number
  enterprise_allocation_daily_cap?: number
  enterprise_webhook_enabled?: boolean
  // Payouts & corporate invoicing
  payout_enabled?: boolean
  payout_min_quota?: number
  payout_methods?: string
  enterprise_require_invoice?: boolean
}

interface AffiliateSettingsSectionProps {
  defaultValues: AffiliateSettingsValues
  complianceConfirmed?: boolean
}

const MAX_DEPTH_LIMIT = 5
const MIN_DEPTH_LIMIT = 1
const MAX_CODES_LIMIT = 500
const MAX_ENTERPRISE_CODES_LIMIT = 1000
const MAX_ENTERPRISE_SEATS_LIMIT = 200
const DEFAULT_ENTERPRISE_MAX_CODES = 100
const DEFAULT_ENTERPRISE_MAX_SEATS = 10
const DEFAULT_PAYOUT_MIN_QUOTA = 5000000
const MAX_RATE_PERCENT = 50
const RATE_EPSILON = 1e-6

const PAYOUT_METHOD_OPTIONS: Array<{
  id: AffiliatePayoutMethod
  labelKey: string
  descriptionKey: string
}> = [
  {
    id: 'alipay',
    labelKey: 'Alipay',
    descriptionKey: 'Personal Alipay account disbursements.',
  },
  {
    id: 'wechat',
    labelKey: 'WeChat Pay',
    descriptionKey: 'Personal WeChat Pay disbursements.',
  },
  {
    id: 'personal_bank',
    labelKey: 'Personal Bank Transfer',
    descriptionKey: 'Bank transfer to an individual beneficiary account.',
  },
  {
    id: 'corporate_bank',
    labelKey: 'Corporate Bank Transfer',
    descriptionKey: 'Enterprise-only bank wire to a verified business account.',
  },
  {
    id: 'usdt',
    labelKey: 'USDT',
    descriptionKey: 'Stablecoin settlement to a specified wallet address.',
  },
]

const ALL_PAYOUT_METHODS: AffiliatePayoutMethod[] = PAYOUT_METHOD_OPTIONS.map(
  (opt) => opt.id
)
const VALID_PAYOUT_METHOD_SET = new Set<string>(ALL_PAYOUT_METHODS)

const DEFAULT_SOURCES: AffiliateCommissionSourcesConfig = {
  online_topup: true,
  subscription: true,
  redemption: false,
  manual_topup: false,
}

function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isSafeInteger(parsed) ? parsed : null
}

function parsePayoutMethods(raw: string | undefined): AffiliatePayoutMethod[] {
  if (raw === undefined) {
    return [...ALL_PAYOUT_METHODS]
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return [...ALL_PAYOUT_METHODS]
  }
  try {
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) return [...ALL_PAYOUT_METHODS]
    const selected = new Set<string>()
    for (const item of parsed) {
      if (typeof item === 'string') {
        const key = item.trim()
        if (VALID_PAYOUT_METHOD_SET.has(key)) {
          selected.add(key)
        }
      }
    }
    return ALL_PAYOUT_METHODS.filter((method) => selected.has(method))
  } catch {
    return [...ALL_PAYOUT_METHODS]
  }
}

function parseRatesToPercentStrings(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return ['10', '5', '2']
    return parsed
      .slice(0, MAX_DEPTH_LIMIT)
      .map((val) =>
        typeof val === 'number' && Number.isFinite(val)
          ? String(Number((val * 100).toFixed(4)))
          : '0'
      )
  } catch {
    return ['10', '5', '2']
  }
}

function parseRegisterBonuses(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .slice(0, MAX_DEPTH_LIMIT)
      .map((val) =>
        typeof val === 'number' && Number.isFinite(val) && val >= 0
          ? String(Math.trunc(val))
          : '0'
      )
  } catch {
    return []
  }
}

function parseCommissionSources(raw: string): AffiliateCommissionSourcesConfig {
  try {
    const parsed = JSON.parse(raw || '{}') as Partial<
      Record<keyof AffiliateCommissionSourcesConfig, unknown>
    >
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SOURCES }
    return {
      online_topup:
        typeof parsed.online_topup === 'boolean'
          ? parsed.online_topup
          : DEFAULT_SOURCES.online_topup,
      subscription:
        typeof parsed.subscription === 'boolean'
          ? parsed.subscription
          : DEFAULT_SOURCES.subscription,
      redemption:
        typeof parsed.redemption === 'boolean'
          ? parsed.redemption
          : DEFAULT_SOURCES.redemption,
      manual_topup:
        typeof parsed.manual_topup === 'boolean'
          ? parsed.manual_topup
          : DEFAULT_SOURCES.manual_topup,
    }
  } catch {
    return { ...DEFAULT_SOURCES }
  }
}

function normalizeRateArray(
  inputs: string[],
  depth: number
): {
  values: number[]
  totalPercent: number
  errorKey?: string
  errorParams?: Record<string, unknown>
} {
  const clampedDepth = Math.min(
    MAX_DEPTH_LIMIT,
    Math.max(MIN_DEPTH_LIMIT, depth)
  )
  const values: number[] = []
  let totalPercent = 0

  for (let i = 0; i < clampedDepth; i += 1) {
    const raw = (inputs[i] ?? '').trim()
    if (raw === '') {
      values.push(0)
      continue
    }
    const percent = Number(raw)
    if (!Number.isFinite(percent)) {
      return {
        values: [],
        totalPercent: 0,
        errorKey: 'Commission rate for L{{level}} must be a valid number',
        errorParams: { level: i + 1 },
      }
    }
    if (percent < 0 || percent > MAX_RATE_PERCENT + RATE_EPSILON) {
      return {
        values: [],
        totalPercent: 0,
        errorKey: 'Each commission rate must be between 0% and {{max}}%',
        errorParams: { max: MAX_RATE_PERCENT },
      }
    }
    values.push(Number((percent / 100).toFixed(6)))
    totalPercent += percent
  }

  const roundedTotal = Number(totalPercent.toFixed(4))
  if (totalPercent > MAX_RATE_PERCENT + RATE_EPSILON) {
    return {
      values: [],
      totalPercent: roundedTotal,
      errorKey: 'Total commission rate cannot exceed {{max}}%',
      errorParams: { max: MAX_RATE_PERCENT },
    }
  }

  return {
    values,
    totalPercent: roundedTotal,
  }
}

function normalizeRegisterBonuses(
  inputs: string[],
  depth: number
): {
  values: number[]
  hasPositive: boolean
  errorKey?: string
  errorParams?: Record<string, unknown>
} {
  const clampedDepth = Math.min(
    MAX_DEPTH_LIMIT,
    Math.max(MIN_DEPTH_LIMIT, depth)
  )
  const sliced = inputs.slice(0, clampedDepth).map((item) => item.trim())
  let lastNonEmpty = -1
  for (let i = sliced.length - 1; i >= 0; i -= 1) {
    if (sliced[i] !== '') {
      lastNonEmpty = i
      break
    }
  }
  if (lastNonEmpty < 0) {
    return { values: [], hasPositive: false }
  }

  const values: number[] = []
  let hasPositive = false
  for (let i = 0; i <= lastNonEmpty; i += 1) {
    const raw = sliced[i]
    if (raw === '') {
      values.push(0)
      continue
    }
    const parsed = Number.parseInt(raw, 10)
    if (
      !/^\d+$/.test(raw) ||
      !Number.isSafeInteger(parsed) ||
      parsed < 0 ||
      String(parsed) !== raw
    ) {
      return {
        values: [],
        hasPositive: false,
        errorKey:
          'Registration bonus for L{{level}} must be a non-negative integer',
        errorParams: { level: i + 1 },
      }
    }
    if (parsed > 0) hasPositive = true
    values.push(parsed)
  }

  return { values, hasPositive }
}

interface NormalizedOptionsSnapshot {
  'affiliate_setting.enabled': string
  'affiliate_setting.invite_only_register': string
  'affiliate_setting.allow_non_agent_invite': string
  'affiliate_setting.max_agent_depth': string
  'affiliate_setting.topup_commission_enabled': string
  'affiliate_setting.commission_mode': string
  'affiliate_setting.topup_commission_rates': string
  'affiliate_setting.register_bonus_levels': string
  'affiliate_setting.commission_sources': string
  'affiliate_setting.commission_only_for_agents': string
  'affiliate_setting.inactive_ancestor_policy': string
  'affiliate_setting.max_codes_per_agent': string
  'affiliate_setting.personal_apply_enabled': string
  'affiliate_setting.personal_auto_approve': string
  'affiliate_setting.personal_can_create_sub_agent': string
  'affiliate_setting.enterprise_apply_enabled': string
  'affiliate_setting.enterprise_max_codes': string
  'affiliate_setting.enterprise_max_seats': string
  'affiliate_setting.enterprise_branded_signup_enabled': string
  'affiliate_setting.enterprise_quota_allocation_enabled': string
  'affiliate_setting.enterprise_allocation_single_cap': string
  'affiliate_setting.enterprise_allocation_daily_cap': string
  'affiliate_setting.enterprise_webhook_enabled': string
  'affiliate_setting.payout_enabled': string
  'affiliate_setting.payout_min_quota': string
  'affiliate_setting.payout_methods': string
  'affiliate_setting.enterprise_require_invoice': string
}

function buildBaselineSnapshot(
  values: AffiliateSettingsValues
): NormalizedOptionsSnapshot {
  const depth = Math.min(
    MAX_DEPTH_LIMIT,
    Math.max(MIN_DEPTH_LIMIT, Math.trunc(values.max_agent_depth || 3))
  )
  const rateStrings = parseRatesToPercentStrings(values.topup_commission_rates)
  const rateResult = normalizeRateArray(rateStrings, depth)
  const bonusStrings = parseRegisterBonuses(values.register_bonus_levels)
  const bonusResult = normalizeRegisterBonuses(bonusStrings, depth)
  const sources = parseCommissionSources(values.commission_sources)
  const payoutMethods = parsePayoutMethods(values.payout_methods)

  const entMaxCodes = Math.min(
    MAX_ENTERPRISE_CODES_LIMIT,
    Math.max(
      1,
      Math.trunc(values.enterprise_max_codes ?? DEFAULT_ENTERPRISE_MAX_CODES)
    )
  )
  const entMaxSeats = Math.min(
    MAX_ENTERPRISE_SEATS_LIMIT,
    Math.max(
      1,
      Math.trunc(values.enterprise_max_seats ?? DEFAULT_ENTERPRISE_MAX_SEATS)
    )
  )
  const allocSingleCap = Math.max(
    0,
    Math.trunc(values.enterprise_allocation_single_cap ?? 0)
  )
  const allocDailyCap = Math.max(
    0,
    Math.trunc(values.enterprise_allocation_daily_cap ?? 0)
  )
  const payoutMinQuota = Math.max(
    1,
    Math.trunc(values.payout_min_quota ?? DEFAULT_PAYOUT_MIN_QUOTA)
  )

  return {
    'affiliate_setting.enabled': String(Boolean(values.enabled)),
    'affiliate_setting.invite_only_register': String(
      Boolean(values.invite_only_register)
    ),
    'affiliate_setting.allow_non_agent_invite': String(
      Boolean(values.allow_non_agent_invite)
    ),
    'affiliate_setting.max_agent_depth': String(depth),
    'affiliate_setting.topup_commission_enabled': String(
      Boolean(values.topup_commission_enabled)
    ),
    'affiliate_setting.commission_mode':
      values.commission_mode === 'differential'
        ? 'differential'
        : 'fixed_by_depth',
    'affiliate_setting.topup_commission_rates': JSON.stringify(
      rateResult.errorKey ? [0.1, 0.05, 0.02].slice(0, depth) : rateResult.values
    ),
    'affiliate_setting.register_bonus_levels': JSON.stringify(
      bonusResult.errorKey ? [] : bonusResult.values
    ),
    'affiliate_setting.commission_sources': JSON.stringify(sources),
    'affiliate_setting.commission_only_for_agents': String(
      Boolean(values.commission_only_for_agents)
    ),
    'affiliate_setting.inactive_ancestor_policy':
      values.inactive_ancestor_policy === 'rollup' ? 'rollup' : 'skip',
    'affiliate_setting.max_codes_per_agent': String(
      Math.min(
        MAX_CODES_LIMIT,
        Math.max(1, Math.trunc(values.max_codes_per_agent || 20))
      )
    ),
    'affiliate_setting.personal_apply_enabled': String(
      values.personal_apply_enabled ?? true
    ),
    'affiliate_setting.personal_auto_approve': String(
      values.personal_auto_approve ?? false
    ),
    'affiliate_setting.personal_can_create_sub_agent': String(
      values.personal_can_create_sub_agent ?? false
    ),
    'affiliate_setting.enterprise_apply_enabled': String(
      values.enterprise_apply_enabled ?? true
    ),
    'affiliate_setting.enterprise_max_codes': String(entMaxCodes),
    'affiliate_setting.enterprise_max_seats': String(entMaxSeats),
    'affiliate_setting.enterprise_branded_signup_enabled': String(
      values.enterprise_branded_signup_enabled ?? true
    ),
    'affiliate_setting.enterprise_quota_allocation_enabled': String(
      values.enterprise_quota_allocation_enabled ?? true
    ),
    'affiliate_setting.enterprise_allocation_single_cap':
      String(allocSingleCap),
    'affiliate_setting.enterprise_allocation_daily_cap': String(allocDailyCap),
    'affiliate_setting.enterprise_webhook_enabled': String(
      values.enterprise_webhook_enabled ?? true
    ),
    'affiliate_setting.payout_enabled': String(values.payout_enabled ?? false),
    'affiliate_setting.payout_min_quota': String(payoutMinQuota),
    'affiliate_setting.payout_methods': JSON.stringify(payoutMethods),
    'affiliate_setting.enterprise_require_invoice': String(
      values.enterprise_require_invoice ?? true
    ),
  }
}

export function AffiliateSettingsSection({
  defaultValues,
  complianceConfirmed = true,
}: AffiliateSettingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const baseline = useMemo(
    () => buildBaselineSnapshot(defaultValues),
    [defaultValues]
  )
  const baselineKey = useMemo(() => JSON.stringify(baseline), [baseline])

  // Core Program & Commission state
  const [enabled, setEnabled] = useState(
    baseline['affiliate_setting.enabled'] === 'true'
  )
  const [inviteOnlyRegister, setInviteOnlyRegister] = useState(
    baseline['affiliate_setting.invite_only_register'] === 'true'
  )
  const [allowNonAgentInvite, setAllowNonAgentInvite] = useState(
    baseline['affiliate_setting.allow_non_agent_invite'] === 'true'
  )
  const [maxAgentDepthInput, setMaxAgentDepthInput] = useState(
    baseline['affiliate_setting.max_agent_depth']
  )
  const [maxCodesInput, setMaxCodesInput] = useState(
    baseline['affiliate_setting.max_codes_per_agent']
  )
  const [topupCommissionEnabled, setTopupCommissionEnabled] = useState(
    baseline['affiliate_setting.topup_commission_enabled'] === 'true'
  )
  const [commissionMode, setCommissionMode] = useState<AffiliateCommissionMode>(
    baseline['affiliate_setting.commission_mode'] === 'differential'
      ? 'differential'
      : 'fixed_by_depth'
  )
  const [commissionOnlyForAgents, setCommissionOnlyForAgents] = useState(
    baseline['affiliate_setting.commission_only_for_agents'] === 'true'
  )
  const [inactivePolicy, setInactivePolicy] =
    useState<AffiliateInactiveAncestorPolicy>(
      baseline['affiliate_setting.inactive_ancestor_policy'] === 'rollup'
        ? 'rollup'
        : 'skip'
    )
  const [rateInputs, setRateInputs] = useState<string[]>(() =>
    parseRatesToPercentStrings(
      baseline['affiliate_setting.topup_commission_rates']
    )
  )
  const [bonusInputs, setBonusInputs] = useState<string[]>(() =>
    parseRegisterBonuses(baseline['affiliate_setting.register_bonus_levels'])
  )
  const [sources, setSources] = useState<AffiliateCommissionSourcesConfig>(() =>
    parseCommissionSources(baseline['affiliate_setting.commission_sources'])
  )

  // Onboarding state
  const [personalApplyEnabled, setPersonalApplyEnabled] = useState(
    baseline['affiliate_setting.personal_apply_enabled'] === 'true'
  )
  const [personalAutoApprove, setPersonalAutoApprove] = useState(
    baseline['affiliate_setting.personal_auto_approve'] === 'true'
  )
  const [personalCanCreateSubAgent, setPersonalCanCreateSubAgent] = useState(
    baseline['affiliate_setting.personal_can_create_sub_agent'] === 'true'
  )
  const [enterpriseApplyEnabled, setEnterpriseApplyEnabled] = useState(
    baseline['affiliate_setting.enterprise_apply_enabled'] === 'true'
  )

  // Enterprise Capabilities & Caps state
  const [enterpriseMaxCodesInput, setEnterpriseMaxCodesInput] = useState(
    baseline['affiliate_setting.enterprise_max_codes']
  )
  const [enterpriseMaxSeatsInput, setEnterpriseMaxSeatsInput] = useState(
    baseline['affiliate_setting.enterprise_max_seats']
  )
  const [enterpriseBrandedSignupEnabled, setEnterpriseBrandedSignupEnabled] =
    useState(
      baseline['affiliate_setting.enterprise_branded_signup_enabled'] === 'true'
    )
  const [enterpriseQuotaAllocationEnabled, setEnterpriseQuotaAllocationEnabled] =
    useState(
      baseline['affiliate_setting.enterprise_quota_allocation_enabled'] ===
        'true'
    )
  const [enterpriseAllocSingleCapInput, setEnterpriseAllocSingleCapInput] =
    useState(baseline['affiliate_setting.enterprise_allocation_single_cap'])
  const [enterpriseAllocDailyCapInput, setEnterpriseAllocDailyCapInput] =
    useState(baseline['affiliate_setting.enterprise_allocation_daily_cap'])
  const [enterpriseWebhookEnabled, setEnterpriseWebhookEnabled] = useState(
    baseline['affiliate_setting.enterprise_webhook_enabled'] === 'true'
  )

  // Payouts & Corporate Invoicing state
  const [payoutEnabled, setPayoutEnabled] = useState(
    baseline['affiliate_setting.payout_enabled'] === 'true'
  )
  const [payoutMinQuotaInput, setPayoutMinQuotaInput] = useState(
    baseline['affiliate_setting.payout_min_quota']
  )
  const [payoutMethods, setPayoutMethods] = useState<AffiliatePayoutMethod[]>(
    () => parsePayoutMethods(baseline['affiliate_setting.payout_methods'])
  )
  const [enterpriseRequireInvoice, setEnterpriseRequireInvoice] = useState(
    baseline['affiliate_setting.enterprise_require_invoice'] === 'true'
  )

  const [isSaving, setIsSaving] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const lastSyncedBaselineRef = useRef<NormalizedOptionsSnapshot>(baseline)
  const lastSyncedBaselineKeyRef = useRef(baselineKey)

  const parsedDepth = parseStrictInt(maxAgentDepthInput)
  const depthValid =
    parsedDepth !== null &&
    parsedDepth >= MIN_DEPTH_LIMIT &&
    parsedDepth <= MAX_DEPTH_LIMIT
  const effectiveDepth = depthValid ? parsedDepth : 3

  const parsedMaxCodes = parseStrictInt(maxCodesInput)
  const maxCodesValid =
    parsedMaxCodes !== null &&
    parsedMaxCodes >= 1 &&
    parsedMaxCodes <= MAX_CODES_LIMIT

  const parsedEntMaxCodes = parseStrictInt(enterpriseMaxCodesInput)
  const entMaxCodesValid =
    parsedEntMaxCodes !== null &&
    parsedEntMaxCodes >= 1 &&
    parsedEntMaxCodes <= MAX_ENTERPRISE_CODES_LIMIT

  const parsedEntMaxSeats = parseStrictInt(enterpriseMaxSeatsInput)
  const entMaxSeatsValid =
    parsedEntMaxSeats !== null &&
    parsedEntMaxSeats >= 1 &&
    parsedEntMaxSeats <= MAX_ENTERPRISE_SEATS_LIMIT

  const parsedAllocSingleCap = parseStrictInt(enterpriseAllocSingleCapInput)
  const allocSingleCapValid =
    parsedAllocSingleCap !== null && parsedAllocSingleCap >= 0

  const parsedAllocDailyCap = parseStrictInt(enterpriseAllocDailyCapInput)
  const allocDailyCapValid =
    parsedAllocDailyCap !== null && parsedAllocDailyCap >= 0

  const parsedPayoutMinQuota = parseStrictInt(payoutMinQuotaInput)
  const payoutMinQuotaValid =
    parsedPayoutMinQuota !== null && parsedPayoutMinQuota >= 1

  const rateCheck = useMemo(
    () => normalizeRateArray(rateInputs, effectiveDepth),
    [rateInputs, effectiveDepth]
  )
  const bonusCheck = useMemo(
    () => normalizeRegisterBonuses(bonusInputs, effectiveDepth),
    [bonusInputs, effectiveDepth]
  )

  const normalizedPayoutMethods = useMemo(
    () => ALL_PAYOUT_METHODS.filter((method) => payoutMethods.includes(method)),
    [payoutMethods]
  )

  const currentSnapshot = useMemo<NormalizedOptionsSnapshot>(() => {
    return {
      'affiliate_setting.enabled': String(enabled),
      'affiliate_setting.invite_only_register': String(inviteOnlyRegister),
      'affiliate_setting.allow_non_agent_invite': String(allowNonAgentInvite),
      'affiliate_setting.max_agent_depth': String(
        depthValid ? parsedDepth : maxAgentDepthInput.trim()
      ),
      'affiliate_setting.topup_commission_enabled': String(
        topupCommissionEnabled
      ),
      'affiliate_setting.commission_mode': commissionMode,
      'affiliate_setting.topup_commission_rates': JSON.stringify(
        rateCheck.values
      ),
      'affiliate_setting.register_bonus_levels': JSON.stringify(
        bonusCheck.values
      ),
      'affiliate_setting.commission_sources': JSON.stringify(sources),
      'affiliate_setting.commission_only_for_agents': String(
        commissionOnlyForAgents
      ),
      'affiliate_setting.inactive_ancestor_policy': inactivePolicy,
      'affiliate_setting.max_codes_per_agent': String(
        maxCodesValid ? parsedMaxCodes : maxCodesInput.trim()
      ),
      'affiliate_setting.personal_apply_enabled': String(personalApplyEnabled),
      'affiliate_setting.personal_auto_approve': String(personalAutoApprove),
      'affiliate_setting.personal_can_create_sub_agent': String(
        personalCanCreateSubAgent
      ),
      'affiliate_setting.enterprise_apply_enabled': String(
        enterpriseApplyEnabled
      ),
      'affiliate_setting.enterprise_max_codes': String(
        entMaxCodesValid ? parsedEntMaxCodes : enterpriseMaxCodesInput.trim()
      ),
      'affiliate_setting.enterprise_max_seats': String(
        entMaxSeatsValid ? parsedEntMaxSeats : enterpriseMaxSeatsInput.trim()
      ),
      'affiliate_setting.enterprise_branded_signup_enabled': String(
        enterpriseBrandedSignupEnabled
      ),
      'affiliate_setting.enterprise_quota_allocation_enabled': String(
        enterpriseQuotaAllocationEnabled
      ),
      'affiliate_setting.enterprise_allocation_single_cap': String(
        allocSingleCapValid
          ? parsedAllocSingleCap
          : enterpriseAllocSingleCapInput.trim()
      ),
      'affiliate_setting.enterprise_allocation_daily_cap': String(
        allocDailyCapValid
          ? parsedAllocDailyCap
          : enterpriseAllocDailyCapInput.trim()
      ),
      'affiliate_setting.enterprise_webhook_enabled': String(
        enterpriseWebhookEnabled
      ),
      'affiliate_setting.payout_enabled': String(payoutEnabled),
      'affiliate_setting.payout_min_quota': String(
        payoutMinQuotaValid ? parsedPayoutMinQuota : payoutMinQuotaInput.trim()
      ),
      'affiliate_setting.payout_methods': JSON.stringify(
        normalizedPayoutMethods
      ),
      'affiliate_setting.enterprise_require_invoice': String(
        enterpriseRequireInvoice
      ),
    }
  }, [
    enabled,
    inviteOnlyRegister,
    allowNonAgentInvite,
    depthValid,
    parsedDepth,
    maxAgentDepthInput,
    topupCommissionEnabled,
    commissionMode,
    rateCheck.values,
    bonusCheck.values,
    sources,
    commissionOnlyForAgents,
    inactivePolicy,
    maxCodesValid,
    parsedMaxCodes,
    maxCodesInput,
    personalApplyEnabled,
    personalAutoApprove,
    personalCanCreateSubAgent,
    enterpriseApplyEnabled,
    entMaxCodesValid,
    parsedEntMaxCodes,
    enterpriseMaxCodesInput,
    entMaxSeatsValid,
    parsedEntMaxSeats,
    enterpriseMaxSeatsInput,
    enterpriseBrandedSignupEnabled,
    enterpriseQuotaAllocationEnabled,
    allocSingleCapValid,
    parsedAllocSingleCap,
    enterpriseAllocSingleCapInput,
    allocDailyCapValid,
    parsedAllocDailyCap,
    enterpriseAllocDailyCapInput,
    enterpriseWebhookEnabled,
    payoutEnabled,
    payoutMinQuotaValid,
    parsedPayoutMinQuota,
    payoutMinQuotaInput,
    normalizedPayoutMethods,
    enterpriseRequireInvoice,
  ])

  const currentSnapshotRef = useRef(currentSnapshot)
  currentSnapshotRef.current = currentSnapshot

  // Sync incoming server updates ONLY for fields that are currently clean
  // (matching the previous server baseline), preventing partial-save refetches
  // or background option refreshes from wiping unsaved user edits.
  useEffect(() => {
    if (isSaving || lastSyncedBaselineKeyRef.current === baselineKey) {
      return
    }
    const prevSnap = lastSyncedBaselineRef.current
    const nextSnap = JSON.parse(baselineKey) as NormalizedOptionsSnapshot
    const curSnap = currentSnapshotRef.current
    lastSyncedBaselineRef.current = nextSnap
    lastSyncedBaselineKeyRef.current = baselineKey

    const isClean = (key: keyof NormalizedOptionsSnapshot) =>
      curSnap[key] === prevSnap[key]

    if (isClean('affiliate_setting.enabled')) {
      setEnabled(nextSnap['affiliate_setting.enabled'] === 'true')
    }
    if (isClean('affiliate_setting.invite_only_register')) {
      setInviteOnlyRegister(
        nextSnap['affiliate_setting.invite_only_register'] === 'true'
      )
    }
    if (isClean('affiliate_setting.allow_non_agent_invite')) {
      setAllowNonAgentInvite(
        nextSnap['affiliate_setting.allow_non_agent_invite'] === 'true'
      )
    }
    if (isClean('affiliate_setting.max_agent_depth')) {
      setMaxAgentDepthInput(nextSnap['affiliate_setting.max_agent_depth'])
    }
    if (isClean('affiliate_setting.max_codes_per_agent')) {
      setMaxCodesInput(nextSnap['affiliate_setting.max_codes_per_agent'])
    }
    if (isClean('affiliate_setting.topup_commission_enabled')) {
      setTopupCommissionEnabled(
        nextSnap['affiliate_setting.topup_commission_enabled'] === 'true'
      )
    }
    if (isClean('affiliate_setting.commission_mode')) {
      setCommissionMode(
        nextSnap['affiliate_setting.commission_mode'] === 'differential'
          ? 'differential'
          : 'fixed_by_depth'
      )
    }
    if (isClean('affiliate_setting.commission_only_for_agents')) {
      setCommissionOnlyForAgents(
        nextSnap['affiliate_setting.commission_only_for_agents'] === 'true'
      )
    }
    if (isClean('affiliate_setting.inactive_ancestor_policy')) {
      setInactivePolicy(
        nextSnap['affiliate_setting.inactive_ancestor_policy'] === 'rollup'
          ? 'rollup'
          : 'skip'
      )
    }
    if (isClean('affiliate_setting.topup_commission_rates')) {
      setRateInputs(
        parseRatesToPercentStrings(
          nextSnap['affiliate_setting.topup_commission_rates']
        )
      )
    }
    if (isClean('affiliate_setting.register_bonus_levels')) {
      setBonusInputs(
        parseRegisterBonuses(nextSnap['affiliate_setting.register_bonus_levels'])
      )
    }
    if (isClean('affiliate_setting.commission_sources')) {
      setSources(
        parseCommissionSources(nextSnap['affiliate_setting.commission_sources'])
      )
    }
    if (isClean('affiliate_setting.personal_apply_enabled')) {
      setPersonalApplyEnabled(
        nextSnap['affiliate_setting.personal_apply_enabled'] === 'true'
      )
    }
    if (isClean('affiliate_setting.personal_auto_approve')) {
      setPersonalAutoApprove(
        nextSnap['affiliate_setting.personal_auto_approve'] === 'true'
      )
    }
    if (isClean('affiliate_setting.personal_can_create_sub_agent')) {
      setPersonalCanCreateSubAgent(
        nextSnap['affiliate_setting.personal_can_create_sub_agent'] === 'true'
      )
    }
    if (isClean('affiliate_setting.enterprise_apply_enabled')) {
      setEnterpriseApplyEnabled(
        nextSnap['affiliate_setting.enterprise_apply_enabled'] === 'true'
      )
    }
    if (isClean('affiliate_setting.enterprise_max_codes')) {
      setEnterpriseMaxCodesInput(
        nextSnap['affiliate_setting.enterprise_max_codes']
      )
    }
    if (isClean('affiliate_setting.enterprise_max_seats')) {
      setEnterpriseMaxSeatsInput(
        nextSnap['affiliate_setting.enterprise_max_seats']
      )
    }
    if (isClean('affiliate_setting.enterprise_branded_signup_enabled')) {
      setEnterpriseBrandedSignupEnabled(
        nextSnap['affiliate_setting.enterprise_branded_signup_enabled'] ===
          'true'
      )
    }
    if (isClean('affiliate_setting.enterprise_quota_allocation_enabled')) {
      setEnterpriseQuotaAllocationEnabled(
        nextSnap['affiliate_setting.enterprise_quota_allocation_enabled'] ===
          'true'
      )
    }
    if (isClean('affiliate_setting.enterprise_allocation_single_cap')) {
      setEnterpriseAllocSingleCapInput(
        nextSnap['affiliate_setting.enterprise_allocation_single_cap']
      )
    }
    if (isClean('affiliate_setting.enterprise_allocation_daily_cap')) {
      setEnterpriseAllocDailyCapInput(
        nextSnap['affiliate_setting.enterprise_allocation_daily_cap']
      )
    }
    if (isClean('affiliate_setting.enterprise_webhook_enabled')) {
      setEnterpriseWebhookEnabled(
        nextSnap['affiliate_setting.enterprise_webhook_enabled'] === 'true'
      )
    }
    if (isClean('affiliate_setting.payout_enabled')) {
      setPayoutEnabled(nextSnap['affiliate_setting.payout_enabled'] === 'true')
    }
    if (isClean('affiliate_setting.payout_min_quota')) {
      setPayoutMinQuotaInput(nextSnap['affiliate_setting.payout_min_quota'])
    }
    if (isClean('affiliate_setting.payout_methods')) {
      setPayoutMethods(
        parsePayoutMethods(nextSnap['affiliate_setting.payout_methods'])
      )
    }
    if (isClean('affiliate_setting.enterprise_require_invoice')) {
      setEnterpriseRequireInvoice(
        nextSnap['affiliate_setting.enterprise_require_invoice'] === 'true'
      )
    }
  }, [baselineKey, isSaving])

  const changedEntries = useMemo(() => {
    const entries: Array<[keyof NormalizedOptionsSnapshot, string]> = []
    for (const key of Object.keys(
      currentSnapshot
    ) as Array<keyof NormalizedOptionsSnapshot>) {
      if (currentSnapshot[key] !== baseline[key]) {
        entries.push([key, currentSnapshot[key]])
      }
    }
    return entries
  }, [currentSnapshot, baseline])

  const isDirty = changedEntries.length > 0

  const handleSave = async () => {
    setSubmitError(null)

    if (!depthValid) {
      setSubmitError(
        t('Max agent depth must be between {{min}} and {{max}}', {
          min: MIN_DEPTH_LIMIT,
          max: MAX_DEPTH_LIMIT,
        })
      )
      return
    }
    if (!maxCodesValid) {
      setSubmitError(
        t('Max invite codes per agent must be between 1 and {{max}}', {
          max: MAX_CODES_LIMIT,
        })
      )
      return
    }
    if (!entMaxCodesValid) {
      setSubmitError(
        t('Enterprise max invite codes must be between 1 and {{max}}', {
          max: MAX_ENTERPRISE_CODES_LIMIT,
        })
      )
      return
    }
    if (!entMaxSeatsValid) {
      setSubmitError(
        t('Enterprise max team seats must be between 1 and {{max}}', {
          max: MAX_ENTERPRISE_SEATS_LIMIT,
        })
      )
      return
    }
    if (!allocSingleCapValid) {
      setSubmitError(
        t('Enterprise allocation single cap must be a non-negative integer')
      )
      return
    }
    if (!allocDailyCapValid) {
      setSubmitError(
        t('Enterprise allocation daily cap must be a non-negative integer')
      )
      return
    }
    if (!payoutMinQuotaValid) {
      setSubmitError(t('Minimum payout quota must be a positive integer'))
      return
    }
    if (rateCheck.errorKey) {
      setSubmitError(t(rateCheck.errorKey, rateCheck.errorParams))
      return
    }
    if (bonusCheck.errorKey) {
      setSubmitError(t(bonusCheck.errorKey, bonusCheck.errorParams))
      return
    }

    if (changedEntries.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    if (!complianceConfirmed) {
      const activatingTopup = changedEntries.some(
        ([k, v]) =>
          k === 'affiliate_setting.topup_commission_enabled' && v === 'true'
      )
      const activatingBonuses =
        changedEntries.some(
          ([k]) => k === 'affiliate_setting.register_bonus_levels'
        ) && bonusCheck.hasPositive
      const activatingPayout = changedEntries.some(
        ([k, v]) => k === 'affiliate_setting.payout_enabled' && v === 'true'
      )
      if (activatingTopup || activatingBonuses || activatingPayout) {
        setSubmitError(
          t(
            'Top-up commissions, non-zero registration bonuses, and affiliate payouts require compliance confirmation in Payment Gateway settings.'
          )
        )
        return
      }
    }

    setIsSaving(true)
    try {
      for (const [key, value] of changedEntries) {
        await updateOption.mutateAsync({ key, value })
      }
    } catch {
      // useUpdateOption.onError already surfaces the server error toast.
    } finally {
      setIsSaving(false)
    }
  }

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void handleSave()
  }

  const handleReset = () => {
    setEnabled(baseline['affiliate_setting.enabled'] === 'true')
    setInviteOnlyRegister(
      baseline['affiliate_setting.invite_only_register'] === 'true'
    )
    setAllowNonAgentInvite(
      baseline['affiliate_setting.allow_non_agent_invite'] === 'true'
    )
    setMaxAgentDepthInput(baseline['affiliate_setting.max_agent_depth'])
    setMaxCodesInput(baseline['affiliate_setting.max_codes_per_agent'])
    setTopupCommissionEnabled(
      baseline['affiliate_setting.topup_commission_enabled'] === 'true'
    )
    setCommissionMode(
      baseline['affiliate_setting.commission_mode'] === 'differential'
        ? 'differential'
        : 'fixed_by_depth'
    )
    setCommissionOnlyForAgents(
      baseline['affiliate_setting.commission_only_for_agents'] === 'true'
    )
    setInactivePolicy(
      baseline['affiliate_setting.inactive_ancestor_policy'] === 'rollup'
        ? 'rollup'
        : 'skip'
    )
    setRateInputs(
      parseRatesToPercentStrings(
        baseline['affiliate_setting.topup_commission_rates']
      )
    )
    setBonusInputs(
      parseRegisterBonuses(baseline['affiliate_setting.register_bonus_levels'])
    )
    setSources(
      parseCommissionSources(baseline['affiliate_setting.commission_sources'])
    )
    setPersonalApplyEnabled(
      baseline['affiliate_setting.personal_apply_enabled'] === 'true'
    )
    setPersonalAutoApprove(
      baseline['affiliate_setting.personal_auto_approve'] === 'true'
    )
    setPersonalCanCreateSubAgent(
      baseline['affiliate_setting.personal_can_create_sub_agent'] === 'true'
    )
    setEnterpriseApplyEnabled(
      baseline['affiliate_setting.enterprise_apply_enabled'] === 'true'
    )
    setEnterpriseMaxCodesInput(
      baseline['affiliate_setting.enterprise_max_codes']
    )
    setEnterpriseMaxSeatsInput(
      baseline['affiliate_setting.enterprise_max_seats']
    )
    setEnterpriseBrandedSignupEnabled(
      baseline['affiliate_setting.enterprise_branded_signup_enabled'] === 'true'
    )
    setEnterpriseQuotaAllocationEnabled(
      baseline['affiliate_setting.enterprise_quota_allocation_enabled'] ===
        'true'
    )
    setEnterpriseAllocSingleCapInput(
      baseline['affiliate_setting.enterprise_allocation_single_cap']
    )
    setEnterpriseAllocDailyCapInput(
      baseline['affiliate_setting.enterprise_allocation_daily_cap']
    )
    setEnterpriseWebhookEnabled(
      baseline['affiliate_setting.enterprise_webhook_enabled'] === 'true'
    )
    setPayoutEnabled(baseline['affiliate_setting.payout_enabled'] === 'true')
    setPayoutMinQuotaInput(baseline['affiliate_setting.payout_min_quota'])
    setPayoutMethods(
      parsePayoutMethods(baseline['affiliate_setting.payout_methods'])
    )
    setEnterpriseRequireInvoice(
      baseline['affiliate_setting.enterprise_require_invoice'] === 'true'
    )
    setSubmitError(null)
  }

  const handleTogglePayoutMethod = (
    method: AffiliatePayoutMethod,
    checked: boolean
  ) => {
    setPayoutMethods((prev) => {
      if (checked) {
        return prev.includes(method) ? prev : [...prev, method]
      }
      return prev.filter((item) => item !== method)
    })
  }

  const levelIndices = Array.from({ length: effectiveDepth }, (_, idx) => idx)

  return (
    <SettingsSection title={t('Referral & Agents')}>
      <FormNavigationGuard when={isDirty} />

      {!complianceConfirmed ? (
        <Alert variant='destructive' className='rounded-[2px]'>
          <AlertTriangle aria-hidden='true' />
          <AlertTitle>{t('Payment Compliance Confirmation Required')}</AlertTitle>
          <AlertDescription className='flex flex-wrap items-center gap-2'>
            <span>
              {t(
                'Top-up commissions, multi-level registration bonuses, and affiliate payouts are locked until payment compliance terms are confirmed in Payment Gateway settings.'
              )}
            </span>
            <Link
              to='/system-settings/billing/$section'
              params={{ section: 'payment' }}
              className='font-mono text-xs font-semibold underline underline-offset-4'
            >
              {t('Go to Payment Gateway')}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      {submitError ? (
        <Alert variant='destructive' className='rounded-[2px]'>
          <AlertTriangle aria-hidden='true' />
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <SettingsForm onSubmit={handleFormSubmit}>
        <SettingsPageFormActions
          onSave={() => void handleSave()}
          onReset={handleReset}
          isSaving={updateOption.isPending || isSaving}
          isSaveDisabled={!isDirty}
          isResetDisabled={!isDirty}
        />
        <FormDirtyIndicator isDirty={isDirty} />

        {/* Core Program & Access Switches */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>{t('Invitation & Access')}</div>
          <SettingsSwitchField
            controlId='affiliate-enabled'
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={isSaving}
            label={t('Enable Referral & Agent System')}
            description={t(
              'Master toggle for invite codes, agent hierarchies, and referral tracking.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-invite-only'
            checked={inviteOnlyRegister}
            onCheckedChange={setInviteOnlyRegister}
            disabled={isSaving}
            label={t('Invite-Only Registration')}
            description={t(
              'Require a valid invitation code for all new password, OAuth, and WeChat registrations.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-allow-non-agent'
            checked={allowNonAgentInvite}
            onCheckedChange={setAllowNonAgentInvite}
            disabled={isSaving}
            label={t('Allow Non-Agent Users to Invite')}
            description={t(
              'When disabled, only active authorized agents may create or issue invitation codes.'
            )}
          />
        </SettingsControlGroup>

        {/* Agent Onboarding (Personal & Enterprise) */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>
            {t('Agent Onboarding (Personal & Enterprise)')}
          </div>
          <SettingsSwitchField
            controlId='affiliate-personal-apply-enabled'
            checked={personalApplyEnabled}
            onCheckedChange={setPersonalApplyEnabled}
            disabled={isSaving}
            label={t('Allow Personal Agent Self-Application')}
            description={t(
              'Let ordinary users submit an application to become a Personal agent from the referral portal.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-personal-auto-approve'
            checked={personalAutoApprove}
            onCheckedChange={setPersonalAutoApprove}
            disabled={isSaving}
            label={t('Auto-Approve Personal Agent Applications')}
            description={t(
              'Immediately provision a Personal agent profile upon submission without manual admin review.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-personal-can-create-sub'
            checked={personalCanCreateSubAgent}
            onCheckedChange={setPersonalCanCreateSubAgent}
            disabled={isSaving}
            label={t('Grant Sub-Agent Recruitment to New Personal Agents')}
            description={t(
              'Default sub-agent recruitment permission for newly approved or auto-approved Personal agents.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-enterprise-apply-enabled'
            checked={enterpriseApplyEnabled}
            onCheckedChange={setEnterpriseApplyEnabled}
            disabled={isSaving}
            label={t('Allow Enterprise Partner KYB Application')}
            description={t(
              'Allow users and active Personal agents to submit Enterprise KYB onboarding or upgrade applications.'
            )}
          />
        </SettingsControlGroup>

        {/* Hierarchy Bounds */}
        <SettingsFormGrid>
          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-max-depth'>
                {t('Max Agent Hierarchy Depth')}
              </Label>
              <Input
                id='affiliate-max-depth'
                type='number'
                min={MIN_DEPTH_LIMIT}
                max={MAX_DEPTH_LIMIT}
                value={maxAgentDepthInput}
                onChange={(e) => setMaxAgentDepthInput(e.target.value)}
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Maximum upline & sub-agent levels evaluated for hierarchy and commissions (1–5).'
                )}
              </p>
            </div>
          </SettingsFormGridItem>

          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-max-codes'>
                {t('Max Invite Codes per Agent')}
              </Label>
              <Input
                id='affiliate-max-codes'
                type='number'
                min={1}
                max={MAX_CODES_LIMIT}
                value={maxCodesInput}
                onChange={(e) => setMaxCodesInput(e.target.value)}
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Maximum active/disabled invite codes each Personal agent can hold simultaneously (1–500).'
                )}
              </p>
            </div>
          </SettingsFormGridItem>
        </SettingsFormGrid>

        {/* Enterprise Capabilities & Caps */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>
            {t('Enterprise Capabilities & Caps')}
          </div>
          <SettingsSwitchField
            controlId='affiliate-enterprise-branded-signup'
            checked={enterpriseBrandedSignupEnabled}
            onCheckedChange={setEnterpriseBrandedSignupEnabled}
            disabled={isSaving}
            label={t('Enable Enterprise Co-Branded Sign-Up')}
            description={t(
              'Display verified Enterprise partner logo, welcome message, and support contact on /sign-up?aff= links.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-enterprise-quota-allocation'
            checked={enterpriseQuotaAllocationEnabled}
            onCheckedChange={setEnterpriseQuotaAllocationEnabled}
            disabled={isSaving}
            label={t('Enable Enterprise Downline Quota Allocation')}
            description={t(
              'Allow authorized Enterprise workspaces to distribute wallet or affiliate reward quota directly to downline users.'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-enterprise-webhook-enabled'
            checked={enterpriseWebhookEnabled}
            onCheckedChange={setEnterpriseWebhookEnabled}
            disabled={isSaving}
            label={t('Enable Enterprise Outbound Webhooks')}
            description={t(
              'Allow Enterprise partners to subscribe to signed HMAC-SHA256 lifecycle events over HTTPS.'
            )}
          />
        </SettingsControlGroup>

        <SettingsFormGrid>
          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-enterprise-max-codes'>
                {t('Enterprise Max Invite Codes')}
              </Label>
              <Input
                id='affiliate-enterprise-max-codes'
                type='number'
                min={1}
                max={MAX_ENTERPRISE_CODES_LIMIT}
                value={enterpriseMaxCodesInput}
                onChange={(e) => setEnterpriseMaxCodesInput(e.target.value)}
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Default invite code quota for Enterprise partners unless overridden per agent (1–1000).'
                )}
              </p>
            </div>
          </SettingsFormGridItem>

          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-enterprise-max-seats'>
                {t('Enterprise Max Team Seats')}
              </Label>
              <Input
                id='affiliate-enterprise-max-seats'
                type='number'
                min={1}
                max={MAX_ENTERPRISE_SEATS_LIMIT}
                value={enterpriseMaxSeatsInput}
                onChange={(e) => setEnterpriseMaxSeatsInput(e.target.value)}
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Maximum active delegated operator seats (manager/sales/finance) per Enterprise workspace (1–200).'
                )}
              </p>
            </div>
          </SettingsFormGridItem>

          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-enterprise-alloc-single-cap'>
                {t('Enterprise Allocation Single Cap')}
              </Label>
              <Input
                id='affiliate-enterprise-alloc-single-cap'
                type='number'
                min={0}
                step={1}
                value={enterpriseAllocSingleCapInput}
                onChange={(e) =>
                  setEnterpriseAllocSingleCapInput(e.target.value)
                }
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground font-mono text-xs tabular-nums'>
                {parsedAllocSingleCap && parsedAllocSingleCap > 0
                  ? t('Limit: {{quota}} per transfer', {
                      quota: formatQuota(parsedAllocSingleCap),
                    })
                  : t('0 = Unlimited per allocation')}
              </p>
            </div>
          </SettingsFormGridItem>

          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-enterprise-alloc-daily-cap'>
                {t('Enterprise Allocation Daily Cap')}
              </Label>
              <Input
                id='affiliate-enterprise-alloc-daily-cap'
                type='number'
                min={0}
                step={1}
                value={enterpriseAllocDailyCapInput}
                onChange={(e) =>
                  setEnterpriseAllocDailyCapInput(e.target.value)
                }
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground font-mono text-xs tabular-nums'>
                {parsedAllocDailyCap && parsedAllocDailyCap > 0
                  ? t('Limit: {{quota}} per UTC day', {
                      quota: formatQuota(parsedAllocDailyCap),
                    })
                  : t('0 = Unlimited daily allocations')}
              </p>
            </div>
          </SettingsFormGridItem>
        </SettingsFormGrid>

        {/* Payouts & Corporate Invoicing */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>
            {t('Payouts & Corporate Invoicing')}
          </div>
          <SettingsSwitchField
            controlId='affiliate-payout-enabled'
            checked={payoutEnabled}
            onCheckedChange={setPayoutEnabled}
            disabled={isSaving}
            label={t('Enable Affiliate Cash Payouts')}
            description={t(
              'Allow Personal and Enterprise agents to withdraw accrued affiliate rewards into settlement payouts (compliance-gated).'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-enterprise-require-invoice'
            checked={enterpriseRequireInvoice}
            onCheckedChange={setEnterpriseRequireInvoice}
            disabled={isSaving}
            label={t('Require Corporate VAT Invoice for Enterprise Payouts')}
            description={t(
              'Enforce VAT invoice declaration on submission and require invoice receipt confirmation before marking Enterprise payouts paid.'
            )}
          />
        </SettingsControlGroup>

        <SettingsFormGrid>
          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-payout-min-quota'>
                {t('Minimum Payout Quota')}
              </Label>
              <Input
                id='affiliate-payout-min-quota'
                type='number'
                min={1}
                step={1}
                value={payoutMinQuotaInput}
                onChange={(e) => setPayoutMinQuotaInput(e.target.value)}
                className='rounded-[2px] font-mono'
              />
              <p className='text-muted-foreground font-mono text-xs tabular-nums'>
                {parsedPayoutMinQuota && parsedPayoutMinQuota >= 1
                  ? t('Minimum threshold: {{quota}}', {
                      quota: formatQuota(parsedPayoutMinQuota),
                    })
                  : t('Must be a positive integer quota amount')}
              </p>
            </div>
          </SettingsFormGridItem>
        </SettingsFormGrid>

        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>
            {t('Enabled Payout Settlement Methods')}
          </div>
          {PAYOUT_METHOD_OPTIONS.map((option) => (
            <SettingsSwitchRow key={option.id}>
              <SettingsSwitchContent>
                <Label
                  htmlFor={`affiliate-payout-method-${option.id}`}
                  className='text-sm font-medium'
                >
                  {t(option.labelKey)}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(option.descriptionKey)}
                </p>
              </SettingsSwitchContent>
              <Switch
                id={`affiliate-payout-method-${option.id}`}
                checked={payoutMethods.includes(option.id)}
                onCheckedChange={(checked) =>
                  handleTogglePayoutMethod(option.id, checked)
                }
                disabled={isSaving}
              />
            </SettingsSwitchRow>
          ))}
        </SettingsControlGroup>

        {/* Commission Engine */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>{t('Commission Engine')}</div>
          <SettingsSwitchField
            controlId='affiliate-topup-commission-enabled'
            checked={topupCommissionEnabled}
            onCheckedChange={setTopupCommissionEnabled}
            disabled={isSaving}
            label={t('Enable Top-Up Commissions')}
            description={t(
              'Settle multi-level commissions on eligible recharge and subscription orders (compliance-gated).'
            )}
          />
          <SettingsSwitchField
            controlId='affiliate-commission-only-agents'
            checked={commissionOnlyForAgents}
            onCheckedChange={setCommissionOnlyForAgents}
            disabled={isSaving}
            label={t('Pay Commissions to Authorized Agents Only')}
            description={t(
              'When enabled, non-agent inviters do not receive top-up commissions.'
            )}
          />
        </SettingsControlGroup>

        <SettingsFormGrid>
          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-commission-mode'>
                {t('Commission Calculation Mode')}
              </Label>
              <Select
                value={commissionMode}
                onValueChange={(value) => {
                  if (value === 'fixed_by_depth' || value === 'differential') {
                    setCommissionMode(value)
                  }
                }}
              >
                <SelectTrigger
                  id='affiliate-commission-mode'
                  className='w-full rounded-[2px]'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value='fixed_by_depth'>
                      {t('Fixed by Depth (L1 / L2 / L3...)')}
                    </SelectItem>
                    <SelectItem value='differential'>
                      {t('Differential (Tier Spread)')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className='text-muted-foreground text-xs'>
                {commissionMode === 'differential'
                  ? t(
                      'Each ancestor earns the positive spread between their tier rate and the highest lower-tier rate already paid.'
                    )
                  : t(
                      'Each ancestor earns the rate configured for their exact depth (L1, L2, ...) up to max depth.'
                    )}
              </p>
            </div>
          </SettingsFormGridItem>

          <SettingsFormGridItem>
            <div className='space-y-1.5'>
              <Label htmlFor='affiliate-inactive-policy'>
                {t('Inactive / Frozen Ancestor Policy')}
              </Label>
              <Select
                value={inactivePolicy}
                onValueChange={(value) => {
                  if (value === 'skip' || value === 'rollup') {
                    setInactivePolicy(value)
                  }
                }}
              >
                <SelectTrigger
                  id='affiliate-inactive-policy'
                  className='w-full rounded-[2px]'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value='skip'>
                      {t('Skip (Do not reallocate)')}
                    </SelectItem>
                    <SelectItem value='rollup'>
                      {t('Roll Up (Pass slot to next active ancestor)')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className='text-muted-foreground text-xs'>
                {inactivePolicy === 'rollup'
                  ? t(
                      'Inactive or ineligible ancestors are skipped and the depth slot rolls up to the next eligible upline.'
                    )
                  : t(
                      'Inactive or ineligible ancestors forfeit their depth slot without shifting deeper ancestors upward.'
                    )}
              </p>
            </div>
          </SettingsFormGridItem>
        </SettingsFormGrid>

        {/* Top-Up Commission Rates per Level */}
        <SettingsControlGroup className='rounded-[2px] p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='space-y-0.5'>
              <div className='text-sm font-medium'>
                {t('Top-Up Commission Rates (%)')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Configure percentage payout per hierarchy level. Each rate and the sum across all levels must not exceed {{max}}%.',
                  { max: MAX_RATE_PERCENT }
                )}
              </p>
            </div>
            <span
              className={
                rateCheck.errorKey
                  ? 'border-destructive/40 bg-destructive/10 text-destructive rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums'
                  : 'border-border bg-card text-foreground rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums'
              }
            >
              {t('Total: {{total}}% / {{max}}%', {
                total: rateCheck.totalPercent,
                max: MAX_RATE_PERCENT,
              })}
            </span>
          </div>

          <div className='grid grid-cols-2 gap-3 sm:grid-cols-5'>
            {levelIndices.map((idx) => (
              <div key={`rate-level-${idx + 1}`} className='space-y-1'>
                <Label
                  htmlFor={`affiliate-rate-l${idx + 1}`}
                  className='font-mono text-xs'
                >
                  {t('Level {{level}} (%)', { level: idx + 1 })}
                </Label>
                <Input
                  id={`affiliate-rate-l${idx + 1}`}
                  type='number'
                  min={0}
                  max={MAX_RATE_PERCENT}
                  step='0.1'
                  value={rateInputs[idx] ?? '0'}
                  onChange={(e) => {
                    const next = [...rateInputs]
                    while (next.length <= idx) next.push('0')
                    next[idx] = e.target.value
                    setRateInputs(next)
                  }}
                  className='h-8 rounded-[2px] font-mono text-xs'
                />
              </div>
            ))}
          </div>

          {rateCheck.errorKey ? (
            <p className='text-destructive text-xs font-medium' role='alert'>
              {t(rateCheck.errorKey, rateCheck.errorParams)}
            </p>
          ) : null}
        </SettingsControlGroup>

        {/* Multi-Level Registration Bonuses */}
        <SettingsControlGroup className='rounded-[2px] p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='space-y-0.5'>
              <div className='text-sm font-medium'>
                {t('Multi-Level Registration Bonus Quota')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Leave all levels empty ([]) to fall back to the legacy Inviter Reward (QuotaForInviter) for L1 only. Any non-zero level requires compliance confirmation.'
                )}
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-7 rounded-[2px] font-mono text-[11px]'
              onClick={() => setBonusInputs([])}
            >
              <RotateCcw className='size-3' aria-hidden='true' />
              {t('Use Legacy Fallback')}
            </Button>
          </div>

          <div className='grid grid-cols-2 gap-3 sm:grid-cols-5'>
            {levelIndices.map((idx) => {
              const rawVal = bonusInputs[idx] ?? ''
              const trimmedVal = rawVal.trim()
              const numVal = Number.parseInt(trimmedVal, 10)
              const isValidSafeBonus =
                trimmedVal !== '' &&
                /^\d+$/.test(trimmedVal) &&
                Number.isSafeInteger(numVal) &&
                String(numVal) === trimmedVal &&
                numVal >= 0
              return (
                <div key={`bonus-level-${idx + 1}`} className='space-y-1'>
                  <Label
                    htmlFor={`affiliate-bonus-l${idx + 1}`}
                    className='font-mono text-xs'
                  >
                    {t('Level {{level}} Quota', { level: idx + 1 })}
                  </Label>
                  <Input
                    id={`affiliate-bonus-l${idx + 1}`}
                    type='number'
                    min={0}
                    step={1}
                    placeholder={t('Empty')}
                    value={rawVal}
                    onChange={(e) => {
                      const next = [...bonusInputs]
                      while (next.length <= idx) next.push('')
                      next[idx] = e.target.value
                      setBonusInputs(next)
                    }}
                    className='h-8 rounded-[2px] font-mono text-xs'
                  />
                  <p className='text-muted-foreground font-mono text-[10px] tabular-nums'>
                    {isValidSafeBonus ? formatQuota(numVal) : t('Fallback / 0')}
                  </p>
                </div>
              )
            })}
          </div>

          {bonusCheck.errorKey ? (
            <p className='text-destructive text-xs font-medium' role='alert'>
              {t(bonusCheck.errorKey, bonusCheck.errorParams)}
            </p>
          ) : null}
        </SettingsControlGroup>

        {/* Commission Sources */}
        <SettingsControlGroup className='rounded-[2px]'>
          <div className='lyber-eyebrow px-1'>
            {t('Eligible Commission Sources')}
          </div>
          <SettingsSwitchRow>
            <SettingsSwitchContent>
              <Label
                htmlFor='affiliate-source-online-topup'
                className='text-sm font-medium'
              >
                {t('Online Top-Up')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'External payment gateway recharges (Epay, Stripe, Creem, Waffo, Pancake).'
                )}
              </p>
            </SettingsSwitchContent>
            <Switch
              id='affiliate-source-online-topup'
              checked={sources.online_topup}
              onCheckedChange={(checked) =>
                setSources((prev) => ({ ...prev, online_topup: checked }))
              }
              disabled={isSaving}
            />
          </SettingsSwitchRow>

          <SettingsSwitchRow>
            <SettingsSwitchContent>
              <Label
                htmlFor='affiliate-source-subscription'
                className='text-sm font-medium'
              >
                {t('Paid Subscriptions')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'External paid subscription plan orders (wallet balance-paid orders are always excluded).'
                )}
              </p>
            </SettingsSwitchContent>
            <Switch
              id='affiliate-source-subscription'
              checked={sources.subscription}
              onCheckedChange={(checked) =>
                setSources((prev) => ({ ...prev, subscription: checked }))
              }
              disabled={isSaving}
            />
          </SettingsSwitchRow>

          <SettingsSwitchRow>
            <SettingsSwitchContent>
              <Label
                htmlFor='affiliate-source-redemption'
                className='text-sm font-medium'
              >
                {t('Redemption Codes')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t('Quota redeemed via redemption codes.')}
              </p>
            </SettingsSwitchContent>
            <Switch
              id='affiliate-source-redemption'
              checked={sources.redemption}
              onCheckedChange={(checked) =>
                setSources((prev) => ({ ...prev, redemption: checked }))
              }
              disabled={isSaving}
            />
          </SettingsSwitchRow>

          <SettingsSwitchRow>
            <SettingsSwitchContent>
              <Label
                htmlFor='affiliate-source-manual-topup'
                className='text-sm font-medium'
              >
                {t('Manual Top-Up Completion')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t('Orders manually marked completed by administrators.')}
              </p>
            </SettingsSwitchContent>
            <Switch
              id='affiliate-source-manual-topup'
              checked={sources.manual_topup}
              onCheckedChange={(checked) =>
                setSources((prev) => ({ ...prev, manual_topup: checked }))
              }
              disabled={isSaving}
            />
          </SettingsSwitchRow>
        </SettingsControlGroup>
      </SettingsForm>
    </SettingsSection>
  )
}
