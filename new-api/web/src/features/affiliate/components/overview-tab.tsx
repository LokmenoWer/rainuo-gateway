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
import { useMutation } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  Building2,
  Coins,
  KeyRound,
  Loader2,
  QrCode,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TitledCard } from '@/components/ui/titled-card'
import { toIntlLocale } from '@/i18n/languages'
import { getSelf } from '@/lib/api'
import { getCurrencyFractionDigits } from '@/lib/currency'
import {
  formatNumber,
  formatQuota,
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerMessage,
} from '@/lib/server-error-message'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import { transferAffiliateRewards } from '../api'
import {
  AFFILIATE_PERM,
  buildInviteShareLink,
  COMMISSION_MODE,
  formatRatePercent,
  getAgentStatusMeta,
  getMemberRoleLabelKey,
  hasAffiliatePermission,
  isEnterpriseAgentOverview,
  isOwnerActorOverview,
  isSalesActorOverview,
  type AffiliateTabId,
} from '../constants'
import type { AffiliateOverviewResponse } from '../types'

interface OverviewTabProps {
  overview: AffiliateOverviewResponse
  onTransferred: () => void
  onNavigateTab?: (tab: AffiliateTabId) => void
  onOpenUpgrade?: () => void
}

export function AffiliateOverviewTab({
  overview,
  onTransferred,
  onNavigateTab,
  onOpenUpgrade,
}: OverviewTabProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [transferOpen, setTransferOpen] = useState(false)

  const isEnterprise = isEnterpriseAgentOverview(overview)
  const isOwner = isOwnerActorOverview(overview)
  const isSales = isSalesActorOverview(overview)
  const canReadCodes = hasAffiliatePermission(
    overview,
    AFFILIATE_PERM.CODES_READ
  )
  const canRequestPayout =
    Boolean(overview.payout_enabled) &&
    hasAffiliatePermission(overview, AFFILIATE_PERM.PAYOUTS_WRITE)
  const canOpenEnterpriseSettings =
    isEnterprise &&
    (hasAffiliatePermission(overview, AFFILIATE_PERM.ENTERPRISE_PROFILE_WRITE) ||
      hasAffiliatePermission(overview, AFFILIATE_PERM.MEMBERS_READ) ||
      hasAffiliatePermission(overview, AFFILIATE_PERM.WEBHOOK_MANAGE))

  const shareUrl = buildInviteShareLink(overview.aff_code)
  const minTransferQuota = Math.max(1, overview.min_transfer_quota || 1)
  const canTransfer =
    isOwner &&
    overview.payment_compliance_confirmed &&
    overview.aff_quota >= minTransferQuota

  const depths = Array.from(
    { length: Math.max(1, overview.max_agent_depth || 1) },
    (_, idx) => idx + 1
  )

  const agentStatusMeta = overview.agent
    ? getAgentStatusMeta(overview.agent.status)
    : null
  const escrowedPayoutQuota = overview.escrowed_payout_quota ?? 0

  return (
    <div className='space-y-4 sm:space-y-5'>
      {!overview.payment_compliance_confirmed ? (
        <Alert className='rounded-[2px]'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('Compliance confirmation pending')}</AlertTitle>
          <AlertDescription>
            {t(
              'Commission payouts and wallet transfers are paused until the administrator confirms compliance terms.'
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {!isOwner && overview.actor_role ? (
        <Alert className='rounded-[2px]'>
          <Building2 className='size-4' aria-hidden='true' />
          <AlertTitle>
            {t('Delegated Enterprise Workspace ({{role}})', {
              role: t(getMemberRoleLabelKey(overview.actor_role)),
            })}
          </AlertTitle>
          <AlertDescription>
            {t(
              'You are acting on {{workspace}} with {{role}} permissions. Direct wallet transfers are restricted to the enterprise owner.',
              {
                workspace:
                  overview.agent?.brand_name ||
                  overview.agent?.company_name ||
                  `#${overview.user_id}`,
                role: t(getMemberRoleLabelKey(overview.actor_role)),
              }
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Lyber 4-column KPI strip */}
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
        {/* [01] Electric Gold Pending Rewards KPI (or 30d Sales Commission for sales operators) */}
        <div className='min-w-0 rounded-[2px] border border-[#0b0b0a]/25 bg-[var(--lyber-accent,#ffd700)] p-5 text-[#0b0b0a]'>
          <div className='flex items-start justify-between gap-3'>
            <div className='flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] text-[#0b0b0a]/75 uppercase'>
              <span>[01]</span>
              <span className='truncate'>
                {isSales ? t('Settled Commissions') : t('Available Rewards')}
              </span>
            </div>
            <div
              className='flex size-8 shrink-0 items-center justify-center rounded-[2px] bg-[#0b0b0a] text-[#ffd700]'
              aria-hidden='true'
            >
              <Coins className='size-4' />
            </div>
          </div>

          <div className='font-display mt-3 text-3xl font-extrabold tracking-[-0.03em] break-all tabular-nums'>
            {formatQuota(
              isSales ? overview.commission_30d_quota : overview.aff_quota
            )}
          </div>

          {!isSales && escrowedPayoutQuota > 0 ? (
            <div className='mt-1 font-mono text-[11px] font-semibold text-[#0b0b0a]/80 tabular-nums'>
              {t('Escrowed in payouts: {{amount}}', {
                amount: formatQuota(escrowedPayoutQuota),
              })}
            </div>
          ) : null}

          {isSales ? (
            <p className='mt-3 font-mono text-[11px] text-[#0b0b0a]/75 tabular-nums'>
              {t('Last 30d: {{amount}} · {{count}} settled', {
                amount: formatQuota(overview.commission_30d_quota),
                count: formatNumber(overview.settled_commission_count, locale),
              })}
            </p>
          ) : (
            <div className='mt-3 flex flex-wrap items-center justify-between gap-2'>
              <span className='font-mono text-[11px] text-[#0b0b0a]/75'>
                {t('Min transfer: {{amount}}', {
                  amount: formatQuota(minTransferQuota),
                })}
              </span>
              <div className='flex flex-wrap items-center gap-1.5'>
                {isOwner ? (
                  <Button
                    type='button'
                    size='xs'
                    onClick={() => setTransferOpen(true)}
                    disabled={!canTransfer}
                    className='rounded-[2px] border border-[#0b0b0a] bg-[#0b0b0a] font-mono text-[11px] font-semibold tracking-[0.05em] text-[#ffd700] uppercase hover:bg-[#1f1f1c]'
                  >
                    <ArrowRightLeft className='size-3' aria-hidden='true' />
                    {t('Transfer to Balance')}
                  </Button>
                ) : null}
                {canRequestPayout && onNavigateTab ? (
                  <Button
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => onNavigateTab('payouts')}
                    className='rounded-[2px] border border-[#0b0b0a]/40 bg-transparent font-mono text-[11px] font-semibold tracking-[0.05em] text-[#0b0b0a] uppercase hover:bg-[#0b0b0a]/10'
                  >
                    <Banknote className='size-3' aria-hidden='true' />
                    {t('Payout')}
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* [02] Total Earned & 30d + Wallet Balance (or Sales Scope summary) */}
        <div className='border-border bg-card min-w-0 rounded-[2px] border p-5'>
          <div className='flex items-start justify-between gap-3'>
            <div className='text-muted-foreground flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
              <span>[02]</span>
              <span className='truncate'>
                {isSales ? t('Sales Scope: Own Codes') : t('Total Earned')}
              </span>
            </div>
            <div
              className='border-border bg-muted/50 text-foreground flex size-8 shrink-0 items-center justify-center rounded-[2px] border'
              aria-hidden='true'
            >
              <TrendingUp className='size-4' />
            </div>
          </div>
          {isSales ? (
            <>
              <div className='font-display text-foreground mt-3 text-2xl font-bold tracking-[-0.02em] tabular-nums'>
                {formatNumber(overview.settled_commission_count, locale)}
              </div>
              <p className='text-muted-foreground mt-2 text-xs'>
                {t(
                  'Creates and tracks own user invite codes, attributed customers, and commissions.'
                )}
              </p>
            </>
          ) : (
            <>
              <div className='font-display text-foreground mt-3 text-2xl font-bold tracking-[-0.02em] break-all tabular-nums'>
                {formatQuota(overview.aff_history_quota)}
              </div>
              <p className='text-muted-foreground mt-2 font-mono text-xs tabular-nums'>
                {t('Last 30d: {{amount}} · {{count}} settled', {
                  amount: formatQuota(overview.commission_30d_quota),
                  count: formatNumber(
                    overview.settled_commission_count,
                    locale
                  ),
                })}
              </p>
              {overview.wallet_quota != null ? (
                <p className='text-muted-foreground mt-1 font-mono text-[11px] tabular-nums'>
                  {t('Wallet balance: {{amount}}', {
                    amount: formatQuota(overview.wallet_quota),
                  })}
                </p>
              ) : null}
            </>
          )}
        </div>

        {/* [03] Team & Network */}
        <div className='border-border bg-card min-w-0 rounded-[2px] border p-5'>
          <div className='flex items-start justify-between gap-3'>
            <div className='text-muted-foreground flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
              <span>[03]</span>
              <span className='truncate'>{t('Team Network')}</span>
            </div>
            <div
              className='border-border bg-muted/50 text-foreground flex size-8 shrink-0 items-center justify-center rounded-[2px] border'
              aria-hidden='true'
            >
              <Users className='size-4' />
            </div>
          </div>
          <div className='font-display text-foreground mt-3 text-2xl font-bold tracking-[-0.02em] tabular-nums'>
            {formatNumber(overview.team_total_users, locale)}
          </div>
          <p className='text-muted-foreground mt-2 font-mono text-xs tabular-nums'>
            {t('Direct: {{direct}} · Sub-Agents: {{subAgents}}', {
              direct: formatNumber(overview.aff_count, locale),
              subAgents: formatNumber(overview.sub_agent_count, locale),
            })}
          </p>
          {isEnterprise && (overview.effective_max_seats ?? 0) > 0 ? (
            <p className='text-muted-foreground mt-1 font-mono text-[11px] tabular-nums'>
              {t('Team seats: {{active}} / {{max}}', {
                active: formatNumber(overview.active_seat_count ?? 0, locale),
                max: formatNumber(overview.effective_max_seats ?? 0, locale),
              })}
            </p>
          ) : null}
        </div>

        {/* [04] Active Invite Codes */}
        <div className='border-border bg-card min-w-0 rounded-[2px] border p-5'>
          <div className='flex items-start justify-between gap-3'>
            <div className='text-muted-foreground flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.09em] uppercase'>
              <span>[04]</span>
              <span className='truncate'>{t('Active Invite Codes')}</span>
            </div>
            <div
              className='border-border bg-muted/50 text-foreground flex size-8 shrink-0 items-center justify-center rounded-[2px] border'
              aria-hidden='true'
            >
              <KeyRound className='size-4' />
            </div>
          </div>
          <div className='font-display text-foreground mt-3 text-2xl font-bold tracking-[-0.02em] tabular-nums'>
            {formatNumber(overview.active_code_count, locale)}
            <span className='text-muted-foreground ml-1 font-mono text-sm font-normal'>
              / {formatNumber(overview.max_codes_per_agent, locale)}
            </span>
          </div>
          <div className='mt-2'>
            {onNavigateTab && canReadCodes ? (
              <button
                type='button'
                onClick={() => onNavigateTab('codes')}
                className='text-muted-foreground hover:text-foreground font-mono text-xs underline underline-offset-4 transition-colors'
              >
                {t('Manage distribution codes')}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Middle grid: Agent Tier & Rates + Personal Share Link & QR */}
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]'>
        {/* Agent Tier & Effective Commission Rates */}
        <TitledCard
          title={t('Agent Tier & Commission Schedule')}
          description={
            overview.is_agent && overview.agent
              ? t('Your active distribution tier and effective rate schedule.')
              : t('Standard referral account summary and platform rates.')
          }
          icon={<ShieldCheck className='size-4' />}
          accentColor='gold'
          disableHoverEffect
          action={
            onOpenUpgrade || (canOpenEnterpriseSettings && onNavigateTab) ? (
              <div className='flex flex-wrap items-center gap-2'>
                {onOpenUpgrade ? (
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={onOpenUpgrade}
                  >
                    <Building2 className='size-3' aria-hidden='true' />
                    {t('Upgrade to Enterprise')}
                  </Button>
                ) : null}
                {canOpenEnterpriseSettings && onNavigateTab ? (
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    onClick={() => onNavigateTab('enterprise')}
                  >
                    <Building2 className='size-3' aria-hidden='true' />
                    {t('Enterprise Settings')}
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
        >
          <div className='space-y-4'>
            <div className='border-border bg-muted/20 flex flex-wrap items-center gap-2 rounded-[2px] border p-3'>
              {overview.is_agent && overview.agent ? (
                <>
                  <Badge
                    variant={isEnterprise ? 'default' : 'secondary'}
                    className='rounded-[2px] font-mono text-[10px] tracking-[0.06em] uppercase'
                  >
                    {isEnterprise
                      ? t('Enterprise Partner')
                      : t('Personal Agent')}
                  </Badge>
                  <span className='lyber-flag'>
                    {t('Tier {{tier}} Agent', { tier: overview.agent.tier })}
                  </span>
                  {agentStatusMeta ? (
                    <StatusBadge
                      label={t(agentStatusMeta.labelKey)}
                      variant={agentStatusMeta.variant}
                      copyable={false}
                    />
                  ) : null}
                  <StatusBadge
                    label={
                      overview.agent.can_create_sub_agent
                        ? t('Sub-Agent Distribution Enabled')
                        : t('Direct User Invites Only')
                    }
                    variant={
                      overview.agent.can_create_sub_agent ? 'info' : 'neutral'
                    }
                    copyable={false}
                  />
                  {overview.agent.effective_max_sub_tier > 0 ? (
                    <span className='text-muted-foreground font-mono text-xs'>
                      {t('Max Sub-Tier: T{{tier}}', {
                        tier: overview.agent.effective_max_sub_tier,
                      })}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  <StatusBadge
                    label={
                      overview.agent && agentStatusMeta
                        ? t('Agent ({{status}})', {
                            status: t(agentStatusMeta.labelKey),
                          })
                        : t('Standard Referrer')
                    }
                    variant={agentStatusMeta?.variant ?? 'neutral'}
                    copyable={false}
                  />
                  <span className='text-muted-foreground text-xs'>
                    {overview.allow_non_agent_invite
                      ? t('You can invite new users with your personal code.')
                      : t('Only approved agents can generate new invite codes.')}
                  </span>
                </>
              )}
            </div>

            {/* Enterprise Capabilities & Caps Strip */}
            {isEnterprise && overview.agent ? (
              <div className='border-border bg-background grid grid-cols-2 gap-2.5 rounded-[2px] border p-3 font-mono text-[11px] sm:grid-cols-4'>
                <div>
                  <div className='text-muted-foreground text-[10px] uppercase'>
                    {t('Entity')}
                  </div>
                  <div className='mt-0.5 truncate font-semibold'>
                    {overview.agent.company_name ||
                      overview.agent.brand_name ||
                      '-'}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground text-[10px] uppercase'>
                    {t('Quota Allocation')}
                  </div>
                  <div className='mt-0.5 font-semibold'>
                    {overview.enterprise_quota_allocation_enabled &&
                    overview.agent.can_allocate_quota
                      ? t('Enabled')
                      : t('Disabled')}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground text-[10px] uppercase'>
                    {t('Branded Sign-Up')}
                  </div>
                  <div className='mt-0.5 font-semibold'>
                    {overview.enterprise_branded_signup_enabled
                      ? t('Active')
                      : t('Disabled')}
                  </div>
                </div>
                <div>
                  <div className='text-muted-foreground text-[10px] uppercase'>
                    {t('Webhooks')}
                  </div>
                  <div className='mt-0.5 font-semibold'>
                    {overview.enterprise_webhook_enabled &&
                    overview.agent.webhook_enabled
                      ? t('Enabled')
                      : t('Off')}
                  </div>
                </div>
              </div>
            ) : null}

            <div className='flex flex-wrap items-center gap-3 text-xs'>
              <div className='border-border flex items-center gap-2 rounded-[2px] border px-2.5 py-1.5 font-mono'>
                <span className='text-muted-foreground uppercase'>
                  {t('Mode')}:
                </span>
                <span className='font-semibold'>
                  {overview.commission_mode === COMMISSION_MODE.DIFFERENTIAL
                    ? t('Differential')
                    : t('Fixed by Depth')}
                </span>
              </div>
              <div className='border-border flex items-center gap-2 rounded-[2px] border px-2.5 py-1.5 font-mono'>
                <span className='text-muted-foreground uppercase'>
                  {t('Top-Up Commission')}:
                </span>
                <StatusBadge
                  label={
                    overview.topup_commission_enabled
                      ? t('Enabled')
                      : t('Disabled')
                  }
                  variant={
                    overview.topup_commission_enabled ? 'success' : 'neutral'
                  }
                  copyable={false}
                />
              </div>
              <div className='border-border flex items-center gap-2 rounded-[2px] border px-2.5 py-1.5 font-mono'>
                <span className='text-muted-foreground uppercase'>
                  {t('Max Depth')}:
                </span>
                <span className='font-semibold tabular-nums'>
                  L{overview.max_agent_depth}
                </span>
              </div>
            </div>

            {/* Effective rates + level headcount grid */}
            <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-3'>
              {depths.map((level) => {
                const rate = overview.effective_rates?.[String(level)] ?? 0
                const count = overview.level_counts?.[String(level)] ?? 0
                return (
                  <div
                    key={level}
                    className='border-border bg-background rounded-[2px] border p-3'
                  >
                    <div className='text-muted-foreground flex items-center justify-between font-mono text-[11px] font-semibold tracking-[0.08em] uppercase'>
                      <span>{t('Level {{level}}', { level })}</span>
                      <span>L{level}</span>
                    </div>
                    <div className='font-display mt-1.5 text-xl font-bold tabular-nums'>
                      {formatRatePercent(rate)}
                    </div>
                    <div className='text-muted-foreground mt-1 font-mono text-[11px] tabular-nums'>
                      {t('{{count}} members', {
                        count: formatNumber(count, locale),
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </TitledCard>

        {/* Personal Referral Link & QR Code (or Sales Own-Codes CTA) */}
        {isSales ? (
          <TitledCard
            title={t('Invite Codes')}
            description={t(
              'Creates and tracks own user invite codes, attributed customers, and commissions.'
            )}
            icon={<KeyRound className='size-4' />}
            accentColor='ink'
            disableHoverEffect
          >
            <div className='space-y-4'>
              <div className='border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border p-3'>
                <Badge
                  variant='secondary'
                  className='rounded-[2px] font-mono text-[10px] uppercase'
                >
                  {t('Sales Scope: Own Codes')}
                </Badge>
                <span className='font-mono text-xs font-semibold tabular-nums'>
                  {t('Active: {{active}} / {{limit}}', {
                    active: formatNumber(overview.active_code_count, locale),
                    limit: formatNumber(overview.max_codes_per_agent, locale),
                  })}
                </span>
              </div>
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {t(
                  'Create a trackable code to monitor campaigns or recruit sub-agents.'
                )}
              </p>
              {onNavigateTab && canReadCodes ? (
                <Button
                  type='button'
                  size='sm'
                  onClick={() => onNavigateTab('codes')}
                >
                  <KeyRound className='size-3.5' aria-hidden='true' />
                  {t('Manage distribution codes')}
                </Button>
              ) : null}
            </div>
          </TitledCard>
        ) : (
          <TitledCard
            title={t('Personal Share Link & QR')}
            description={t(
              'Share your default referral link or QR code to invite new members.'
            )}
            icon={<QrCode className='size-4' />}
            accentColor='ink'
            disableHoverEffect
          >
            <div className='space-y-4'>
              <div className='flex flex-col items-center gap-4 sm:flex-row sm:items-start'>
                <div className='border-border flex shrink-0 items-center justify-center rounded-[2px] border bg-white p-3'>
                  {shareUrl ? (
                    <QRCodeSVG value={shareUrl} size={128} />
                  ) : (
                    <div className='text-muted-foreground flex size-32 items-center justify-center font-mono text-xs'>
                      {t('No code')}
                    </div>
                  )}
                </div>

                <div className='w-full min-w-0 flex-1 space-y-3'>
                  <div className='space-y-1'>
                    <Label className='lyber-eyebrow'>
                      {t('Personal Invite Code')}
                    </Label>
                    <div className='flex items-center gap-2'>
                      <code className='border-border bg-muted/40 flex h-9 min-w-0 flex-1 items-center truncate rounded-[2px] border px-2.5 font-mono text-sm font-semibold'>
                        {overview.aff_code || '-'}
                      </code>
                      {overview.aff_code ? (
                        <CopyButton
                          value={overview.aff_code}
                          variant='outline'
                          className='size-9 rounded-[2px]'
                          iconClassName='size-4'
                          tooltip={t('Copy invite code')}
                          aria-label={t('Copy invite code')}
                        />
                      ) : null}
                    </div>
                  </div>

                  <div className='space-y-1'>
                    <Label className='lyber-eyebrow'>
                      {t('Registration Share URL')}
                    </Label>
                    <div className='flex items-center gap-2'>
                      <Input
                        value={shareUrl}
                        readOnly
                        className='bg-muted/30 h-9 min-w-0 flex-1 rounded-[2px] font-mono text-xs'
                      />
                      {shareUrl ? (
                        <CopyButton
                          value={shareUrl}
                          variant='outline'
                          className='size-9 rounded-[2px]'
                          iconClassName='size-4'
                          tooltip={t('Copy referral link')}
                          aria-label={t('Copy referral link')}
                        />
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </TitledCard>
        )}
      </div>

      {isOwner ? (
        <AffiliateTransferDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          availableQuota={overview.aff_quota}
          minTransferQuota={minTransferQuota}
          complianceConfirmed={overview.payment_compliance_confirmed}
          onSuccess={onTransferred}
        />
      ) : null}
    </div>
  )
}

interface AffiliateTransferDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  availableQuota: number
  minTransferQuota: number
  complianceConfirmed: boolean
  onSuccess: () => void
}

function AffiliateTransferDialog({
  open,
  onOpenChange,
  availableQuota,
  minTransferQuota,
  complianceConfirmed,
  onSuccess,
}: AffiliateTransferDialogProps) {
  const { t } = useTranslation()
  const step = getEditableQuotaStep()

  const minRaw = quotaUnitsToDollars(minTransferQuota)
  const minDigits = step >= 1 ? 0 : getCurrencyFractionDigits(minRaw)
  const minFactor = 10 ** minDigits
  let minAmount = Math.ceil(minRaw * minFactor - 1e-9) / minFactor
  if (parseQuotaFromDollars(minAmount) < minTransferQuota) {
    minAmount = Number((minAmount + 1 / minFactor).toFixed(minDigits))
  }

  const maxRaw = quotaUnitsToDollars(availableQuota)
  const maxDigits = step >= 1 ? 0 : getCurrencyFractionDigits(maxRaw)
  const maxFactor = 10 ** maxDigits
  let maxAmount = Math.floor(maxRaw * maxFactor + 1e-9) / maxFactor
  if (parseQuotaFromDollars(maxAmount) > availableQuota && maxAmount > 0) {
    maxAmount = Number(
      Math.max(0, maxAmount - 1 / maxFactor).toFixed(maxDigits)
    )
  }

  const [amountInput, setAmountInput] = useState<string>(String(minAmount))

  useEffect(() => {
    if (open) {
      setAmountInput(
        String(availableQuota >= minTransferQuota ? maxAmount : minAmount)
      )
    }
  }, [open, availableQuota, minTransferQuota, maxAmount, minAmount])

  const parsedAmount = Number(amountInput)
  const transferQuota = Number.isFinite(parsedAmount)
    ? parseQuotaFromDollars(parsedAmount)
    : 0
  const isValid =
    complianceConfirmed &&
    amountInput.trim() !== '' &&
    Number.isFinite(parsedAmount) &&
    transferQuota >= minTransferQuota &&
    transferQuota <= availableQuota

  const transferMutation = useMutation({
    mutationFn: async (quota: number) => {
      const res = await transferAffiliateRewards(quota)
      if (!res.success) {
        throw createServerError(res, t('Transfer failed'))
      }
      return res
    },
    onSuccess: (res) => {
      toast.success(getServerMessage(res) || t('Transfer successful'))
      void getSelf()
        .then((selfRes) => {
          if (selfRes?.success && selfRes.data) {
            useAuthStore.getState().auth.setUser(selfRes.data as AuthUser)
          }
        })
        .catch(() => {})
      onOpenChange(false)
      onSuccess()
    },
    onError: (error) => {
      handleServerError(error, t('Transfer failed'))
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Transfer Rewards to Wallet')}
      description={t(
        'Move settled referral rewards into your usable account balance.'
      )}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={transferMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => transferMutation.mutate(transferQuota)}
            disabled={!isValid || transferMutation.isPending}
          >
            {transferMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : null}
            {t('Transfer')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='border-border bg-muted/30 flex items-center justify-between rounded-[2px] border p-3'>
          <span className='lyber-eyebrow'>{t('Available Rewards')}</span>
          <span className='font-display text-lg font-bold tabular-nums'>
            {formatQuota(availableQuota)}
          </span>
        </div>

        <div className='space-y-2'>
          <div className='flex items-center justify-between'>
            <Label htmlFor='affiliate-transfer-amount' className='lyber-eyebrow'>
              {t('Transfer Amount')}
            </Label>
            <Button
              type='button'
              variant='ghost'
              size='xs'
              onClick={() => setAmountInput(String(maxAmount))}
              disabled={availableQuota < minTransferQuota}
              className='font-mono text-[11px] uppercase'
            >
              {t('Max')}
            </Button>
          </div>
          <Input
            id='affiliate-transfer-amount'
            type='number'
            min={minAmount}
            max={maxAmount}
            step={step}
            value={amountInput}
            onChange={(event) => setAmountInput(event.target.value)}
            className='rounded-[2px] font-mono text-base tabular-nums'
          />
          <p className='text-muted-foreground font-mono text-xs'>
            {t('Minimum: {{amount}}', {
              amount: formatQuota(minTransferQuota),
            })}
          </p>
        </div>
      </div>
    </Dialog>
  )
}
