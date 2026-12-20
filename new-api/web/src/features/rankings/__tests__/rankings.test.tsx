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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ModelLeaderboard } from '../components/model-leaderboard'
import { ModelsSection } from '../components/models-section'
import { PulseSection } from '../components/pulse-section'
import { RankingsHero } from '../components/rankings-hero'
import { formatReleaseDate, formatTokens } from '../lib/format'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))

function renderWithRouter(ui: ReactElement) {
  const root = createRootRoute({ component: Outlet })
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => ui,
  })
  const catchAllRoute = createRoute({
    getParentRoute: () => root,
    path: '$',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute, catchAllRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

describe('Rankings UI cleanup & formatting', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders RankingsHero with DocsLink, period tabs, and no telemetry filler prose', async () => {
    const onPeriodChange = vi.fn()
    const { container } = renderWithRouter(
      <RankingsHero period='week' onPeriodChange={onPeriodChange} />
    )

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Rankings'
    )
    expect(container.querySelector('a[href="/docs#models"]')).not.toBeNull()

    const text = container.textContent ?? ''
    expect(text).not.toContain('Discover the most-used models')
    expect(text).not.toContain('LIVE GATEWAY TELEMETRY')

    const monthTab = screen.getByRole('tab', { name: 'Month' })
    expect(monthTab.className).toContain('whitespace-nowrap')
    fireEvent.click(monthTab)
    expect(onPeriodChange).toHaveBeenCalledWith('month')
  })

  it('renders ModelsSection, ModelLeaderboard, and PulseSection cleanly without descriptive bloat or raw "by " prefix', async () => {
    const { container } = renderWithRouter(
      <div>
        <ModelsSection
          period='today'
          history={{ buckets: 0, models: [], points: [] }}
          rows={[]}
        />
        <ModelLeaderboard
          rows={[
            {
              rank: 1,
              model_name: 'claude-4.5-sonnet',
              vendor: 'Anthropic',
              category: 'programming',
              total_tokens: 1_500_000,
              share: 0.45,
              growth_pct: 12.5,
            },
          ]}
        />
        <PulseSection movers={[]} droppers={[]} />
      </div>
    )

    expect(
      await screen.findByText('No models match the selected filters')
    ).toBeVisible()
    expect(screen.getByText('claude-4.5-sonnet')).toBeVisible()
    expect(screen.getByText('anthropic')).toBeVisible()
    expect(screen.getByText('1.50M')).toBeVisible()

    const text = container.textContent ?? ''
    expect(text).not.toContain('Hourly token usage by model')
    expect(text).not.toContain('Compare the most popular models')
    expect(text).not.toContain('Models climbing the leaderboard')
    expect(text).not.toContain('Models losing positions')
    expect(text).not.toContain('by anthropic')
  })

  it('formats token counts and release dates cleanly using toIntlLocale', () => {
    expect(formatTokens(0, 'en')).toBe('0')
    expect(formatTokens(512, 'en')).toBe('512')
    expect(formatTokens(1_500, 'en')).toBe('1.5K')
    expect(formatTokens(2_500_000, 'zh-CN')).toBe('2.50M')
    expect(formatReleaseDate('2025-10-12T00:00:00Z', 'en')).toContain('2025')
  })
})
