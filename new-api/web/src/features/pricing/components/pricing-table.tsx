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
import type {
  PaginationState,
  Row,
  VisibilityState,
} from '@tanstack/react-table'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  DataTableRow,
  DataTableView,
  useDataTable,
} from '@/components/data-table'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

import { DEFAULT_PRICING_PAGE_SIZE, DEFAULT_TOKEN_UNIT } from '../constants'
import type { PricingModel, TokenUnit } from '../types'
import { usePricingColumns } from './pricing-columns'

export interface PricingTableProps {
  models: PricingModel[]
  isLoading?: boolean
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  onModelClick?: (modelName: string) => void
}

export function PricingTable(props: PricingTableProps) {
  const { t } = useTranslation()
  const [showMoreColumns, setShowMoreColumns] = useState(false)
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: DEFAULT_PRICING_PAGE_SIZE,
  })

  const columns = usePricingColumns({
    tokenUnit: props.tokenUnit ?? DEFAULT_TOKEN_UNIT,
    priceRate: props.priceRate ?? 1,
    usdExchangeRate: props.usdExchangeRate ?? 1,
    showRechargePrice: props.showRechargePrice ?? false,
    selectedGroup: props.selectedGroup,
  })

  const columnVisibility = useMemo<VisibilityState>(
    () => ({
      tags: showMoreColumns,
      supported_endpoint_types: showMoreColumns,
      enable_groups: showMoreColumns,
    }),
    [showMoreColumns]
  )

  const { table } = useDataTable({
    data: props.models,
    columns,
    pageCount: Math.ceil(props.models.length / pagination.pageSize),
    pagination,
    onPaginationChange: setPagination,
    columnVisibility,
    columnVisibilityStorageKey: false,
    manualPagination: false,
    withFilteredRowModel: false,
    withSortedRowModel: false,
    withFacetedRowModel: false,
  })

  const onModelClick = props.onModelClick
  const handleRowClick = useCallback(
    (model: PricingModel) => {
      onModelClick?.(model.model_name)
    },
    [onModelClick]
  )

  return (
    <div className='space-y-3'>
      <div className='flex items-center justify-end'>
        <Label
          htmlFor='pricing-table-more-columns'
          className='text-muted-foreground flex cursor-pointer items-center gap-2 text-xs font-normal whitespace-nowrap'
        >
          <Switch
            id='pricing-table-more-columns'
            size='sm'
            checked={showMoreColumns}
            onCheckedChange={setShowMoreColumns}
          />
          <span>{t('More columns')}</span>
        </Label>
      </div>

      <DataTableView
        table={table}
        isLoading={props.isLoading ?? false}
        emptyTitle={t('No Models Found')}
        emptyDescription={t('No models match your current filters.')}
        skeletonKeyPrefix='pricing-skeleton'
        applyHeaderSize
        getColumnClassName={(_columnId, kind) =>
          kind === 'header'
            ? 'text-muted-foreground text-xs font-medium whitespace-nowrap'
            : undefined
        }
        renderRow={(row: Row<PricingModel>) => (
          <DataTableRow
            key={row.id}
            row={row}
            className='hover:bg-muted/40 cursor-pointer transition-colors'
            onClick={() => handleRowClick(row.original)}
          />
        )}
      />

      {!(props.isLoading ?? false) && props.models.length > 0 && (
        <DataTablePagination table={table} />
      )}
    </div>
  )
}
