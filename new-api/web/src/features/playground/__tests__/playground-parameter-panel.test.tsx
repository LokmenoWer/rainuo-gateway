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
import { beforeAll, describe, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'

import { PlaygroundParameterPanel } from '../components/input/playground-parameter-panel'
import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../constants'
import type { PlaygroundParameterKey } from '../lib/parameters/playground-parameters'
import type { PlaygroundConfig } from '../types'

type ConfigChangeHandler = <K extends keyof PlaygroundConfig>(
  key: K,
  value: PlaygroundConfig[K]
) => void

function renderPanel() {
  const onConfigChange = vi.fn<ConfigChangeHandler>()
  const onParameterEnabledChange =
    vi.fn<(key: PlaygroundParameterKey, value: boolean) => void>()
  const onResetConfig = vi.fn<() => void>()

  return {
    onConfigChange,
    onParameterEnabledChange,
    onResetConfig,
    ...render(
      <TooltipProvider>
        <PlaygroundParameterPanel
          config={{ ...DEFAULT_CONFIG }}
          onConfigChange={onConfigChange}
          onParameterEnabledChange={onParameterEnabledChange}
          onResetConfig={onResetConfig}
          parameterEnabled={{ ...DEFAULT_PARAMETER_ENABLED }}
        />
      </TooltipProvider>
    ),
  }
}

describe('PlaygroundParameterPanel', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      Advanced: 'Advanced',
      'Enable {{parameter}}': 'Enable {{parameter}}',
      'Frequency Penalty': 'Frequency Penalty',
      'Max Tokens': 'Max Tokens',
      'Not set': 'Not set',
      'Parameter settings': 'Parameter settings',
      Parameters: 'Parameters',
      'Presence Penalty': 'Presence Penalty',
      Reset: 'Reset',
      Seed: 'Seed',
      Streaming: 'Streaming',
      Temperature: 'Temperature',
      'Top P': 'Top P',
      'View documentation': 'View documentation',
      tokens: 'tokens',
    })
  })

  test('shows clean primary controls, DocsLink, and Reset without prose descriptions', async () => {
    const user = userEvent.setup()
    const { onResetConfig } = renderPanel()

    await user.click(screen.getByRole('button', { name: /Parameters/i }))

    expect(screen.getByText('Parameter settings')).toBeInTheDocument()
    const docsLink = screen.getByRole('link', { name: 'View documentation' })
    expect(docsLink).toHaveAttribute('href', '/docs#playground-chat')

    // Primary controls are immediately visible with compact numeric ranges/units
    expect(screen.getByText('Temperature')).toBeInTheDocument()
    expect(screen.getByText('Top P')).toBeInTheDocument()
    expect(screen.getByText('Max Tokens')).toBeInTheDocument()
    expect(screen.getByText('4,096')).toBeInTheDocument()
    expect(screen.getByText('tokens')).toBeInTheDocument()

    // Verbose prose explanations removed from the UI
    expect(
      screen.queryByText('Only enabled parameters are sent with the request.')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('Controls randomness and creativity')
    ).not.toBeInTheDocument()

    // Secondary controls start collapsed inside Advanced
    expect(screen.queryByText('Streaming')).not.toBeInTheDocument()
    expect(screen.queryByText('Frequency Penalty')).not.toBeInTheDocument()
    expect(screen.queryByText('Presence Penalty')).not.toBeInTheDocument()
    expect(screen.queryByText('Seed')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onResetConfig).toHaveBeenCalledTimes(1)
  })

  test('expands Advanced panel to reveal Streaming, penalties, and Seed controls', async () => {
    const user = userEvent.setup()
    const { onConfigChange, onParameterEnabledChange } = renderPanel()

    await user.click(screen.getByRole('button', { name: /Parameters/i }))
    await user.click(screen.getByRole('button', { name: /Advanced/i }))

    expect(screen.getByText('Streaming')).toBeInTheDocument()
    expect(screen.getByText('Frequency Penalty')).toBeInTheDocument()
    expect(screen.getByText('Presence Penalty')).toBeInTheDocument()
    expect(screen.getByText('Seed')).toBeInTheDocument()
    expect(screen.getByText('Not set')).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Streaming' }))
    expect(onConfigChange).toHaveBeenCalledWith('stream', false)

    await user.click(screen.getByRole('switch', { name: 'Enable Seed' }))
    expect(onParameterEnabledChange).toHaveBeenCalledWith('seed', true)
  })
})
