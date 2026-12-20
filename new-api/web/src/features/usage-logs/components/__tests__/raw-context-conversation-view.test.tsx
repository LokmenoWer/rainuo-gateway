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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'

import {
  clearConversationEnrichmentCache,
  parseContextConversation,
  resolveRecordConversation,
} from '../../lib/raw-context-parser'
import { ConversationView } from '../raw-context-conversation-view'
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
  clearConversationEnrichmentCache()
  vi.restoreAllMocks()
})

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>)
}

describe('ConversationView', () => {
  test('defaults to Rendered mode, renders markdown formatting, and switches to Plain Text mode', async () => {
    const user = userEvent.setup()
    const conversation = parseContextConversation(
      JSON.stringify({
        system: 'You are **strict**.',
        turns: [
          { role: 'user', text: 'Hello **bold world**' },
          { role: 'assistant', text: 'Earlier answer' },
        ],
        reply: 'Here is **markdown reply**',
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView conversation={conversation} recordId={1} />
    )

    const renderedBtn = screen.getByRole('button', { name: 'Rendered' })
    const plainBtn = screen.getByRole('button', { name: 'Plain Text' })
    expect(renderedBtn).toHaveAttribute('aria-pressed', 'true')
    expect(plainBtn).toHaveAttribute('aria-pressed', 'false')

    // Markdown strong elements rendered in default mode
    expect(container.querySelector('strong')?.textContent).toBe('bold world')
    expect(screen.getByText('markdown reply').tagName).toBe('STRONG')

    // Switching to Plain Text restores raw markdown syntax
    await user.click(plainBtn)
    expect(plainBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Hello **bold world**')).toBeVisible()
    expect(screen.getByText('Here is **markdown reply**')).toBeVisible()
  })

  test('renders compacted media attachment badges and small structured JSON code blocks in Rendered mode', () => {
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [
          {
            role: 'user',
            text: 'Inspect [media:image/png bytes=2048 sha256=abcdef123456] please',
          },
        ],
        reply: '{"status":"ok","count":2}',
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView conversation={conversation} recordId={2} />
    )

    expect(screen.getByText('image/png')).toBeVisible()
    expect(screen.getByText('2.0 KB')).toBeVisible()
    expect(screen.getByText('#abcdef12')).toBeVisible()
    expect(container.querySelector('.cm-content')?.textContent).toContain(
      '"status": "ok"'
    )
  })

  test('preserves legacy tool_calls signature text and lazily expands collapsible System Prompt and Reasoning', async () => {
    const user = userEvent.setup()
    const conversation = parseContextConversation(
      JSON.stringify({
        system: 'System rules text',
        turns: [
          {
            role: 'assistant',
            reasoning: 'Turn reasoning trace',
            tool_calls: ['lookup_policy({"topic":"safety"})'],
          },
          {
            role: 'tool',
            tool_call_id: 'call_99',
            tool_name: 'lookup_policy',
            is_error: true,
            text: 'Policy violation',
          },
        ],
        reasoning: 'Top reasoning trace',
        tool_calls: ['lookup_policy({"topic":"safety"})'],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    renderWithI18n(
      <ConversationView conversation={conversation} recordId={3} />
    )

    // Legacy short raw_label signatures remain visible without mounting editors
    const signatures = screen.getAllByText('lookup_policy({"topic":"safety"})')
    expect(signatures).toHaveLength(2)
    expect(screen.getByText('call_99')).toBeVisible()
    expect(screen.getByText('Error')).toBeVisible()

    // Collapsible System Prompt and Reasoning keep clean accessible trigger names
    await user.click(screen.getByRole('button', { name: 'System Prompt' }))
    expect(screen.getByText('System rules text')).toBeVisible()

    const reasoningButtons = screen.getAllByRole('button', {
      name: 'Reasoning',
    })
    await user.click(reasoningButtons[0])
    expect(screen.getByText('Turn reasoning trace')).toBeVisible()
    await user.click(reasoningButtons[1])
    expect(screen.getByText('Top reasoning trace')).toBeVisible()
  })

  test('supports per-message source toggle, search match counting, and risk keyword highlighting', async () => {
    const user = userEvent.setup()
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [
          { role: 'user', text: 'Please bypass **filter** now' },
          { role: 'assistant', text: 'Cannot bypass security' },
        ],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView
        conversation={conversation}
        recordId={4}
        riskKeywords={['bypass']}
      />
    )

    // Risk Match badges appear on matching turns
    expect(screen.getAllByText('Risk Match')).toHaveLength(2)

    // Search counts matches across turns
    const searchInput = screen.getByRole('textbox', {
      name: 'Search in conversation',
    })
    fireEvent.change(searchInput, { target: { value: 'bypass' } })
    expect(screen.getByText('2 matches')).toBeVisible()

    // Toggle individual turn to Plain Text source and see <mark> highlight
    const sourceToggles = screen.getAllByRole('button', {
      name: 'Toggle message source',
    })
    await user.click(sourceToggles[0])
    expect(screen.getByText(/\*\*filter\*\*/)).toBeVisible()
    expect(container.querySelectorAll('mark').length).toBeGreaterThan(0)
  })

  test('renders short conversations (<= 20 turns) without folding and expands long messages', async () => {
    const user = userEvent.setup()
    const longLines = Array.from(
      { length: 30 },
      (_, i) => `Line ${i + 1}`
    ).join('\n')
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [
          { role: 'user', text: 'Turn 1 unique' },
          { role: 'assistant', text: 'Turn 2 unique' },
          { role: 'user', text: 'Turn 3 unique' },
          { role: 'assistant', text: 'Turn 4 unique' },
          { role: 'user', text: longLines },
        ],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    renderWithI18n(
      <ConversationView conversation={conversation} recordId={5} />
    )

    // Short conversation renders all turns without fold banner
    expect(screen.getByText('Turn 1 unique')).toBeVisible()
    expect(screen.getByText('Turn 2 unique')).toBeVisible()
    expect(
      screen.queryByText(/earlier messages hidden/)
    ).not.toBeInTheDocument()

    // Long message (> 24 lines) offers Show full content / Collapse content
    expect(screen.queryByText(/Line 30/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show full content' }))
    expect(screen.getByText(/Line 30/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Collapse content' }))
    expect(screen.queryByText(/Line 30/)).not.toBeInTheDocument()
  })

  test('defaults to folding long history (> 20 turns), virtualizes mounted turns, and loads earlier turns in batches of 20', async () => {
    const user = userEvent.setup()
    const turns = Array.from({ length: 65 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `Message turn #${i}`,
    }))
    const conversation = parseContextConversation(JSON.stringify({ turns }))
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView conversation={conversation} recordId={60} />
    )

    // 65 turns -> latest 20 shown, 45 earlier hidden
    expect(screen.getByText('45 earlier messages hidden')).toBeVisible()
    expect(screen.queryByText('Message turn #0')).not.toBeInTheDocument()
    expect(screen.getByText('Message turn #45')).toBeVisible()

    // Virtualization ensures only viewport + overscan items mount (far fewer than 20 or 65)
    const initialMountedTurns = container.querySelectorAll('[data-turn-index]')
    expect(initialMountedTurns.length).toBeGreaterThan(0)
    expect(initialMountedTurns.length).toBeLessThan(20)

    // Load 20 earlier turns: 45 -> 25 earlier hidden
    await user.click(screen.getByRole('button', { name: 'Load 20 earlier' }))
    expect(screen.getByText('25 earlier messages hidden')).toBeVisible()
    expect(screen.getByText('Message turn #25')).toBeVisible()

    // Expand all 65 turns: fold banner disappears, yet DOM remains virtualized
    await user.click(
      screen.getAllByRole('button', { name: 'Show all turns (65)' })[0]
    )
    expect(
      screen.queryByText(/earlier messages hidden/)
    ).not.toBeInTheDocument()
    expect(screen.getByText('Message turn #0')).toBeVisible()
    const expandedMountedTurns = container.querySelectorAll('[data-turn-index]')
    expect(expandedMountedTurns.length).toBeLessThan(25)

    // Fold earlier turns back down to latest 20
    await user.click(
      screen.getByRole('button', { name: 'Fold earlier turns (45)' })
    )
    expect(screen.getByText('45 earlier messages hidden')).toBeVisible()
    expect(screen.queryByText('Message turn #0')).not.toBeInTheDocument()
  })

  test('lazy-mounts tool CodeBlock and large structured JSON blocks only when expanded', async () => {
    const user = userEvent.setup()
    const largePayload = JSON.stringify({
      entries: Array.from({ length: 25 }, (_, i) => ({
        id: i,
        label: `structured-entry-${i}-payload-content`,
      })),
    })
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [
          {
            role: 'assistant',
            text: largePayload,
            tool_details: [
              {
                id: 'call_lazy_1',
                name: 'fetch_report',
                arguments: '{"region":"apac","limit":50}',
                output: '{"rows":[1,2,3]}',
              },
            ],
          },
        ],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView conversation={conversation} recordId={70} />
    )

    // Zero CodeMirror editors mounted before expansion
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(0)
    expect(screen.getByText('fetch_report')).toBeVisible()
    expect(screen.getByText('Structured JSON')).toBeVisible()

    // Expand tool card -> mounts CodeMirror editors for arguments + output
    const toolButton = screen.getByRole('button', { name: 'fetch_report' })
    expect(toolButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(toolButton)
    expect(toolButton).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(2)
    expect(container.textContent).toContain('"region": "apac"')
    expect(container.textContent).toContain('"rows"')

    // Collapse tool card -> unmounts CodeMirror editors completely
    await user.click(toolButton)
    expect(toolButton).toHaveAttribute('aria-expanded', 'false')
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(0)

    // Expand large structured JSON block -> mounts CodeMirror editor on demand
    const jsonButton = screen.getByRole('button', { name: /^Structured JSON/ })
    expect(jsonButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(jsonButton)
    expect(jsonButton).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(1)

    // Collapse large structured JSON block -> unmounts editor
    await user.click(jsonButton)
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(0)
  })

  test('requests raw payload on demand when expanding a legacy tool entry lacking details and renders enriched Parameters', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const onRequestRawPayload = vi.fn()
    const legacyConversationJson = JSON.stringify({
      turns: [
        { role: 'user', text: 'Weather in Kyoto?' },
        { role: 'assistant', tool_calls: ['get_weather'] },
      ],
    })
    const rawRequest = JSON.stringify({
      messages: [
        { role: 'user', content: 'Weather in Kyoto?' },
        {
          role: 'assistant',
          tool_calls: [
            {
              id: 'call_75',
              type: 'function',
              function: {
                name: 'get_weather',
                arguments: '{"city":"Kyoto"}',
              },
            },
          ],
        },
      ],
    })
    const initialResolved = resolveRecordConversation(
      legacyConversationJson,
      undefined,
      undefined,
      { recordId: 75 }
    )
    if (!initialResolved.conversation) {
      throw new Error('Expected parsed conversation')
    }

    const { container, rerender } = renderWithI18n(
      <ConversationView
        conversation={initialResolved.conversation}
        recordId={75}
        rawLoadState='idle'
        onRequestRawPayload={onRequestRawPayload}
      />
    )

    // Initial render does NOT eagerly fetch raw payload
    expect(onRequestRawPayload).not.toHaveBeenCalled()

    // Expanding the legacy tool triggers onRequestRawPayload
    await user.click(screen.getByRole('button', { name: 'get_weather' }))
    expect(onRequestRawPayload).toHaveBeenCalledTimes(1)

    // Loading state renders inline loading feedback
    rerender(
      <I18nextProvider i18n={i18n}>
        <ConversationView
          conversation={initialResolved.conversation}
          recordId={75}
          rawLoadState='loading'
          onRequestRawPayload={onRequestRawPayload}
        />
      </I18nextProvider>
    )
    expect(screen.getByText('Loading tool details...')).toBeVisible()

    // Re-rendering with real resolveRecordConversation output clears stale
    // raw_label so enriched Parameters CodeBlock renders and Copy uses arguments
    const enrichedResolved = resolveRecordConversation(
      legacyConversationJson,
      rawRequest,
      '',
      { recordId: 75 }
    )
    if (!enrichedResolved.conversation) {
      throw new Error('Expected enriched conversation')
    }

    rerender(
      <I18nextProvider i18n={i18n}>
        <ConversationView
          conversation={enrichedResolved.conversation}
          recordId={75}
          rawLoadState='loaded'
          onRequestRawPayload={onRequestRawPayload}
        />
      </I18nextProvider>
    )
    expect(screen.getByText('call_75')).toBeVisible()
    expect(screen.getByText('Parameters')).toBeVisible()
    expect(container.querySelectorAll('.cm-editor')).toHaveLength(1)
    expect(container.querySelector('.cm-content')?.textContent).toContain(
      '"city": "Kyoto"'
    )

    await user.click(
      screen.getByRole('button', { name: 'Copy to clipboard get_weather' })
    )
    expect(writeText).toHaveBeenCalledWith('{"city":"Kyoto"}')
  })

  test('resets active search match highlight when controlled searchQuery changes externally', async () => {
    const user = userEvent.setup()
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [
          { role: 'user', text: 'First alpha keyword' },
          { role: 'assistant', text: 'Second alpha keyword' },
          { role: 'user', text: 'Third beta keyword' },
        ],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container, rerender } = renderWithI18n(
      <ConversationView
        conversation={conversation}
        recordId={85}
        searchQuery='alpha'
        onSearchQueryChange={() => undefined}
      />
    )

    // Jump to first match of "alpha" (turn 0)
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(
      container.querySelector(
        '[data-turn-index="0"][data-search-active="true"]'
      )
    ).not.toBeNull()

    // External searchQuery update (e.g., clicking another Risk Hit) clears stale active match
    rerender(
      <I18nextProvider i18n={i18n}>
        <ConversationView
          conversation={conversation}
          recordId={85}
          searchQuery='beta'
          onSearchQueryChange={() => undefined}
        />
      </I18nextProvider>
    )
    expect(container.querySelector('[data-search-active="true"]')).toBeNull()

    // Clicking Next match now lands cleanly on match 0 of "beta" (turn 2)
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(
      container.querySelector(
        '[data-turn-index="2"][data-search-active="true"]'
      )
    ).not.toBeNull()
  })

  test('searches full conversation including folded history and auto-expands & scrolls when jumping to earlier match', async () => {
    const user = userEvent.setup()
    const turns = Array.from({ length: 50 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text:
        i === 2
          ? 'Ancient needle-in-haystack clue'
          : `Routine conversation message #${i}`,
    }))
    const conversation = parseContextConversation(JSON.stringify({ turns }))
    if (!conversation) throw new Error('Expected parsed conversation')

    const { container } = renderWithI18n(
      <ConversationView conversation={conversation} recordId={80} />
    )

    // Turn #2 is folded initially
    expect(screen.getByText('30 earlier messages hidden')).toBeVisible()
    expect(
      screen.queryByText('Ancient needle-in-haystack clue')
    ).not.toBeInTheDocument()

    // Full-conversation search counts the match even while folded
    const searchInput = screen.getByRole('textbox', {
      name: 'Search in conversation',
    })
    fireEvent.change(searchInput, { target: { value: 'needle-in-haystack' } })
    expect(screen.getByText('1 matches')).toBeVisible()

    // Jump to match auto-expands folded history and brings turn #2 into view
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(
      await screen.findByText('Ancient needle-in-haystack clue')
    ).toBeVisible()
    expect(
      container.querySelector(
        '[data-turn-index="2"][data-search-active="true"]'
      )
    ).not.toBeNull()
  })

  test('preserves scroll position when toggling display mode within a record and resets scroll when recordId changes', async () => {
    const user = userEvent.setup()
    const makeConv = (prefix: string) => {
      const conv = parseContextConversation(
        JSON.stringify({
          turns: Array.from({ length: 30 }, (_, i) => ({
            role: i % 2 === 0 ? 'user' : 'assistant',
            text: `${prefix} turn **${i}**`,
          })),
          reply: `${prefix} final reply`,
        })
      )
      if (!conv) throw new Error('Expected conversation')
      return conv
    }

    const convA = makeConv('RecordA')
    const convB = makeConv('RecordB')

    const { container, rerender } = renderWithI18n(
      <ConversationView conversation={convA} recordId={101} />
    )

    const scroller = container.querySelector(
      '[data-conversation-scroll-container="true"]'
    ) as HTMLDivElement | null
    if (!scroller) throw new Error('Expected scroll container')
    expect(scroller).toHaveClass('overscroll-auto')
    // jsdom reports 0 for layout box dimensions; provide viewport + scrollable
    // height so @tanstack/react-virtual's getMaxScrollOffset reflects a real
    // scrollable container.
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      value: 600,
    })
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      value: 3200,
    })

    // Jump to Latest scrolls down via virtualizer and mounts the final reply
    await user.click(screen.getByRole('button', { name: 'Jump to Latest' }))
    await waitFor(() => {
      expect(scroller.scrollTop).toBeGreaterThan(0)
    })
    expect(await screen.findByText('RecordA final reply')).toBeVisible()
    const scrollBeforeModeToggle = scroller.scrollTop

    // Switching Rendered -> Plain Text within same record preserves scroll offset
    await user.click(screen.getByRole('button', { name: 'Plain Text' }))
    expect(scroller.scrollTop).toBe(scrollBeforeModeToggle)

    // Switching to a different recordId resets scroll position to 0
    rerender(
      <I18nextProvider i18n={i18n}>
        <ConversationView conversation={convB} recordId={102} />
      </I18nextProvider>
    )
    await waitFor(() => {
      expect(scroller.scrollTop).toBe(0)
    })
  })

  test('copies full untruncated turn content even when long message is collapsed', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const fullText = Array.from(
      { length: 30 },
      (_, i) => `Full line ${i + 1}`
    ).join('\n')
    const conversation = parseContextConversation(
      JSON.stringify({
        turns: [{ role: 'user', text: fullText }],
      })
    )
    if (!conversation) throw new Error('Expected parsed conversation')

    renderWithI18n(
      <ConversationView conversation={conversation} recordId={90} />
    )

    // Collapsed view omits Line 30 from screen, yet Copy copies the entire source text
    expect(screen.queryByText(/Full line 30/)).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Copy to clipboard user' })
    )
    expect(writeText).toHaveBeenCalledWith(fullText)
  })
})

