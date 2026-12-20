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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'

import { PlaygroundChat } from '../components/chat/playground-chat'
import { PlaygroundEmptyState } from '../components/chat/playground-empty-state'
import { PlaygroundInputControls } from '../components/input/playground-input-controls'
import { PlaygroundInputTools } from '../components/input/playground-input-tools'
import { MessageMetadata } from '../components/message/message-metadata'
import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../constants'

describe('Playground empty state, controls, and metadata', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      'Analyze data': 'Analyze data',
      'Clear chat history': 'Clear chat history',
      Code: 'Code',
      'Get advice': 'Get advice',
      'No model groups available': 'No model groups available',
      'No models available for this group':
        'No models available for this group',
      Parameters: 'Parameters',
      Send: 'Send',
      'Start a playground chat': 'Start a playground chat',
      Stop: 'Stop',
      'Summarize text': 'Summarize text',
    })
    i18next.addResourceBundle('zhCN', 'translation', {
      Send: '发送',
    })
  })

  afterEach(async () => {
    await i18next.changeLanguage('en')
  })

  test('renders clean empty state without filler subtitle and respects disabled state', async () => {
    const user = userEvent.setup()
    const onSelectPrompt = vi.fn()

    const { rerender } = render(
      <PlaygroundEmptyState onSelectPrompt={onSelectPrompt} />
    )

    expect(screen.getByText('Start a playground chat')).toBeInTheDocument()
    expect(
      screen.queryByText(
        'Test a model with a starter prompt, or write your own request below.'
      )
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Analyze data' }))
    expect(onSelectPrompt).toHaveBeenCalledWith('Analyze data')

    onSelectPrompt.mockReset()
    rerender(<PlaygroundEmptyState disabled onSelectPrompt={onSelectPrompt} />)

    expect(screen.getByRole('button', { name: 'Analyze data' })).toBeDisabled()
  })

  test('removes dead stub buttons from PlaygroundInputTools', () => {
    render(
      <TooltipProvider>
        <PlaygroundInputTools
          config={{ ...DEFAULT_CONFIG }}
          onConfigChange={vi.fn()}
          onParameterEnabledChange={vi.fn()}
          parameterEnabled={{ ...DEFAULT_PARAMETER_ENABLED }}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: /Parameters/i })).toBeEnabled()
    expect(
      screen.getByRole('button', { name: 'Clear chat history' })
    ).toBeDisabled()
    expect(
      screen.queryByRole('button', { name: 'Attach' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Search' })
    ).not.toBeInTheDocument()
  })

  test('displays missing-group and missing-model notices without flashing while loading', () => {
    const { rerender } = render(
      <PlaygroundInputControls
        groups={[]}
        groupValue=''
        isGroupLoading
        models={[]}
        modelValue=''
        onGroupChange={vi.fn()}
        onModelChange={vi.fn()}
        text='hello'
        tools={null}
      />
    )

    expect(
      screen.queryByText('No model groups available')
    ).not.toBeInTheDocument()

    rerender(
      <PlaygroundInputControls
        groups={[]}
        groupValue=''
        isGroupLoading={false}
        isModelLoading={false}
        models={[]}
        modelValue=''
        onGroupChange={vi.fn()}
        onModelChange={vi.fn()}
        text='hello'
        tools={null}
      />
    )

    expect(screen.getByText('No model groups available')).toBeInTheDocument()
    for (const sendButton of screen.getAllByRole('button', { name: 'Send' })) {
      expect(sendButton).toBeDisabled()
    }

    rerender(
      <PlaygroundInputControls
        groups={[{ label: 'default', value: 'default', ratio: 1 }]}
        groupValue='default'
        isGroupLoading={false}
        isModelLoading={false}
        models={[]}
        modelValue=''
        onGroupChange={vi.fn()}
        onModelChange={vi.fn()}
        text='hello'
        tools={null}
      />
    )

    expect(
      screen.getByText('No models available for this group')
    ).toBeInTheDocument()
  })

  test('passes starter disabled state through PlaygroundChat empty state', () => {
    render(
      <PlaygroundChat
        isStarterDisabled
        messages={[]}
        onSelectPrompt={vi.fn()}
      />
    )

    expect(screen.getByRole('button', { name: 'Analyze data' })).toBeDisabled()
  })

  test('formats message metadata timestamp using toIntlLocale', async () => {
    await i18next.changeLanguage('zhCN')
    const timestamp = new Date(2026, 0, 15, 14, 5, 9).getTime()
    const expected = new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(timestamp))

    render(
      <MessageMetadata
        alignment='left'
        message={{
          key: 'm1',
          from: 'assistant',
          versions: [{ id: 'v1', content: 'hello' }],
          createdAt: timestamp,
        }}
      />
    )

    expect(screen.getByText(expected)).toBeInTheDocument()
  })
})
