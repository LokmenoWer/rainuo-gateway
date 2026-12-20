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
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DocsLink } from '@/components/docs-link'
import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Badge } from '@/components/ui/badge'
import { useUserEntitlementQuery } from '@/features/groups/hooks'
import { formatEntitlementSources } from '@/lib/account-group-options'
import { useAuthStore } from '@/stores/auth-store'

import {
  LoadingSkeleton,
  EmptyState,
  SearchBar,
  PricingTable,
  PricingSidebar,
  PricingToolbar,
  ModelCardGrid,
  ModelDetailsDrawer,
} from './components'
import { EXCLUDED_GROUPS, FILTER_ALL, VIEW_MODES } from './constants'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'

export function Pricing() {
  const { t } = useTranslation()
  const authUser = useAuthStore((s) => s.auth.user)
  const { data: entitlement } = useUserEntitlementQuery(Boolean(authUser))
  const [selectedModelName, setSelectedModelName] = useState<string | null>(
    null
  )

  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    isLoading,
    priceRate,
    usdExchangeRate,
  } = usePricingData()

  const {
    searchInput,
    sortBy,
    vendorFilter,
    groupFilter,
    quotaTypeFilter,
    endpointTypeFilter,
    tagFilter,
    tokenUnit,
    viewMode,
    showRechargePrice,
    setSearchInput,
    setSortBy,
    setVendorFilter,
    setGroupFilter,
    setQuotaTypeFilter,
    setEndpointTypeFilter,
    setTagFilter,
    setTokenUnit,
    setViewMode,
    setShowRechargePrice,
    filteredModels,
    hasActiveFilters,
    activeFilterCount,
    availableTags,
    clearFilters,
    clearSearch,
  } = useFilters(models || [])

  const handleModelClick = useCallback((modelName: string) => {
    setSelectedModelName(modelName)
  }, [])

  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? (models || []).find(
            (model) => model.model_name === selectedModelName
          ) || null
        : null,
    [models, selectedModelName]
  )

  const effectiveGroupRatio = useMemo(() => {
    const merged: Record<string, number> = { ...groupRatio }
    for (const route of entitlement?.ordered_routes || []) {
      merged[route.route_group_id] = route.effective_ratio ?? 1
    }
    return merged
  }, [entitlement, groupRatio])

  const accessibleGroups = useMemo(() => {
    if (!entitlement) return undefined
    return new Set(
      (entitlement.ordered_routes || []).map((route) => route.route_group_id)
    )
  }, [entitlement])

  const availableGroups = useMemo(() => {
    const set = new Set(
      Object.keys(usableGroup || {}).filter((g) => !EXCLUDED_GROUPS.includes(g))
    )
    for (const route of entitlement?.ordered_routes || []) {
      if (!EXCLUDED_GROUPS.includes(route.route_group_id)) {
        set.add(route.route_group_id)
      }
    }
    return [...set]
  }, [entitlement, usableGroup])

  const handleClearAll = useCallback(() => {
    clearFilters()
    clearSearch()
  }, [clearFilters, clearSearch])

  const renderPricingContent = () => {
    if (filteredModels.length === 0) {
      return (
        <EmptyState
          searchQuery={searchInput}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearAll}
        />
      )
    }

    if (viewMode === VIEW_MODES.CARD) {
      return (
        <ModelCardGrid
          models={filteredModels}
          onModelClick={handleModelClick}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          tokenUnit={tokenUnit}
          showRechargePrice={showRechargePrice}
          selectedGroup={groupFilter}
        />
      )
    }

    return (
      <PricingTable
        models={filteredModels}
        priceRate={priceRate}
        usdExchangeRate={usdExchangeRate}
        tokenUnit={tokenUnit}
        showRechargePrice={showRechargePrice}
        selectedGroup={groupFilter}
        onModelClick={handleModelClick}
      />
    )
  }

  if (isLoading) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className='mx-auto w-full max-w-[1800px] px-3 pt-16 pb-8 sm:px-6 sm:pt-20 sm:pb-10 xl:px-8'>
          <LoadingSkeleton viewMode={viewMode} />
        </div>
      </PublicLayout>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <PageTransition className='mx-auto w-full max-w-[1800px] px-3 pt-16 pb-8 sm:px-6 sm:pt-20 sm:pb-10 xl:px-8'>
        <header className='mb-5 flex flex-col gap-4 border-b pt-4 pb-5 lg:flex-row lg:items-end lg:justify-between'>
          <div className='min-w-0 space-y-1.5'>
            <div className='flex items-center gap-2'>
              <h1 className='text-2xl font-semibold tracking-tight sm:text-3xl'>
                {t('Model Square')}
              </h1>
              <DocsLink section='models' />
            </div>
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 font-mono text-xs tabular-nums'>
              <span className='text-foreground font-medium'>
                {t('This site currently has {{count}} models enabled', {
                  count: models?.length || 0,
                })}
              </span>
              {(vendors?.length ?? 0) > 0 && (
                <>
                  <span aria-hidden='true' className='text-border'>
                    /
                  </span>
                  <span>
                    {t('rainuo.pricing.vendorsChip', {
                      count: vendors?.length || 0,
                    })}
                  </span>
                </>
              )}
              {availableGroups.length > 0 && (
                <>
                  <span aria-hidden='true' className='text-border'>
                    /
                  </span>
                  <span>
                    {t('rainuo.pricing.groupsChip', {
                      count: availableGroups.length,
                    })}
                  </span>
                </>
              )}
            </div>
          </div>
          <SearchBar
            value={searchInput}
            onChange={setSearchInput}
            onClear={clearSearch}
            placeholder={t('Search model name, provider, endpoint, or tag...')}
            className='w-full shrink-0 lg:w-80 xl:w-96'
          />
        </header>

        {entitlement && entitlement.ordered_routes?.length > 0 && (
          <div className='bg-card mb-4 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs'>
            <span className='text-muted-foreground font-mono uppercase'>
              {t('Your Tier')}:
            </span>
            <Badge variant='secondary' className='font-medium'>
              {entitlement.user_group_name || entitlement.user_group_id}
            </Badge>
            <span className='text-muted-foreground font-mono'>
              {t('Default Route')}: {entitlement.default_route_group_id || 'default'}
            </span>
            <div className='flex flex-wrap items-center gap-1.5'>
              {entitlement.ordered_routes.map((route) => {
                const active = groupFilter === route.route_group_id
                const sources = formatEntitlementSources(t, route.sources)
                return (
                  <button
                    key={route.route_group_id}
                    type='button'
                    onClick={() =>
                      setGroupFilter(active ? FILTER_ALL : route.route_group_id)
                    }
                    className='border-border hover:bg-muted inline-flex items-center gap-1 rounded-md border px-2 py-0.5 transition-colors'
                    title={sources}
                  >
                    <span className='font-medium'>
                      {route.display_name || route.route_group_id}
                    </span>
                    <span className='text-muted-foreground tabular-nums'>
                      {route.effective_ratio ?? 1}x
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div className='grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]'>
          <PricingSidebar
            quotaTypeFilter={quotaTypeFilter}
            endpointTypeFilter={endpointTypeFilter}
            vendorFilter={vendorFilter}
            groupFilter={groupFilter}
            tagFilter={tagFilter}
            onQuotaTypeChange={setQuotaTypeFilter}
            onEndpointTypeChange={setEndpointTypeFilter}
            onVendorChange={setVendorFilter}
            onGroupChange={setGroupFilter}
            onTagChange={setTagFilter}
            vendors={vendors || []}
            groups={availableGroups}
            groupRatios={effectiveGroupRatio}
            accessibleGroups={accessibleGroups}
            tags={availableTags}
            models={models || []}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={clearFilters}
            className='hover-scrollbar sticky top-20 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto xl:block'
          />

          <main className='min-w-0 space-y-4'>
            <PricingToolbar
              filteredCount={filteredModels.length}
              totalCount={models?.length}
              sortBy={sortBy}
              onSortChange={setSortBy}
              tokenUnit={tokenUnit}
              onTokenUnitChange={setTokenUnit}
              showRechargePrice={showRechargePrice}
              onRechargePriceChange={setShowRechargePrice}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              quotaTypeFilter={quotaTypeFilter}
              endpointTypeFilter={endpointTypeFilter}
              vendorFilter={vendorFilter}
              groupFilter={groupFilter}
              tagFilter={tagFilter}
              onQuotaTypeChange={setQuotaTypeFilter}
              onEndpointTypeChange={setEndpointTypeFilter}
              onVendorChange={setVendorFilter}
              onGroupChange={setGroupFilter}
              onTagChange={setTagFilter}
              vendors={vendors || []}
              groups={availableGroups}
              groupRatios={effectiveGroupRatio}
              accessibleGroups={accessibleGroups}
              tags={availableTags}
              models={models || []}
              hasActiveFilters={hasActiveFilters}
              activeFilterCount={activeFilterCount}
              onClearFilters={clearFilters}
            />

            {renderPricingContent()}
          </main>
        </div>

        {selectedModel && (
          <ModelDetailsDrawer
            open={Boolean(selectedModel)}
            onOpenChange={(open) => {
              if (!open) setSelectedModelName(null)
            }}
            model={selectedModel}
            groupRatio={effectiveGroupRatio}
            usableGroup={usableGroup || {}}
            endpointMap={
              (endpointMap as Record<
                string,
                { path?: string; method?: string }
              >) || {}
            }
            autoGroups={autoGroups || []}
            priceRate={priceRate ?? 1}
            usdExchangeRate={usdExchangeRate ?? 1}
            tokenUnit={tokenUnit}
            showRechargePrice={showRechargePrice}
          />
        )}
      </PageTransition>
    </PublicLayout>
  )
}
