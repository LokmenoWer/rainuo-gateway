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
import { useTranslation } from 'react-i18next'

import {
  GroupRatioBadge,
  type GroupRatio,
} from '@/components/auto-group-visuals'
import { BadgeCell, TruncatedCell } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { useMediaQuery } from '@/hooks'
import { cn } from '@/lib/utils'

type ApiKeyGroupCellProps = {
  crossGroupRetry: boolean
  group: string
  ratio?: GroupRatio
  label?: string
  unavailable?: boolean
  shouldReduceMotion: boolean
}

export function ApiKeyGroupCell(props: ApiKeyGroupCellProps) {
  const { t } = useTranslation()
  const isMobile = useMediaQuery('(max-width: 640px)')

  const group = props.group?.trim() || ''
  if (props.unavailable) {
    return (
      <div
        className={cn(
          'flex min-w-0 flex-col gap-1',
          isMobile && 'bg-destructive/10 w-full rounded-md px-2 py-1.5'
        )}
      >
        <StatusBadge
          label={`${props.label || group} · ${t('Group unavailable')}`}
          variant='danger'
          copyable={false}
          className='max-w-full whitespace-normal text-left'
        />
        {isMobile ? (
          <span className='text-destructive text-[11px]'>
            {t('Group access revoked or archived — choose another group')}
          </span>
        ) : null}
      </div>
    )
  }
  if (group !== 'auto') {
    const ratio =
      group && typeof props.ratio === 'number' ? props.ratio : undefined
    return (
      <TruncatedCell
        className={isMobile ? 'w-full' : 'max-w-50'}
        tabIndex={0}
        tooltipContent={group || t('Smart Default')}
        tooltipClassName='break-all'
      >
        <span
          className={cn(
            'inline-flex max-w-full min-w-0 items-center gap-2',
            isMobile && 'w-full justify-between'
          )}
        >
          <GroupBadge
            group={props.label || group}
            ratio={ratio}
            ratioLabel={group ? undefined : t('Inherited')}
            type='text'
            className='px-0'
            containerClassName={cn('gap-2', isMobile && 'min-w-0 flex-1')}
          />
          {props.crossGroupRetry ? (
            <StatusBadge
              label={t('Retry')}
              variant='info'
              copyable={false}
              className='px-1.5 text-[11px]'
            />
          ) : null}
        </span>
      </TruncatedCell>
    )
  }

  return (
    <BadgeCell
      data-api-key-group-cell='auto'
      tabIndex={0}
      className={cn(
        'ml-0 gap-2 overflow-visible text-xs',
        isMobile ? 'w-full justify-between' : 'max-w-56'
      )}
    >
      <span className='inline-flex items-center gap-1.5'>
        <StatusBadge
          label={t('Cross-group')}
          variant='info'
          copyable={false}
          className='px-0'
        />
        {props.crossGroupRetry ? (
          <StatusBadge
            label={t('Retry')}
            variant='neutral'
            copyable={false}
            className='px-1.5 text-[11px]'
          />
        ) : null}
      </span>
      <GroupRatioBadge
        ratio={props.ratio}
        isAuto
        shouldReduceMotion={props.shouldReduceMotion}
      />
    </BadgeCell>
  )
}
