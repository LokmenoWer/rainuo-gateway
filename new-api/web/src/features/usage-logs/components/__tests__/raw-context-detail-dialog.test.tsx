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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import { api } from '@/lib/api'

import type { ContextRecord } from '../../data/schema'
import {
  getPayloadStorageBadgeConfig,
  RawContextDetailDialog,
} from '../raw-context-detail-dialog'

const i18n = createInstance()
let client: QueryClient

beforeEach(async () => {
  await i18n.init({
    lng: 'en',
    resources: { en },
    interpolation: { escapeValue: false },
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

function makeRecord(overrides: Partial<ContextRecord> = {}): ContextRecord {
  return {
    id: 42,
    request_id: 'req-42',
    upstream_request_id: 'up-42',
    session_id: '',
    channel_id: 1,
    ip: '127.0.0.1',
    relay_format: 'openai',
    user_id: 7,
    username: 'alice',
    token_id: 3,
    token_name: 'default',
    model_name: 'gpt-5',
    created_at: 1733300000,
    preview_text: 'hello',
    request_bytes: 120,
    response_bytes: 240,
    media_stripped: 0,
    encrypted: false,
    truncated: false,
    status: 200,
    is_stream: false,
    risk_level: 'clean',
    risk_tags: '',
    risk_summary: '',
    review_status: 'none',
    reviewed_by: '',
    reviewed_at: 0,
    review_note: '',
    payload_storage: 'db',
    payload_object_key: '',
    payload_encoding: '',
    request: '',
    response: '',
    conversation_json: '',
    ...overrides,
  }
}

function renderDialog(record: ContextRecord) {
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RawContextDetailDialog open record={record} onOpenChange={() => {}} />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

test('getPayloadStorageBadgeConfig maps s3, local, db, empty, failed, and fallback values', () => {
  expect(getPayloadStorageBadgeConfig('s3')).toEqual({
    labelKey: 'S3 / R2',
    variant: 'blue',
  })
  expect(getPayloadStorageBadgeConfig('S3')).toEqual({
    labelKey: 'S3 / R2',
    variant: 'blue',
  })
  expect(getPayloadStorageBadgeConfig('local')).toEqual({
    labelKey: 'Local Disk',
    variant: 'info',
  })
  expect(getPayloadStorageBadgeConfig('LOCAL')).toEqual({
    labelKey: 'Local Disk',
    variant: 'info',
  })
  expect(getPayloadStorageBadgeConfig('db')).toEqual({
    labelKey: 'Database',
    variant: 'neutral',
  })
  expect(getPayloadStorageBadgeConfig('')).toEqual({
    labelKey: 'Database',
    variant: 'neutral',
  })
  expect(getPayloadStorageBadgeConfig('failed')).toEqual({
    labelKey: 'Failed',
    variant: 'danger',
  })
  expect(getPayloadStorageBadgeConfig('FAILED')).toEqual({
    labelKey: 'Failed',
    variant: 'danger',
  })
  expect(getPayloadStorageBadgeConfig('custom_archive')).toEqual({
    labelKey: 'custom_archive',
    variant: 'neutral',
  })
})

test('RawContextDetailDialog renders S3 / R2 badge and Encoding badge when payload_storage is s3', async () => {
  const s3Record = makeRecord({
    payload_storage: 's3',
    payload_object_key: 'contexts/2026/12/04/req-42-a1b2c3d4.ctx',
    payload_encoding: 'zstd+aesgcm',
  })
  const conversationJson = JSON.stringify({
    version: 1,
    turns: [{ role: 'user', content: 'hi' }],
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...s3Record,
        view: 'conversation',
        conversation_state: 'available',
        conversation_json: conversationJson,
      },
    },
  })

  renderDialog(s3Record)

  expect(await screen.findByText('S3 / R2')).toBeVisible()
  expect(screen.getByText('Encoding: zstd+aesgcm')).toBeVisible()
})

test('RawContextDetailDialog renders Local Disk badge when payload_storage is local', async () => {
  const localRecord = makeRecord({
    payload_storage: 'local',
    payload_object_key: 'clean/2026/12/04/req-42-a1b2c3d4.ctx',
    payload_encoding: 'zstd',
  })
  const conversationJson = JSON.stringify({
    version: 1,
    turns: [{ role: 'user', content: 'hi' }],
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...localRecord,
        view: 'conversation',
        conversation_state: 'available',
        conversation_json: conversationJson,
      },
    },
  })

  renderDialog(localRecord)

  expect(await screen.findByText('Local Disk')).toBeVisible()
  expect(screen.getByText('Encoding: zstd')).toBeVisible()
})

test('RawContextDetailDialog renders Failed badge and failure notice when payload_storage is failed with empty payloads', async () => {
  const failedRecord = makeRecord({
    payload_storage: 'failed',
    payload_object_key: '',
    payload_encoding: '',
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.includes('view=raw')) {
      return {
        data: {
          success: true,
          data: {
            ...failedRecord,
            view: 'raw',
            request: '',
            response: '',
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          ...failedRecord,
          view: 'conversation',
          conversation_state: 'missing',
          conversation_json: '',
        },
      },
    }
  })

  renderDialog(failedRecord)

  expect(await screen.findByText('Failed')).toBeVisible()
  expect(await screen.findByText('Payload unavailable')).toBeVisible()
  expect(
    screen.getByText(
      'Remote object storage upload failed. Only metadata was saved for this record.'
    )
  ).toBeVisible()
})
