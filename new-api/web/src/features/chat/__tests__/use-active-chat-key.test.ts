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
import i18next from 'i18next'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { API_KEY_STATUS } from '@/features/keys/constants'

import { fetchActiveChatKey } from '../hooks/use-active-chat-key'

const { mockFetchTokenKey, mockGetApiKeys } = vi.hoisted(() => ({
  mockFetchTokenKey: vi.fn(),
  mockGetApiKeys: vi.fn(),
}))

vi.mock('@/features/keys/api', () => ({
  getApiKeys: (...args: unknown[]) => mockGetApiKeys(...args),
  fetchTokenKey: (...args: unknown[]) => mockFetchTokenKey(...args),
}))

describe('fetchActiveChatKey', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      'Failed to load API keys': 'Failed to load API keys',
      'No enabled API keys found. Create or enable one first.':
        'No enabled API keys found. Create or enable one first.',
    })
  })

  beforeEach(() => {
    mockGetApiKeys.mockReset()
    mockFetchTokenKey.mockReset()
  })

  test('picks the first enabled key and prepends sk- prefix', async () => {
    mockGetApiKeys.mockResolvedValue({
      success: true,
      data: {
        items: [
          { id: 10, status: API_KEY_STATUS.DISABLED },
          { id: 20, status: API_KEY_STATUS.ENABLED },
        ],
      },
    })
    mockFetchTokenKey.mockResolvedValue({
      success: true,
      data: { key: 'token-value' },
    })

    await expect(fetchActiveChatKey()).resolves.toBe('sk-token-value')
    expect(mockGetApiKeys).toHaveBeenCalledWith({ p: 1, size: 50 })
    expect(mockFetchTokenKey).toHaveBeenCalledWith(20)
  })

  test('throws localized error when no enabled API keys exist', async () => {
    mockGetApiKeys.mockResolvedValue({
      success: true,
      data: {
        items: [{ id: 10, status: API_KEY_STATUS.DISABLED }],
      },
    })

    await expect(fetchActiveChatKey()).rejects.toThrow(
      'No enabled API keys found. Create or enable one first.'
    )
    expect(mockFetchTokenKey).not.toHaveBeenCalled()
  })

  test('throws server error when listing or fetching keys fails', async () => {
    mockGetApiKeys.mockResolvedValue({
      success: false,
      message: 'Quota service unavailable',
    })

    await expect(fetchActiveChatKey()).rejects.toThrow(
      'Quota service unavailable'
    )

    mockGetApiKeys.mockResolvedValue({
      success: true,
      data: { items: [{ id: 20, status: API_KEY_STATUS.ENABLED }] },
    })
    mockFetchTokenKey.mockResolvedValue({
      success: false,
      message: '',
    })

    await expect(fetchActiveChatKey()).rejects.toThrow(
      'Failed to load API keys'
    )
  })
})
