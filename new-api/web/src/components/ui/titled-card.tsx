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
import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './card'
import { IconBadge, type IconBadgeTone } from './icon-badge'

type TitledCardProps = {
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  children?: ReactNode
  disableHoverEffect?: boolean
  accentColor?: 'gold' | 'ink' | string
  className?: string
  headerClassName?: string
  contentClassName?: string
  iconClassName?: string
  iconTone?: IconBadgeTone
  titleClassName?: string
  descriptionClassName?: string
}

export function TitledCard({
  title,
  description,
  icon,
  action,
  children,
  disableHoverEffect,
  accentColor,
  className,
  headerClassName,
  contentClassName,
  iconClassName,
  iconTone,
  titleClassName,
  descriptionClassName,
}: TitledCardProps) {
  const showMarker = accentColor != null || title != null

  return (
    <Card
      data-card-hover={disableHoverEffect ? 'false' : undefined}
      className={cn(
        'border-border bg-card gap-0 overflow-hidden rounded-[2px] border py-0 ring-0',
        className
      )}
    >
      <CardHeader
        className={cn(
          'border-border bg-muted/20 border-b p-3 !pb-3 sm:px-5 sm:py-3.5 sm:!pb-3.5',
          headerClassName
        )}
      >
        <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
          <div className='flex min-w-0 items-center gap-3'>
            {icon != null && (
              <IconBadge
                size='title'
                tone={iconTone}
                className={cn('rounded-[2px]', iconClassName)}
              >
                {icon}
              </IconBadge>
            )}
            <div className='min-w-0'>
              <div className='flex items-center gap-2'>
                {showMarker && (
                  <span
                    aria-hidden='true'
                    className={cn(
                      'inline-block size-2 shrink-0 rounded-[1px]',
                      accentColor === 'ink'
                        ? 'bg-foreground'
                        : 'bg-[var(--lyber-accent,#ffd700)] ring-1 ring-[#0b0b0a]/20 dark:ring-transparent'
                    )}
                    style={
                      accentColor &&
                      accentColor !== 'gold' &&
                      accentColor !== 'ink'
                        ? { backgroundColor: accentColor }
                        : undefined
                    }
                  />
                )}
                <CardTitle
                  className={cn(
                    'font-mono text-[11px] font-semibold tracking-[0.1em] uppercase',
                    titleClassName
                  )}
                >
                  {title}
                </CardTitle>
              </div>
              {description != null && (
                <CardDescription
                  className={cn(
                    'mt-1 text-xs sm:text-sm',
                    descriptionClassName
                  )}
                >
                  {description}
                </CardDescription>
              )}
            </div>
          </div>
          {action != null && (
            <div className='w-full shrink-0 sm:w-auto'>{action}</div>
          )}
        </div>
      </CardHeader>
      <CardContent className={cn('p-3 sm:p-5', contentClassName)}>
        {children}
      </CardContent>
    </Card>
  )
}
