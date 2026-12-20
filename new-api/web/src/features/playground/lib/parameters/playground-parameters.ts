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
import { formatNumber } from '@/lib/format'

import type { ParameterEnabled, PlaygroundConfig } from '../../types'

type ParameterValue = PlaygroundConfig[keyof PlaygroundConfig]

export type PlaygroundParameterKey = keyof ParameterEnabled
type PlaygroundParameterTier = 'primary' | 'advanced'

export type PlaygroundParameterControl = {
  key: PlaygroundParameterKey
  labelKey: string
  tier: PlaygroundParameterTier
  valueType: 'slider' | 'number'
  min: number
  max: number
  step: number
  unitKey?: string
}

export const PLAYGROUND_PARAMETER_CONTROLS = [
  {
    key: 'temperature',
    labelKey: 'Temperature',
    tier: 'primary',
    valueType: 'slider',
    min: 0.1,
    max: 1,
    step: 0.1,
  },
  {
    key: 'top_p',
    labelKey: 'Top P',
    tier: 'primary',
    valueType: 'slider',
    min: 0.1,
    max: 1,
    step: 0.1,
  },
  {
    key: 'max_tokens',
    labelKey: 'Max Tokens',
    tier: 'primary',
    valueType: 'number',
    min: 0,
    max: 200000,
    step: 1,
    unitKey: 'tokens',
  },
  {
    key: 'frequency_penalty',
    labelKey: 'Frequency Penalty',
    tier: 'advanced',
    valueType: 'slider',
    min: -2,
    max: 2,
    step: 0.1,
  },
  {
    key: 'presence_penalty',
    labelKey: 'Presence Penalty',
    tier: 'advanced',
    valueType: 'slider',
    min: -2,
    max: 2,
    step: 0.1,
  },
  {
    key: 'seed',
    labelKey: 'Seed',
    tier: 'advanced',
    valueType: 'number',
    min: 0,
    max: 2147483647,
    step: 1,
  },
] as const satisfies readonly PlaygroundParameterControl[]

export const PRIMARY_PLAYGROUND_PARAMETER_CONTROLS =
  PLAYGROUND_PARAMETER_CONTROLS.filter((control) => control.tier === 'primary')

export const ADVANCED_PLAYGROUND_PARAMETER_CONTROLS =
  PLAYGROUND_PARAMETER_CONTROLS.filter((control) => control.tier === 'advanced')

export const PLAYGROUND_PARAMETER_PANEL_SCROLL_CLASS =
  'max-h-[min(28rem,calc(100vh-10rem))] overflow-y-auto pr-1'

export function normalizeParameterNumberValue(
  key: PlaygroundParameterKey,
  value: string | number
): number | null {
  if (value === '') {
    return key === 'seed' ? null : 0
  }

  const control = PLAYGROUND_PARAMETER_CONTROLS.find((item) => item.key === key)
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value)

  if (!control || Number.isNaN(parsed)) {
    return key === 'seed' ? null : 0
  }

  const clamped = Math.min(control.max, Math.max(control.min, parsed))

  if (control.step >= 1) {
    return Math.trunc(clamped)
  }

  const precision = Math.max(0, String(control.step).split('.')[1]?.length ?? 0)
  return Number(clamped.toFixed(precision))
}

export function getParameterRangeLabel(
  control: PlaygroundParameterControl,
  locale?: string
): string {
  return `${formatNumber(control.min, locale)} – ${formatNumber(control.max, locale)}`
}

export function getParameterControlValueText(
  key: PlaygroundParameterKey,
  value: ParameterValue,
  locale?: string
): string {
  if (key === 'seed' && value === null) {
    return 'Not set'
  }

  if (typeof value === 'number') {
    return formatNumber(Object.is(value, -0) ? 0 : value, locale)
  }

  return String(value)
}
