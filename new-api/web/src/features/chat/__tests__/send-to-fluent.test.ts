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
import { afterEach, describe, expect, test, vi } from 'vitest'

import { sendToFluent } from '../lib/send-to-fluent'

describe('sendToFluent', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  test('returns false when the Fluent container is absent', () => {
    expect(sendToFluent('secret-key', 'https://api.example.com')).toBe(false)
  })

  test('dispatches fluent:prefill custom event with sk-prefixed key and server address', () => {
    const container = document.createElement('div')
    container.id = 'fluent-new-api-container'
    document.body.append(container)

    const listener = vi.fn()
    container.addEventListener('fluent:prefill', listener)

    expect(sendToFluent('secret-key', 'https://api.example.com')).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)

    const event = listener.mock.calls[0]?.[0] as CustomEvent<{
      id: string
      baseUrl: string
      apiKey: string
    }>
    expect(event.detail).toEqual({
      id: 'new-api',
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret-key',
    })
  })

  test('falls back to window.location.origin when serverAddress is omitted', () => {
    const container = document.createElement('div')
    container.id = 'fluent-new-api-container'
    document.body.append(container)

    const listener = vi.fn()
    container.addEventListener('fluent:prefill', listener)

    expect(sendToFluent('secret-key')).toBe(true)
    const event = listener.mock.calls[0]?.[0] as CustomEvent<{
      baseUrl: string
    }>
    expect(event.detail.baseUrl).toBe(window.location.origin)
  })
})
