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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { LogSettingsSection } from '../log-settings-section'

function Fixture(props?: {
  defaultValues?: Record<string, string | number | boolean>
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <LogSettingsSection
          defaultValues={{
            LogConsumeEnabled: true,
            'log_setting.user_export_enabled': true,
            'log_setting.max_range_days': 30,
            'context_setting.enabled': true,
            'context_setting.max_items': 200,
            'context_setting.max_bytes': 8192,
            ...props?.defaultValues,
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

async function renderSettings(
  defaultValues?: Record<string, string | number | boolean>
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture defaultValues={defaultValues} />
    </QueryClientProvider>
  )
  return screen.findByRole('spinbutton', {
    name: 'Longest log time range (days)',
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/performance/logs'
          ? { enabled: true, log_dir: '/var/log/new-api', file_count: 3 }
          : null,
    },
  }))
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('the page shows the four log modules in order, each with its own controls', async () => {
  await renderSettings()

  expect(
    screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
  ).toEqual([
    'Log recording',
    'Log search and export',
    'Raw context recording',
    'Clean history logs',
    'Server Log Management',
  ])
  const recording = screen.getByRole('group', { name: 'Log recording' })
  expect(within(recording).getAllByRole('switch')).toHaveLength(1)
  expect(
    within(recording).getByRole('switch', { name: 'Record quota usage' })
  ).toBeVisible()
  const search = screen.getByRole('group', { name: 'Log search and export' })
  expect(
    within(search).getByRole('switch', { name: 'Allow users to export logs' })
  ).toBeVisible()
  expect(
    within(search).getByRole('spinbutton', {
      name: 'Longest log time range (days)',
    })
  ).toBeVisible()
  const rawContext = screen.getByRole('group', {
    name: 'Raw context recording',
  })
  expect(
    within(rawContext).getByRole('switch', {
      name: 'Record raw request and response context',
    })
  ).toBeChecked()
  expect(
    within(rawContext).getByRole('switch', {
      name: 'Capture risky requests automatically',
    })
  ).not.toBeChecked()
  expect(
    within(rawContext).getByRole('switch', {
      name: 'Strip inline base64 media payloads',
    })
  ).toBeChecked()
  expect(
    within(rawContext).getByRole('switch', {
      name: 'Encrypt stored context payloads at rest',
    })
  ).toBeChecked()
  expect(
    within(rawContext).getByRole('switch', {
      name: 'Detect secret and credential leaks',
    })
  ).toBeChecked()
  expect(
    within(rawContext).getByRole('textbox', {
      name: 'Compliance keyword and regex rules',
    })
  ).toHaveValue('')
  expect(
    within(rawContext).getByRole('spinbutton', {
      name: 'Raw context page size',
    })
  ).toHaveValue(200)
  expect(
    within(rawContext).getByRole('spinbutton', {
      name: 'Raw context byte limit',
    })
  ).toHaveValue(8192)
  const cleanup = screen.getByRole('group', { name: 'Clean history logs' })
  expect(
    within(cleanup).getByRole('button', { name: 'Clean logs' })
  ).toBeVisible()
  const server = screen.getByRole('group', { name: 'Server Log Management' })
  expect(
    await within(server).findByRole('button', { name: 'Clean Up Log Files' })
  ).toBeVisible()
})

test('confirming a history cleanup starts the task and shows its progress in that module', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'systask_1',
        status: 'running',
        state: { total: 40, processed: 10, progress: 25, remaining: 30 },
      },
    },
  })
  await renderSettings()
  const cleanup = screen.getByRole('group', { name: 'Clean history logs' })

  await user.click(within(cleanup).getByRole('button', { name: 'Clean logs' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete logs',
    })
  )

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/system-task/log-cleanup',
      null,
      { params: { target_timestamp: expect.any(Number) } }
    )
  )
  expect(
    await within(cleanup).findByText('10 of 40 log entries processed.')
  ).toBeVisible()
  expect(
    within(cleanup).getByRole('button', { name: 'Cleaning...' })
  ).toBeDisabled()
})

test('saving sends only the log export settings that changed', async () => {
  const user = userEvent.setup()
  const days = await renderSettings()
  expect(days).toHaveValue(30)

  await user.click(
    screen.getByRole('switch', { name: 'Allow users to export logs' })
  )
  fireEvent.change(days, { target: { value: '90' } })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'log_setting.user_export_enabled',
    value: false,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'log_setting.max_range_days',
    value: 90,
  })
})

test('a time range under one day shows a field error and is not saved', async () => {
  const user = userEvent.setup()
  const days = await renderSettings()

  fireEvent.change(days, { target: { value: '0' } })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  await waitFor(() => expect(days).toHaveAttribute('aria-invalid', 'true'))
  expect(api.put).not.toHaveBeenCalled()
})

