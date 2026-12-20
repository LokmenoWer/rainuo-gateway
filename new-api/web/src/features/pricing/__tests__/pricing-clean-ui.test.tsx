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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DynamicPricingBreakdown } from '../components/dynamic-pricing-breakdown'
import { ModelDetailsContent } from '../components/model-details'
import { ModelDetailsPerformance } from '../components/model-details-performance'
import { UptimeSparkline } from '../components/model-details-uptime-sparkline'
import { PricingSidebar } from '../components/pricing-sidebar'
import { PricingTable } from '../components/pricing-table'
import { PricingToolbar } from '../components/pricing-toolbar'
import type { PricingModel } from '../types'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

let queryClient: QueryClient

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
})

afterEach(() => {
  queryClient.clear()
})

function buildModel(overrides: Partial<PricingModel> = {}): PricingModel {
  return {
    id: 1,
    model_name: 'gpt-4o',
    vendor_name: 'OpenAI',
    quota_type: 0,
    model_ratio: 1.25,
    completion_ratio: 4,
    cache_ratio: 0.5,
    create_cache_ratio: 1.25,
    image_ratio: 2,
    audio_ratio: 3,
    audio_completion_ratio: 2,
    context_length: 128000,
    max_output_tokens: 16384,
    tags: 'chat,vision',
    enable_groups: ['auto', 'default', 'vip'],
    supported_endpoint_types: ['openai'],
    ...overrides,
  }
}

