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
import { describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { getTaskPluginOptions, type TaskPluginOption } from '../../api'
import { ChannelPluginExtensions } from '../../components/channel-plugin-extensions'
import { ConfigureModelsDialog } from '../../components/dialogs/configure-models-dialog'
import { ChannelProviderPicker } from '../../components/drawers/channel-provider-picker'

describe('getTaskPluginOptions', () => {
  test('filters out transform-only plugins and normalizes null models to empty arrays', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            key: 'auto-reasoning',
            name: 'Automatic reasoning effort',
            models: null,
            task: false,
            provider: false,
            transform: true,
          },
          {
            key: 'custom-provider',
            name: 'Custom Provider',
            models: null,
            task: false,
            provider: true,
          },
          {
            key: 'kling',
            name: 'Kling',
            models: ['kling-v1'],
          },
          {
            key: 'sora',
            name: 'Sora',
            models: ['sora-1'],
            task: true,
          },
        ],
      },
    })

    const result = await getTaskPluginOptions()

    expect(getSpy).toHaveBeenCalledWith('/api/task_plugin_options')
    expect(result.map((item) => item.key)).toEqual([
      'custom-provider',
      'kling',
      'sora',
    ])
    expect(result[0]?.models).toEqual([])
    expect(result[1]?.models).toEqual(['kling-v1'])
    expect(result[2]?.models).toEqual(['sora-1'])
  })
})

describe('null plugin models UI guards', () => {
  const nullModelsPlugin: TaskPluginOption = {
    key: 'custom-provider',
    name: 'Custom Provider',
    models: null as unknown as string[],
    task: false,
    provider: true,
  }

  test('ChannelProviderPicker renders 0 models without crashing when plugin.models is null', () => {
    render(
      <ChannelProviderPicker
        isCreating
        plugins={[nullModelsPlugin]}
        canBindPlugin
        loading={false}
        failed={false}
        disabled={false}
        onRetry={vi.fn()}
        onSelect={vi.fn()}
      />
    )

    const option = screen.getByRole('option', { name: /Custom Provider/ })
    expect(option).toBeInTheDocument()
    expect(option).toHaveTextContent('0 models')
  })

  test('ChannelPluginExtensions tolerates plugin.models === null without crashing', () => {
    const { container } = render(
      <ChannelPluginExtensions
        plugins={[nullModelsPlugin]}
        selected={[]}
        onConfigure={vi.fn()}
      />
    )

    expect(container).toBeEmptyDOMElement()
  })

  test('ConfigureModelsDialog tolerates plugin.models === null without crashing', () => {
    render(
      <ConfigureModelsDialog
        open
        models={['gpt-4o']}
        plugins={[nullModelsPlugin]}
        onOpenChange={vi.fn()}
        onApply={vi.fn()}
      />
    )

    expect(
      screen.getByRole('heading', { name: 'Configure Models' })
    ).toBeInTheDocument()
    expect(screen.getByText('gpt-4o')).toBeInTheDocument()
  })
})