test('saving raw context byte limit 0 and targeted users/keys sends updated context options', async () => {
  const user = userEvent.setup()
  await renderSettings()

  const byteLimit = screen.getByRole('spinbutton', {
    name: 'Raw context byte limit',
  })
  const targetUsers = screen.getByRole('textbox', {
    name: 'Target users for raw context',
  })
  const targetTokens = screen.getByRole('textbox', {
    name: 'Target API keys for raw context',
  })

  fireEvent.change(byteLimit, { target: { value: '0' } })
  fireEvent.change(targetUsers, { target: { value: 'alice, 42' } })
  fireEvent.change(targetTokens, { target: { value: 'prod-key, 108' } })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.max_bytes',
    value: 0,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.target_users',
    value: 'alice, 42',
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.target_tokens',
    value: 'prod-key, 108',
  })
})

test('oversized raw context target list shows validation error and prevents partial option saves', async () => {
  const user = userEvent.setup()
  await renderSettings()

  const byteLimit = screen.getByRole('spinbutton', {
    name: 'Raw context byte limit',
  })
  const targetTokens = screen.getByRole('textbox', {
    name: 'Target API keys for raw context',
  })

  fireEvent.change(byteLimit, { target: { value: '4096' } })
  fireEvent.change(targetTokens, { target: { value: 'k'.repeat(16385) } })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  expect(
    await screen.findByText('The raw context target list is too long')
  ).toBeVisible()
  expect(targetTokens).toHaveAttribute('aria-invalid', 'true')
  expect(api.put).not.toHaveBeenCalled()
})

test('saving raw context compliance switches and keyword rules sends only changed options', async () => {
  const user = userEvent.setup()
  await renderSettings()

  const recordOnRisk = screen.getByRole('switch', {
    name: 'Capture risky requests automatically',
  })
  const stripMedia = screen.getByRole('switch', {
    name: 'Strip inline base64 media payloads',
  })
  const encryptAtRest = screen.getByRole('switch', {
    name: 'Encrypt stored context payloads at rest',
  })
  const detectSecretLeaks = screen.getByRole('switch', {
    name: 'Detect secret and credential leaks',
  })
  const complianceKeywords = screen.getByRole('textbox', {
    name: 'Compliance keyword and regex rules',
  })

  await user.click(recordOnRisk)
  await user.click(stripMedia)
  await user.click(encryptAtRest)
  await user.click(detectSecretLeaks)
  fireEvent.change(complianceKeywords, {
    target: { value: 'high:confidential\nmedium:re:ssn\\d{4}' },
  })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(5))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.record_on_risk',
    value: true,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.strip_inline_media',
    value: false,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.encrypt_at_rest',
    value: false,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.detect_secret_leaks',
    value: false,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.compliance_keywords',
    value: 'high:confidential\nmedium:re:ssn\\d{4}',
  })
})

test('oversized compliance keyword rules show validation error and prevent saving', async () => {
  const user = userEvent.setup()
  await renderSettings()

  const complianceKeywords = screen.getByRole('textbox', {
    name: 'Compliance keyword and regex rules',
  })
  const encryptAtRest = screen.getByRole('switch', {
    name: 'Encrypt stored context payloads at rest',
  })

  await user.click(encryptAtRest)
  fireEvent.change(complianceKeywords, {
    target: { value: 'r'.repeat(32769) },
  })
  await user.click(screen.getByRole('button', { name: 'Save log settings' }))

  expect(
    await screen.findByText('The compliance keyword rule list is too long')
  ).toBeVisible()
  expect(complianceKeywords).toHaveAttribute('aria-invalid', 'true')
  expect(api.put).not.toHaveBeenCalled()
})