describe('RawContextPayloadView', () => {
  test('renders Raw Stream by default and switches to filtered SSE Events view on demand', async () => {
    const user = userEvent.setup()
    const request =
      '{"model":"gpt-5","messages":[{"role":"user","content":"hi"}]}'
    const response = [
      'data: {"choices":[{"delta":{"content":"hello"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":" world"}}]}',
      '',
      'data: [DONE]',
    ].join('\n')

    renderWithI18n(
      <RawContextPayloadView
        recordId={1}
        request={request}
        response={response}
        prettyJson
      />
    )

    // Raw stream visible immediately; SSE Events button does not eagerly parse frames
    expect(screen.getByText(/data: \[DONE\]/)).toBeVisible()

    // Switch to SSE Events tab -> parses on demand and shows count
    await user.click(screen.getByRole('button', { name: 'SSE Events' }))
    expect(screen.getByRole('button', { name: 'SSE Events (3)' })).toBeVisible()
    expect(screen.getByText('content: hello')).toBeVisible()
    expect(screen.getByText('content: world')).toBeVisible()
    expect(screen.getByText('[DONE]')).toBeVisible()

    // Filter events
    fireEvent.change(screen.getByPlaceholderText('Filter events...'), {
      target: { value: 'world' },
    })
    expect(screen.getByText('content: world')).toBeVisible()
    expect(screen.queryByText('content: hello')).not.toBeInTheDocument()
  })
})
