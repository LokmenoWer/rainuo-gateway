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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

interface AffiliatePaginationBarProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  disabled?: boolean
}

export function AffiliatePaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
}: AffiliatePaginationBarProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)

  return (
    <div className='border-border flex flex-col items-center justify-between gap-3 border-t pt-3 sm:flex-row'>
      <div className='text-muted-foreground font-mono text-xs tabular-nums'>
        {t('Showing {{start}}-{{end}} of {{total}}', {
          start: formatNumber(start, locale),
          end: formatNumber(end, locale),
          total: formatNumber(total, locale),
        })}
      </div>

      <div className='flex items-center gap-2'>
        <Select
          items={[
            { value: '10', label: t('10 / page') },
            { value: '20', label: t('20 / page') },
            { value: '50', label: t('50 / page') },
          ]}
          value={String(pageSize)}
          onValueChange={(value) => {
            if (value) {
              onPageSizeChange(Number.parseInt(value, 10))
            }
          }}
        >
          <SelectTrigger className='h-8 w-28 rounded-[2px] font-mono text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value='10'>{t('10 / page')}</SelectItem>
              <SelectItem value='20'>{t('20 / page')}</SelectItem>
              <SelectItem value='50'>{t('50 / page')}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='button'
          variant='outline'
          size='icon'
          className='size-8 rounded-[2px]'
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label={t('Previous page')}
        >
          <ChevronLeft className='size-4' aria-hidden='true' />
        </Button>

        <span className='text-muted-foreground min-w-12 text-center font-mono text-xs tabular-nums'>
          {page} / {totalPages}
        </span>

        <Button
          type='button'
          variant='outline'
          size='icon'
          className='size-8 rounded-[2px]'
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label={t('Next page')}
        >
          <ChevronRight className='size-4' aria-hidden='true' />
        </Button>
      </div>
    </div>
  )
}