test('toggling payload storage mode between db and s3 shows and hides S3 configuration fields', async () => {
  const user = userEvent.setup()
  await renderSettings()

  expect(screen.queryByRole('textbox', { name: 'S3 endpoint' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull()

  const storageModeSelect = screen.getByRole('combobox', {
    name: 'Payload storage mode',
  })
  await user.click(storageModeSelect)
  await user.click(
    await screen.findByRole('option', { name: 'S3-compatible object storage' })
  )

  expect(
    await screen.findByRole('textbox', { name: 'S3 endpoint' })
  ).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'S3 bucket' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Test connection' })).toBeVisible()

  await user.click(storageModeSelect)
  await user.click(await screen.findByRole('option', { name: 'Database' }))

  await waitFor(() =>
    expect(screen.queryByRole('textbox', { name: 'S3 endpoint' })).toBeNull()
  )
  expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull()
})

test('configured S3 secret access key displays placeholder indicator without exposing secret value', async () => {
  await renderSettings({
    'context_setting.storage_mode': 's3',
    'context_setting.s3_endpoint': 'https://acct.r2.cloudflarestorage.com',
    'context_setting.s3_bucket': 'rainuo-context',
    'context_setting.s3_access_key_id': 'AKIA_TEST',
    'context_setting.s3_secret_access_key_configured': true,
  })

  const secretInput = await screen.findByLabelText('S3 secret access key')
  expect(secretInput).toHaveAttribute('type', 'password')
  expect(secretInput).toHaveAttribute(
    'placeholder',
    'Configured. Enter a new value to replace it.'
  )
  expect(secretInput).toHaveValue('')
  expect(
    screen.getByText(
      'A secret is already configured. Leave this blank to keep it.'
    )
  ).toBeVisible()
})

test('clicking Test connection invokes context storage test with current draft and handles success and error', async () => {
  const user = userEvent.setup()
  const successToast = vi.spyOn(toast, 'success')
  const errorToast = vi.spyOn(toast, 'error')
  const postSpy = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { success: true, data: { duration_ms: 42 } },
    })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Bucket unreachable' },
    })

  await renderSettings({
    'context_setting.storage_mode': 's3',
    'context_setting.s3_endpoint': 'https://acct.r2.cloudflarestorage.com',
    'context_setting.s3_region': 'auto',
    'context_setting.s3_bucket': 'rainuo-context',
    'context_setting.s3_key_prefix': 'contexts',
    'context_setting.s3_access_key_id': 'AKIA_TEST',
    'context_setting.s3_secret_access_key_configured': true,
    'context_setting.s3_force_path_style': true,
    'context_setting.s3_compression': 'zstd',
    'context_setting.s3_inline_max_bytes': 2048,
    'context_setting.s3_fallback_to_db': false,
  })

  const bucketInput = await screen.findByRole('textbox', { name: 'S3 bucket' })
  fireEvent.change(bucketInput, { target: { value: 'rainuo-draft-bucket' } })

  const testBtn = screen.getByRole('button', { name: 'Test connection' })
  await user.click(testBtn)

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith('/api/option/context_storage/test', {
      storage_mode: 's3',
      local_dir: './data/context_records',
      s3_endpoint: 'https://acct.r2.cloudflarestorage.com',
      s3_region: 'auto',
      s3_bucket: 'rainuo-draft-bucket',
      s3_key_prefix: 'contexts',
      s3_access_key_id: 'AKIA_TEST',
      s3_secret_access_key: '',
      s3_force_path_style: true,
      s3_compression: 'zstd',
      s3_inline_max_bytes: 2048,
      s3_fallback_to_db: false,
      s3_compact_storage: true,
    })
  )
  expect(
    await screen.findByText('Connection successful in 42 ms')
  ).toBeVisible()
  expect(successToast).toHaveBeenCalledWith('Connection successful in 42 ms')

  await user.click(testBtn)

  expect(await screen.findByText('Bucket unreachable')).toBeVisible()
  expect(errorToast).toHaveBeenCalledWith('Bucket unreachable')
})

test('local storage mode shows local directory and compact toggle, tests connection, and saves changed options', async () => {
  const user = userEvent.setup()
  const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
    data: { success: true, data: { duration_ms: 5 } },
  })
  await renderSettings()

  const storageModeSelect = screen.getByRole('combobox', {
    name: 'Payload storage mode',
  })
  await user.click(storageModeSelect)
  await user.click(await screen.findByRole('option', { name: 'Local Disk' }))

  const localDirInput = await screen.findByRole('textbox', {
    name: 'Local storage directory',
  })
  expect(localDirInput).toHaveValue('./data/context_records')
  expect(screen.queryByRole('textbox', { name: 'S3 endpoint' })).toBeNull()

  const compactSwitch = screen.getByRole('switch', {
    name: 'Compact & deduplicate payloads',
  })
  expect(compactSwitch).toBeChecked()

  fireEvent.change(localDirInput, {
    target: { value: '/var/lib/rainuo/contexts' },
  })
  await user.click(compactSwitch)

  await user.click(screen.getByRole('button', { name: 'Test connection' }))
  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/option/context_storage/test',
      expect.objectContaining({
        storage_mode: 'local',
        local_dir: '/var/lib/rainuo/contexts',
        s3_compact_storage: false,
      })
    )
  )

  await user.click(screen.getByRole('button', { name: 'Save log settings' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.storage_mode',
    value: 'local',
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.local_dir',
    value: '/var/lib/rainuo/contexts',
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'context_setting.s3_compact_storage',
    value: false,
  })
})
