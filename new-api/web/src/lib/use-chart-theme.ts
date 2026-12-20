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
import { useEffect, useRef, useState } from 'react'

import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'

const CHART_COLOR_VARS = [
  '--chart-1',
  '--chart-2',
  '--chart-3',
  '--chart-4',
  '--chart-5',
] as const

const FALLBACK_CHART_PALETTE: Record<'light' | 'dark', readonly string[]> = {
  light: ['#d4a800', '#0b0b0a', '#52524c', '#858580', '#b8b8b0'],
  dark: ['#ffd700', '#f5f5f0', '#a3a39b', '#6b6b63', '#3a3a35'],
}

function resolveCanvasColor(cssColor: string): string | undefined {
  if (typeof document === 'undefined') return undefined
  const context = document.createElement('canvas').getContext('2d')
  if (!context) {
    // Canvas 2D is unavailable in jsdom/SSR; only accept formats Canvas/VChart
    // understand natively and reject unparsed CSS functions such as oklch().
    const lower = cssColor.trim().toLowerCase()
    if (
      lower.startsWith('#') ||
      lower.startsWith('rgb(') ||
      lower.startsWith('rgba(')
    ) {
      return cssColor
    }
    return undefined
  }
  context.fillStyle = cssColor
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
  if (alpha === 0) return undefined
  if (alpha === 255) {
    return `#${[red, green, blue]
      .map((channel) => channel.toString(16).padStart(2, '0'))
      .join('')}`
  }
  return `rgba(${red}, ${green}, ${blue}, ${(alpha / 255).toFixed(2)})`
}

function resolveCssChartColor(cssVariable: string, fallback: string): string {
  if (typeof document === 'undefined' || !document.body) return fallback

  const probe = document.createElement('div')
  probe.style.color = `var(${cssVariable})`
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const computedColor = getComputedStyle(probe).color
  probe.remove()
  if (!computedColor) return fallback

  return resolveCanvasColor(computedColor) ?? fallback
}

function resolveChartPalette(mode: 'light' | 'dark'): string[] {
  const fallbacks = FALLBACK_CHART_PALETTE[mode]
  return CHART_COLOR_VARS.map((cssVariable, index) =>
    resolveCssChartColor(cssVariable, fallbacks[index])
  )
}

/**
 * Lazy-load VChart's `ThemeManager`, sync `--chart-1..5` CSS variables into
 * VChart's color scheme, and switch its theme to follow the resolved app
 * theme (light / dark) and active preset.
 */
let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

export function useChartTheme() {
  const { resolvedTheme } = useTheme()
  const { customization } = useThemeCustomization()
  const [themeReady, setThemeReady] = useState(false)
  const themeRef = useRef<
    (typeof import('@visactor/vchart'))['ThemeManager'] | null
  >(null)

  useEffect(() => {
    let cancelled = false
    const updateTheme = async () => {
      setThemeReady(false)
      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise
      if (cancelled) return
      themeRef.current = ThemeManager
      const themeName = resolvedTheme === 'dark' ? 'dark' : 'light'
      const palette = resolveChartPalette(themeName)
      if (typeof ThemeManager.registerTheme === 'function') {
        ThemeManager.registerTheme(themeName, {
          type: themeName,
          colorScheme: {
            default: {
              dataScheme: palette,
            },
          },
        })
      }
      ThemeManager.setCurrentTheme(themeName)
      setThemeReady(true)
    }
    updateTheme()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme, customization.preset])

  return { resolvedTheme, themeReady }
}
