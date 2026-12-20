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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

interface TablePaginationProps {
  page: number
  pageSize: number
  total: number
  isFetching?: boolean
  onPageChange: (page: number) => void
}

export function TablePagination({
  page,
  pageSize,
  total,
  isFetching = false,
  onPageChange,
}: TablePaginationProps) {
  const { t } = useTranslation()
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1
  const end = Math.min(total, page * pageSize)

  return (
    <div className='border-border flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5 text-xs'>
      <div className='text-muted-foreground font-mono tabular-nums'>
        {total === 0
          ? t('0 records')
          : t('Showing {{start}}–{{end}} of {{total}}', {
              start,
              end,
              total,
            })}
      </div>
      <div className='flex items-center gap-2'>
        <span className='text-muted-foreground font-mono tabular-nums'>
          {t('Page {{page}} of {{totalPages}}', { page, totalPages })}
        </span>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-7 rounded-[2px] px-2'
          disabled={page <= 1 || isFetching}
          onClick={() => onPageChange(page - 1)}
          aria-label={t('Previous page')}
        >
          <ChevronLeft className='size-3.5' aria-hidden='true' />
          {t('Prev')}
        </Button>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-7 rounded-[2px] px-2'
          disabled={page >= totalPages || isFetching}
          onClick={() => onPageChange(page + 1)}
          aria-label={t('Next page')}
        >
          {t('Next')}
          <ChevronRight className='size-3.5' aria-hidden='true' />
        </Button>
      </div>
    </div>
  )
}
