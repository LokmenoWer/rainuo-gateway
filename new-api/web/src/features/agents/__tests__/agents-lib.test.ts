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
import { describe, expect, it } from 'vitest'

import {
  formatCashSnapshot,
  formatCommissionRate,
  formatCommissionRateMap,
  getAgentStatusMeta,
  getAgentTypeMeta,
  getAllocationPoolMeta,
  getApplicationStatusMeta,
  getCommissionSourceLabelKey,
  getCommissionStatusMeta,
  getInviteCodeStatusMeta,
  getInviteCodeTypeMeta,
  getInvoiceStatusMeta,
  getInvoiceTypeLabelKey,
  getPayoutMethodLabelKey,
  getPayoutStatusMeta,
  getSortedTierCounts,
  isValidHttpsUrl,
  parseCommissionPercentDraft,
  parseNonNegativeIntInput,
  parsePositiveIntInput,
  ratesToPercentDraft,
} from '../lib'
import {
  AFFILIATE_SOURCE_TYPE,
  AGENT_STATUS,
  AGENT_TYPE,
  ALLOCATION_SOURCE_POOL,
  APPLICATION_STATUS,
  COMMISSION_STATUS,
  INVITE_CODE_STATUS,
  INVITE_CODE_TYPE,
  INVOICE_STATUS,
  INVOICE_TYPE,
  PAYOUT_METHOD,
  PAYOUT_STATUS,
} from '../types'

