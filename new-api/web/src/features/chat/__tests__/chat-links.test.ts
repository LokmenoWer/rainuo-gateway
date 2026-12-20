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
import { describe, expect, test } from 'vitest'

import { API_KEY_STATUS } from '@/features/keys/constants'

import {
  chatLinkRequiresApiKey,
  detectChatLinkType,
  getFirstActiveKey,
  parseChatConfig,
  resolveChatUrl,
} from '../lib/chat-links'

function decodeBase64Json(encoded: string): Record<string, string> {
  const json = Buffer.from(decodeURIComponent(encoded), 'base64').toString(
    'utf-8'
  )
  return JSON.parse(json) as Record<string, string>
}

describe('chat-links utilities', () => {
  test('detects web, fluent, and custom protocol link types', () => {
    expect(detectChatLinkType('https://chat.example.com?key={key}')).toBe('web')
    expect(detectChatLinkType('http://localhost:3000')).toBe('web')
    expect(detectChatLinkType('fluent://prefill')).toBe('fluent')
    expect(detectChatLinkType('cherry-studio://chat?data={cherryConfig}')).toBe(
      'custom-protocol'
    )
  })

  test('identifies templates that require an API key placeholder', () => {
    expect(chatLinkRequiresApiKey('https://example.com/#key={key}')).toBe(true)
    expect(
      chatLinkRequiresApiKey('cherrystudio://providers/api/{cherryConfig}')
    ).toBe(true)
    expect(chatLinkRequiresApiKey('aionui://{aionuiConfig}')).toBe(true)
    expect(chatLinkRequiresApiKey('deepchat://{deepchatConfig}')).toBe(true)
    expect(chatLinkRequiresApiKey('aqbot://{aqbotConfig}')).toBe(true)
    expect(chatLinkRequiresApiKey('https://example.com/?addr={address}')).toBe(
      false
    )
  })

  test('parses valid preset entries and skips invalid configs', () => {
    const raw = JSON.stringify([
      { WebChat: ' https://chat.example.com/?k={key} ' },
      { Fluent: 'fluent://open' },
      { Blank: '   ' },
      { A: 'https://a.test', B: 'https://b.test' },
      'invalid-entry',
    ])

    expect(parseChatConfig(raw)).toEqual([
      {
        id: '0',
        name: 'WebChat',
        url: 'https://chat.example.com/?k={key}',
        type: 'web',
      },
      {
        id: '1',
        name: 'Fluent',
        url: 'fluent://open',
        type: 'fluent',
      },
    ])
    expect(parseChatConfig('{not-json')).toEqual([])
    expect(parseChatConfig(null)).toEqual([])
  })

  test('resolves address, apiKey normalization, and structured client configs', () => {
    expect(
      resolveChatUrl({
        template: 'https://chat.example.com/?server={address}&key={key}',
        apiKey: 'abc123',
        serverAddress: 'https://api.example.com/v1',
      })
    ).toBe(
      'https://chat.example.com/?server=https%3A%2F%2Fapi.example.com%2Fv1&key=sk-abc123'
    )

    const cherryUrl = resolveChatUrl({
      template: 'cherrystudio://provider?v={cherryConfig}',
      apiKey: 'sk-already',
      serverAddress: 'https://api.example.com',
    })
    const cherryEncoded = cherryUrl.split('v=')[1]
    expect(decodeBase64Json(cherryEncoded)).toEqual({
      id: 'new-api',
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-already',
    })

    const aionUrl = resolveChatUrl({
      template: 'aionui://import?c={aionuiConfig}',
      apiKey: 'rawkey',
      serverAddress: 'https://api.example.com',
    })
    expect(decodeBase64Json(aionUrl.split('c=')[1])).toEqual({
      platform: 'new-api',
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-rawkey',
    })

    const deepchatUrl = resolveChatUrl({
      template: 'deepchat://import?c={deepchatConfig}',
      apiKey: 'rawkey',
      serverAddress: 'https://api.example.com',
    })
    expect(decodeBase64Json(deepchatUrl.split('c=')[1])).toEqual({
      id: 'new-api',
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-rawkey',
    })

    expect(
      resolveChatUrl({
        template: 'aqbot://import?{aqbotConfig}',
        apiKey: 'rawkey',
        serverAddress: 'https://api.example.com',
      })
    ).toBe(
      'aqbot://import?name=Rainuo&baseurl=https%3A%2F%2Fapi.example.com&apikey=sk-rawkey&type=openai'
    )
  })

  test('returns the first enabled API key only', () => {
    expect(getFirstActiveKey(undefined)).toBeUndefined()
    expect(
      getFirstActiveKey([
        { key: 'k1', status: API_KEY_STATUS.DISABLED },
        { key: 'k2', status: API_KEY_STATUS.ENABLED },
        { key: 'k3', status: API_KEY_STATUS.ENABLED },
      ])
    ).toEqual({ key: 'k2', status: API_KEY_STATUS.ENABLED })
  })
})
