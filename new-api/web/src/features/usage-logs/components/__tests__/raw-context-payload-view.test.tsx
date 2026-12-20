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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'

import { RawContextPayloadView } from '../raw-context-payload-view'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.init({
    lng: 'en',
    resources: { en },
    interpolation: { escapeValue: false },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>)
}

describe('RawContextPayloadView states and lazy computation', () => {
  test('distinguishes unloaded idle state from genuinely empty loaded strings and triggers fetch only when active', () => {
    const onRequestRawPayload = vi.fn()

    // Inactive idle view does NOT fire fetch and does NOT show "(Empty)"
    const { rerender } = renderWithI18n(
      <RawContextPayloadView
        recordId={10}
        rawLoadState='idle'
        active={false}
        requestBytes={4096}
        responseBytes={512}
        onRequestRawPayload={onRequestRawPayload}
        prettyJson={false}
      />
    )
    expect(onRequestRawPayload).not.toHaveBeenCalled()
    expect(
      screen.getByText('Raw payload has not been loaded yet.')
    ).toBeVisible()
    expect(screen.queryByText('(Empty)')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Copy/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Download/ })
    ).not.toBeInTheDocument()

    // Activating the raw view triggers onRequestRawPayload once
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView
          recordId={10}
          rawLoadState='idle'
          active
          requestBytes={4096}
          responseBytes={512}
          onRequestRawPayload={onRequestRawPayload}
          prettyJson={false}
        />
      </I18nextProvider>
    )
    expect(onRequestRawPayload).toHaveBeenCalledTimes(1)

    // Loading state renders LoadingState
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView
          recordId={10}
          rawLoadState='loading'
          prettyJson={false}
        />
      </I18nextProvider>
    )
    expect(screen.getByText('Loading raw payload...')).toBeVisible()

    // Loaded state with empty strings genuinely displays "(Empty)"
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView
          recordId={10}
          rawLoadState='loaded'
          request=''
          response=''
          prettyJson={false}
        />
      </I18nextProvider>
    )
    expect(screen.getAllByText('(Empty)')).toHaveLength(2)
  })

  test('renders error state with manual Retry without auto-retrying and defaults omitted rawLoadState to loaded when empty strings are passed', async () => {
    const user = userEvent.setup()
    const onRequestRawPayload = vi.fn()

    const { rerender } = renderWithI18n(
      <RawContextPayloadView
        recordId={11}
        rawLoadState='error'
        rawError='Gateway timeout'
        onRequestRawPayload={onRequestRawPayload}
        prettyJson={false}
      />
    )

    expect(screen.getByText('Failed to load raw payload')).toBeVisible()
    expect(screen.getByText('Gateway timeout')).toBeVisible()
    expect(onRequestRawPayload).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRequestRawPayload).toHaveBeenCalledTimes(1)

    // Backward-compatible legacy caller passing request="" response="" without rawLoadState
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView request='' response='' prettyJson={false} />
      </I18nextProvider>
    )
    expect(screen.getAllByText('(Empty)')).toHaveLength(2)
  })

  test('skips JSON.parse and parseSseFrames until pretty formatting, Code View, or SSE Events is explicitly active, and parses JSON once', async () => {
    const user = userEvent.setup()
    const parseSpy = vi.spyOn(JSON, 'parse')
    const request =
      '{"model":"gpt-5","messages":[{"role":"user","content":"hi"}]}'
    const response = [
      'data: {"choices":[{"delta":{"content":"chunk1"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"chunk2"}}]}',
      '',
      'data: [DONE]',
    ].join('\n')

    const { container, rerender } = renderWithI18n(
      <RawContextPayloadView
        recordId={12}
        rawLoadState='loaded'
        request={request}
        response={response}
        prettyJson={false}
      />
    )

    // Raw text view with prettyJson=false performs zero JSON.parse calls and mounts zero CodeBlocks
    expect(parseSpy).not.toHaveBeenCalled()
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(0)

    // Enabling prettyJson parses request JSON once (not twice) and skips SSE response
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView
          recordId={12}
          rawLoadState='loaded'
          request={request}
          response={response}
          prettyJson
        />
      </I18nextProvider>
    )
    expect(parseSpy).toHaveBeenCalledTimes(1)

    // Re-rendering with unchanged props reuses memoized parse result
    rerender(
      <I18nextProvider i18n={i18n}>
        <RawContextPayloadView
          recordId={12}
          rawLoadState='loaded'
          request={request}
          response={response}
          prettyJson
        />
      </I18nextProvider>
    )
    expect(parseSpy).toHaveBeenCalledTimes(1)

    // Enabling Code View mounts CodeMirror only when toggled on and unmounts when toggled off
    const codeViewButtons = screen.getAllByRole('button', { name: 'Code View' })
    await user.click(codeViewButtons[0])
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(1)
    await user.click(codeViewButtons[0])
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(0)

    // Switching to SSE Events parses SSE frames strictly on demand
    parseSpy.mockClear()
    await user.click(screen.getByRole('button', { name: 'SSE Events' }))
    expect(parseSpy).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'SSE Events (3)' })).toBeVisible()
    expect(screen.getByText('content: chunk1')).toBeVisible()
  })
})