describe('agents/lib helpers', () => {
  it('formats single and mapped commission rates cleanly', () => {
    expect(formatCommissionRate(0.1)).toBe('10%')
    expect(formatCommissionRate(0.025)).toBe('2.5%')
    expect(formatCommissionRate(0)).toBe('0%')
    expect(formatCommissionRate(null)).toBe('-')

    expect(formatCommissionRateMap({ 2: 0.05, 1: 0.1, 3: 0.02 })).toBe(
      'L1 10% · L2 5% · L3 2%'
    )
    expect(formatCommissionRateMap({})).toBe('')
  })

  it('converts rates to draft percentages and validates <= 50% bounds', () => {
    const draft = ratesToPercentDraft({ 1: 0.15, 2: 0.05 }, 3)
    expect(draft).toEqual({ 1: '15', 2: '5', 3: '' })

    const ok = parseCommissionPercentDraft({ 1: '25', 2: '15', 3: '10' }, 3)
    expect(ok.errorKey).toBeUndefined()
    expect(ok.totalPercent).toBe(50)
    expect(ok.rates).toEqual({ 1: 0.25, 2: 0.15, 3: 0.1 })

    const sumOverflow = parseCommissionPercentDraft(
      { 1: '30', 2: '25', 3: '' },
      3
    )
    expect(sumOverflow.errorKey).toBe(
      'Total commission rate cannot exceed {{max}}%'
    )

    const singleOverflow = parseCommissionPercentDraft({ 1: '55' }, 3)
    expect(singleOverflow.errorKey).toBe(
      'Each commission rate must be between 0% and {{max}}%'
    )

    const negative = parseCommissionPercentDraft({ 1: '-1' }, 3)
    expect(negative.errorKey).toBe(
      'Each commission rate must be between 0% and {{max}}%'
    )
  })

  it('maps agent, dual-mode, application, payout, invoice, allocation, code, and commission statuses accurately', () => {
    expect(getAgentTypeMeta(AGENT_TYPE.ENTERPRISE)).toEqual({
      labelKey: 'Enterprise',
      variant: 'info',
    })
    expect(getAgentTypeMeta(AGENT_TYPE.PERSONAL)).toEqual({
      labelKey: 'Personal',
      variant: 'neutral',
    })
    expect(getAgentStatusMeta(AGENT_STATUS.ACTIVE)).toEqual({
      labelKey: 'Active',
      variant: 'success',
    })
    expect(getAgentStatusMeta(AGENT_STATUS.FROZEN)).toEqual({
      labelKey: 'Frozen',
      variant: 'warning',
    })
    expect(getAgentStatusMeta(AGENT_STATUS.DISABLED)).toEqual({
      labelKey: 'Disabled',
      variant: 'neutral',
    })

    expect(getApplicationStatusMeta(APPLICATION_STATUS.PENDING).variant).toBe(
      'warning'
    )
    expect(getApplicationStatusMeta(APPLICATION_STATUS.APPROVED).variant).toBe(
      'success'
    )
    expect(getApplicationStatusMeta(APPLICATION_STATUS.REJECTED).variant).toBe(
      'danger'
    )

    expect(getPayoutStatusMeta(PAYOUT_STATUS.PENDING).variant).toBe('warning')
    expect(getPayoutStatusMeta(PAYOUT_STATUS.APPROVED).variant).toBe('info')
    expect(getPayoutStatusMeta(PAYOUT_STATUS.PAID).variant).toBe('success')
    expect(getPayoutStatusMeta(PAYOUT_STATUS.REJECTED).variant).toBe('danger')
    expect(getPayoutStatusMeta(PAYOUT_STATUS.CANCELLED).variant).toBe('neutral')

    expect(getPayoutMethodLabelKey(PAYOUT_METHOD.CORPORATE_BANK)).toBe(
      'Corporate Bank'
    )
    expect(getPayoutMethodLabelKey(PAYOUT_METHOD.USDT)).toBe('USDT')
    expect(getInvoiceTypeLabelKey(INVOICE_TYPE.VAT_SPECIAL)).toBe(
      'VAT Special Invoice'
    )
    expect(getInvoiceStatusMeta(INVOICE_STATUS.RECEIVED).variant).toBe(
      'success'
    )
    expect(getAllocationPoolMeta(ALLOCATION_SOURCE_POOL.WALLET).labelKey).toBe(
      'Main Wallet'
    )
    expect(
      getAllocationPoolMeta(ALLOCATION_SOURCE_POOL.AFF_QUOTA).labelKey
    ).toBe('Affiliate Rewards')

    expect(getInviteCodeStatusMeta(INVITE_CODE_STATUS.REVOKED)).toEqual({
      labelKey: 'Revoked',
      variant: 'danger',
    })
    expect(getInviteCodeTypeMeta(INVITE_CODE_TYPE.SUB_AGENT).labelKey).toBe(
      'Sub-Agent Invite'
    )
    expect(getCommissionStatusMeta(COMMISSION_STATUS.REVERSED).variant).toBe(
      'danger'
    )
    expect(getCommissionSourceLabelKey(AFFILIATE_SOURCE_TYPE.SUBSCRIPTION)).toBe(
      'Subscription'
    )
  })

  it('validates HTTPS URLs, formats cash snapshots, parses integers, and sorts tier counts', () => {
    expect(isValidHttpsUrl('')).toBe(true)
    expect(isValidHttpsUrl('https://cdn.example.com/logo.png')).toBe(true)
    expect(isValidHttpsUrl('http://cdn.example.com/logo.png')).toBe(false)
    expect(isValidHttpsUrl('https://user:pass@example.com/logo.png')).toBe(
      false
    )
    expect(isValidHttpsUrl('javascript:alert(1)')).toBe(false)

    expect(formatCashSnapshot(12.5, 'USD')).toBe('USD 12.50')
    expect(formatCashSnapshot(null, 'CNY')).toBe('-')

    expect(parsePositiveIntInput('42')).toBe(42)
    expect(parsePositiveIntInput('0')).toBeUndefined()
    expect(parsePositiveIntInput('-5')).toBeUndefined()
    expect(parsePositiveIntInput('12abc')).toBeUndefined()

    expect(parseNonNegativeIntInput('0')).toBe(0)
    expect(parseNonNegativeIntInput('100')).toBe(100)
    expect(parseNonNegativeIntInput('-1')).toBeUndefined()

    expect(getSortedTierCounts({ '3': 4, '1': 10, '2': 6 })).toEqual([
      { tier: 1, count: 10 },
      { tier: 2, count: 6 },
      { tier: 3, count: 4 },
    ])
  })
})
