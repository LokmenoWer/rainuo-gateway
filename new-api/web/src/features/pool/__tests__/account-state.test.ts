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
  formatDurationCompact,
  getPoolAccountState,
  getPoolChannelFixes,
  pickDefaultPoolTestModel,
} from '../lib/account-state'
import type { PoolAccount, PoolChannel } from '../types'

const NOW = new Date('2026-11-12T10:00:00Z').getTime()
const LATER = '2026-11-12T10:05:00Z'
const EARLIER = '2026-11-12T09:55:00Z'

const account: PoolAccount = {
  id: 1,
  name: 'account-a',
  platform: 'openai',
  type: 'oauth',
  status: 'active',
  error_message: '',
  schedulable: true,
  concurrency: 10,
  current_concurrency: 0,
  priority: 1,
  group_ids: [2],
  last_used_at: null,
  rate_limit_reset_at: null,
  overload_until: null,
  temp_unschedulable_until: null,
  temp_unschedulable_reason: '',
}

const recommended = {
  priority: 10,
  auto_ban: 0,
}

const channel: PoolChannel = {
  id: 7,
  name: 'pool',
  status: 1,
  base_url: 'http://127.0.0.1:8080',
  session_passthrough: true,
  priority: 10,
  auto_ban: false,
}

describe('getPoolAccountState', () => {
  it('reports an active schedulable account as available', () => {
    expect(getPoolAccountState(account, NOW)).toEqual({
      labelKey: 'Available',
      variant: 'success',
      until: null,
    })
  })

  it('reports a rate limit that has not reset yet with its reset time', () => {
    const state = getPoolAccountState(
      { ...account, rate_limit_reset_at: LATER },
      NOW
    )
    expect(state).toEqual({
      labelKey: 'Rate limited',
      variant: 'warning',
      until: LATER,
    })
  })

  it('treats a rate limit whose reset time has passed as available', () => {
    const state = getPoolAccountState(
      { ...account, rate_limit_reset_at: EARLIER, overload_until: EARLIER },
      NOW
    )
    expect(state.labelKey).toBe('Available')
  })

  it('reports an account in error state as error even while rate limited', () => {
    const state = getPoolAccountState(
      { ...account, status: 'error', rate_limit_reset_at: LATER },
      NOW
    )
    expect(state).toEqual({
      labelKey: 'Error',
      variant: 'danger',
      until: null,
    })
  })

  it('reports a manually unscheduled account as paused', () => {
    const state = getPoolAccountState(
      { ...account, schedulable: false, temp_unschedulable_until: LATER },
      NOW
    )
    expect(state.labelKey).toBe('Paused')
  })

  it('reports a temporary cooldown with its end time', () => {
    const state = getPoolAccountState(
      { ...account, temp_unschedulable_until: LATER },
      NOW
    )
    expect(state).toEqual({
      labelKey: 'Cooling down',
      variant: 'warning',
      until: LATER,
    })
  })
})

describe('getPoolChannelFixes', () => {
  it('returns no fixes for a channel that already has pool settings', () => {
    expect(getPoolChannelFixes(channel, recommended)).toEqual({})
  })

  it('returns missing priority and auto-disable fixes without touching custom header_override', () => {
    const fixes = getPoolChannelFixes(
      {
        ...channel,
        session_passthrough: false,
        session_header_overridden: true,
        overridden_session_headers: ['session_id'],
        priority: 0,
        auto_ban: true,
      },
      recommended
    )
    expect(fixes).toEqual(recommended)
  })

  it('keeps a custom positive priority and only fixes auto-disable', () => {
    const fixes = getPoolChannelFixes(
      { ...channel, priority: 3, auto_ban: true },
      recommended
    )
    expect(fixes).toEqual({ auto_ban: 0 })
  })
})

describe('formatDurationCompact', () => {
  it('formats zero, minutes, hours, and days compactly', () => {
    expect(formatDurationCompact(0)).toBe('0m')
    expect(formatDurationCompact(-10)).toBe('0m')
    expect(formatDurationCompact(45)).toBe('1m')
    expect(formatDurationCompact(3600)).toBe('1h')
    expect(formatDurationCompact(5400)).toBe('1h 30m')
    expect(formatDurationCompact(86400)).toBe('1d')
    expect(formatDurationCompact(93600)).toBe('1d 2h')
  })
})

describe('pickDefaultPoolTestModel', () => {
  it('skips image and video models when text models are present', () => {
    expect(
      pickDefaultPoolTestModel(
        [
          { id: 'gpt-image-2', display_name: 'GPT Image 2' },
          { id: 'gemini-3-pro-image', display_name: 'Gemini Image' },
          { id: 'gpt-6.1-sol', display_name: 'GPT 6.1 Sol' },
          { id: 'gpt-6-astra', display_name: 'GPT 6 Astra' },
        ],
        'openai'
      )
    ).toBe('gpt-6.1-sol')
  })

  it('prefers sonnet on anthropic or claude model lists', () => {
    expect(
      pickDefaultPoolTestModel(
        [
          { id: 'claude-opus-4-6' },
          { id: 'claude-sonnet-4-5' },
          { id: 'claude-haiku-4-5' },
        ],
        'anthropic'
      )
    ).toBe('claude-sonnet-4-5')
  })

  it('falls back cleanly when only image models or no models exist', () => {
    expect(pickDefaultPoolTestModel([{ id: 'gpt-image-2' }], 'openai')).toBe(
      'gpt-image-2'
    )
    expect(pickDefaultPoolTestModel([], 'openai')).toBe('')
  })
})