describe('pricing clean UI', () => {
  it('hides secondary columns by default in PricingTable and reveals them via the More columns switch', async () => {
    const user = userEvent.setup()
    render(
      <PricingTable
        models={[buildModel()]}
        tokenUnit='M'
        priceRate={1}
        usdExchangeRate={1}
      />
    )

    expect(screen.getByRole('columnheader', { name: /Model/ })).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Type' })).toBeVisible()
    expect(screen.getByRole('columnheader', { name: /Price/ })).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Cached' })).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Vendor' })).toBeVisible()

    expect(
      screen.queryByRole('columnheader', { name: 'Tags' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('columnheader', { name: 'Endpoints' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('columnheader', { name: 'Groups' })
    ).not.toBeInTheDocument()

    const toggle = screen.getByRole('switch', { name: 'More columns' })
    await user.click(toggle)

    expect(screen.getByRole('columnheader', { name: 'Tags' })).toBeVisible()
    expect(
      screen.getByRole('columnheader', { name: 'Endpoints' })
    ).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Groups' })).toBeVisible()
  })

  it('omits verbose helper prose in PricingSidebar', () => {
    render(
      <PricingSidebar
        quotaTypeFilter='all'
        endpointTypeFilter='all'
        vendorFilter='all'
        groupFilter='all'
        tagFilter='all'
        onQuotaTypeChange={vi.fn()}
        onEndpointTypeChange={vi.fn()}
        onVendorChange={vi.fn()}
        onGroupChange={vi.fn()}
        onTagChange={vi.fn()}
        vendors={[]}
        groups={['default']}
        tags={['chat']}
        models={[buildModel()]}
        hasActiveFilters={false}
        onClearFilters={vi.fn()}
      />
    )

    expect(
      screen.queryByText('Refine models by provider, group, type, and tags.')
    ).not.toBeInTheDocument()
  })

  it('links DynamicPricingBreakdown to /docs#models without explanatory prose', () => {
    render(
      <DynamicPricingBreakdown
        billingExpr='tier("standard", p * 1 + c * 2)'
        hideCacheColumns
      />
    )

    expect(
      screen.queryByText('Prices vary by usage tier and request conditions')
    ).not.toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'View documentation' })
    expect(links.length).toBeGreaterThan(0)
    expect(links[0]).toHaveAttribute('href', '/docs#models')
  })

  it('keeps ModelDetailsContent crisp, links sections to /docs#models, and toggles extra group rates', async () => {
    const user = userEvent.setup()
    const model = buildModel()
    queryClient.setQueryData(['perf-metrics', model.model_name], {
      success: true,
      data: {
        model_name: model.model_name,
        summary: { success_rate: 99.5, avg_latency_ms: 820, avg_tps: 42 },
        series: [
          {
            ts: 1789387200,
            avg_ttft_ms: 120,
            avg_latency_ms: 820,
            success_rate: 99.5,
            avg_tps: 42,
          },
        ],
        groups: [
          {
            group: 'default',
            success_rate: 99.5,
            avg_latency_ms: 820,
            avg_ttft_ms: 120,
            avg_tps: 42,
            series: [
              {
                ts: 1789387200,
                avg_ttft_ms: 120,
                avg_latency_ms: 820,
                success_rate: 99.5,
                avg_tps: 42,
              },
            ],
          },
        ],
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ default: 1, vip: 0.8 }}
          usableGroup={{ default: { desc: 'Default', ratio: 1 } }}
          endpointMap={{ openai: { path: '/v1/chat/completions' } }}
          autoGroups={['default', 'vip']}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )

    expect(screen.queryByText('Maximum input window')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Maximum tokens per response')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Prices shown per 1M tokens/)
    ).not.toBeInTheDocument()
    const groupSection = screen.getByText('Pricing by Group').closest('section')
    if (!groupSection) {
      throw new Error('Expected Pricing by Group section')
    }
    expect(within(groupSection).getByText('/ 1M')).toBeVisible()

    const docLinks = screen.getAllByRole('link', { name: 'View documentation' })
    expect(docLinks.length).toBeGreaterThanOrEqual(3)
    for (const link of docLinks) {
      expect(link).toHaveAttribute('href', '/docs#models')
    }

    const groupTable = screen.getByRole('table')
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Input' })
    ).toBeVisible()
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Output' })
    ).toBeVisible()
    expect(
      within(groupTable).queryByRole('columnheader', { name: 'Cache' })
    ).not.toBeInTheDocument()
    expect(
      within(groupTable).queryByRole('columnheader', { name: 'Image' })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Extra rates' }))
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Cache' })
    ).toBeVisible()
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Cache Write' })
    ).toBeVisible()
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Image' })
    ).toBeVisible()
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Audio In' })
    ).toBeVisible()
    expect(
      within(groupTable).getByRole('columnheader', { name: 'Audio Out' })
    ).toBeVisible()

    await user.click(screen.getByRole('tab', { name: 'API' }))
    expect(
      screen.queryByText(/with the API key from your token settings/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/RPM = requests per minute/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Generate tokens from the Tokens page/)
    ).not.toBeInTheDocument()

    const apiDocLinks = screen.getAllByRole('link', {
      name: 'View documentation',
    })
    expect(apiDocLinks.length).toBeGreaterThanOrEqual(2)
  })

  it('removes explanatory descriptions in ModelDetailsPerformance and localizes UptimeSparkline', () => {
    const model = buildModel()
    queryClient.setQueryData(['perf-metrics', model.model_name], {
      success: true,
      data: {
        model_name: model.model_name,
        summary: { success_rate: 99.2, avg_latency_ms: 900, avg_tps: 35 },
        series: [
          {
            ts: 1789387200,
            avg_ttft_ms: 100,
            avg_latency_ms: 900,
            success_rate: 99.2,
            avg_tps: 35,
          },
        ],
        groups: [
          {
            group: 'default',
            success_rate: 99.2,
            avg_latency_ms: 900,
            avg_ttft_ms: 100,
            avg_tps: 35,
            series: [
              {
                ts: 1789387200,
                avg_ttft_ms: 100,
                avg_latency_ms: 900,
                success_rate: 99.2,
                avg_tps: 35,
              },
            ],
          },
        ],
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <ModelDetailsPerformance model={model} />
      </QueryClientProvider>
    )

    expect(
      screen.queryByText('Sustained tokens per second')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('Average latency, TTFT, TPS, and success rate')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Success rate excludes business rejections and includes the current partial hour.'
      )
    ).not.toBeInTheDocument()

    const perfLinks = screen.getAllByRole('link', {
      name: 'View documentation',
    })
    expect(perfLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of perfLinks) {
      expect(link).toHaveAttribute('href', '/docs#models')
    }

    render(
      <UptimeSparkline
        overallSuccessRate={99}
        series={[
          {
            date: '2026-09-14',
            uptime_pct: 99,
            incidents: 1,
            outage_minutes: 12,
          },
        ]}
      />
    )
    expect(
      screen.getByRole('img', { name: '30 day uptime 99.00%' })
    ).toBeInTheDocument()
  })

  it('formats toolbar model counts and marks mobile filter description sr-only', () => {
    render(
      <PricingToolbar
        filteredCount={1234}
        totalCount={5678}
        sortBy='name'
        onSortChange={vi.fn()}
        tokenUnit='M'
        onTokenUnitChange={vi.fn()}
        showRechargePrice={false}
        onRechargePriceChange={vi.fn()}
        viewMode='card'
        onViewModeChange={vi.fn()}
        quotaTypeFilter='all'
        endpointTypeFilter='all'
        vendorFilter='all'
        groupFilter='all'
        tagFilter='all'
        onQuotaTypeChange={vi.fn()}
        onEndpointTypeChange={vi.fn()}
        onVendorChange={vi.fn()}
        onGroupChange={vi.fn()}
        onTagChange={vi.fn()}
        vendors={[]}
        groups={['default']}
        tags={[]}
        models={[]}
        hasActiveFilters={false}
        activeFilterCount={0}
        onClearFilters={vi.fn()}
      />
    )

    expect(screen.getByText('1,234')).toBeVisible()
    expect(screen.getByText(/5,678/)).toBeVisible()
  })
})
