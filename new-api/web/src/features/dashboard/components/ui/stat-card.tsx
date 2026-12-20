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
import type { LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'

import type { IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type StatCardTone = 'accent-1' | 'accent-2' | 'accent-3'
type StatCardSparklineVariant = 'bars' | 'line'
type StatCardDetailTone =
  | 'default'
  | 'muted'
  | 'success'
  | 'warning'
  | 'destructive'

export interface StatCardDetail {
  label: string
  value: string
  tone?: StatCardDetailTone
}

interface StatCardProps {
  title: string
  value: string | number
  description: string
  icon: LucideIcon
  indexTag?: string
  sparkline?: number[]
  sparklineVariant?: StatCardSparklineVariant
  details?: StatCardDetail[]
  tone?: StatCardTone
  loading?: boolean
  error?: boolean
  action?: ReactNode
  iconTone?: IconBadgeTone
  compactMobile?: boolean
  className?: string
}

const TONE_CLASSES: Record<StatCardTone, string> = {
  'accent-1': 'bg-[#d4a800] dark:bg-[var(--lyber-accent,#ffd700)]',
  'accent-2': 'bg-foreground/75',
  'accent-3': 'bg-muted-foreground/70',
}

const LINE_TONE_CLASSES: Record<StatCardTone, string> = {
  'accent-1': 'text-[#d4a800] dark:text-[var(--lyber-accent,#ffd700)]',
  'accent-2': 'text-foreground/75',
  'accent-3': 'text-muted-foreground',
}

const DETAIL_TONE_CLASSES: Record<StatCardDetailTone, string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
}

interface SparklineBucket {
  position: number
  height: number
}

function normalizeSparkline(values?: number[]): SparklineBucket[] {
  if (!values?.length) return []

  const sanitized = values.map((value) => Math.max(0, Number(value) || 0))
  const max = Math.max(...sanitized)
  if (max <= 0) {
    return sanitized.map((_, position) => ({ position, height: 0 }))
  }

  return sanitized.map((value, position) => ({
    position,
    height: Math.max(8, (value / max) * 100),
  }))
}

function buildLineSparkline(values?: number[]) {
  if (!values?.length) return null

  const sanitized = values.map((value) => Math.max(0, Number(value) || 0))
  const width = 160
  const height = 36
  const padding = 3
  const max = Math.max(...sanitized)
  const min = Math.min(...sanitized)
  const range = max - min

  const points = sanitized.map((value, index) => {
    const x =
      sanitized.length === 1
        ? width / 2
        : (index / (sanitized.length - 1)) * width
    let normalized = 0
    if (range > 0) {
      normalized = (value - min) / range
    } else if (max > 0) {
      normalized = 0.5
    }
    const y = height - padding - normalized * (height - padding * 2)

    return { x, y }
  })

  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ')
  const firstPoint = points.at(0)
  const lastPoint = points.at(-1)
  if (!firstPoint || !lastPoint) return null
  const areaPath = `${linePath} L ${lastPoint.x} ${height} L ${firstPoint.x} ${height} Z`

  return {
    areaPath,
    linePath,
  }
}

function LineSparkline(props: { values?: number[]; tone: StatCardTone }) {
  const rawGradientId = useId()
  const gradientId = `stat-card-line-${rawGradientId.replaceAll(':', '')}`
  const paths = buildLineSparkline(props.values)

  if (!paths) return <div className='h-8' aria-hidden='true' />

  return (
    <div
      className={cn(
        'relative h-8 overflow-hidden rounded-[2px]',
        LINE_TONE_CLASSES[props.tone]
      )}
      aria-hidden='true'
    >
      <svg
        viewBox='0 0 160 36'
        preserveAspectRatio='none'
        className='size-full'
      >
        <defs>
          <linearGradient id={gradientId} x1='0' x2='0' y1='0' y2='1'>
            <stop offset='0%' stopColor='currentColor' stopOpacity='0.22' />
            <stop offset='100%' stopColor='currentColor' stopOpacity='0' />
          </linearGradient>
        </defs>
        <path d={paths.areaPath} fill={`url(#${gradientId})`} />
        <path
          d={paths.linePath}
          fill='none'
          stroke='currentColor'
          strokeLinecap='square'
          strokeLinejoin='miter'
          strokeWidth='2'
          vectorEffect='non-scaling-stroke'
        />
      </svg>
    </div>
  )
}

function BarSparkline(props: { values?: number[]; tone: StatCardTone }) {
  const sparkline = normalizeSparkline(props.values)

  return (
    <div className='flex h-8 items-end gap-1' aria-hidden='true'>
      {sparkline.map((bucket) => (
        <span
          key={bucket.position}
          className={cn(
            'flex-1 rounded-t-[1px]',
            bucket.height <= 0 && 'opacity-20',
            TONE_CLASSES[props.tone]
          )}
          style={{ height: `${bucket.height}%` }}
        />
      ))}
    </div>
  )
}

function StatCardDetails(props: { details: StatCardDetail[] }) {
  return (
    <div className='grid grid-cols-2 gap-2'>
      {props.details.map((detail) => (
        <div
          key={detail.label}
          className='border-border bg-muted/40 rounded-[2px] border px-2.5 py-2'
        >
          <div className='text-muted-foreground truncate font-mono text-[10px] leading-none tracking-[0.08em] uppercase'>
            {detail.label}
          </div>
          <div
            className={cn(
              'mt-1.5 truncate font-mono text-xs font-semibold tabular-nums',
              DETAIL_TONE_CLASSES[detail.tone ?? 'default']
            )}
            title={detail.value}
          >
            {detail.value}
          </div>
        </div>
      ))}
    </div>
  )
}

export function StatCard(props: StatCardProps) {
  const Icon = props.icon
  const tone = props.tone ?? 'accent-3'
  const sparklineVariant = props.sparklineVariant ?? 'bars'
  let valueContent: ReactNode
  if (props.loading) {
    valueContent = (
      <div
        className={cn(
          'flex flex-col',
          props.compactMobile ? 'gap-1' : 'gap-1.5'
        )}
      >
        <Skeleton className='h-6 w-20 sm:h-7 sm:w-24' />
        <Skeleton
          className={cn(
            'h-3 w-16 sm:h-3.5 sm:w-20',
            props.compactMobile && 'hidden sm:block'
          )}
        />
      </div>
    )
  } else if (props.error) {
    valueContent = (
      <div className='flex flex-col gap-1.5'>
        <div className='font-display text-muted-foreground text-2xl font-bold tracking-[-0.025em] break-all tabular-nums sm:text-[1.7rem]'>
          --
        </div>
        {props.description ? (
          <span
            className={cn(
              'border-border bg-muted/50 text-muted-foreground inline-flex w-fit max-w-full truncate rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] uppercase',
              props.compactMobile && 'hidden sm:inline-flex'
            )}
          >
            {props.description}
          </span>
        ) : null}
      </div>
    )
  } else {
    valueContent = (
      <div className='flex flex-col gap-1.5'>
        <div className='font-display text-foreground text-2xl leading-none font-bold tracking-[-0.025em] break-all tabular-nums sm:text-[1.7rem]'>
          {props.value}
        </div>
        {props.description ? (
          <span
            className={cn(
              'border-border bg-muted/50 text-muted-foreground inline-flex w-fit max-w-full truncate rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] uppercase',
              props.compactMobile && 'hidden sm:inline-flex'
            )}
          >
            {props.description}
          </span>
        ) : null}
      </div>
    )
  }

  let visualization: ReactNode
  if (props.details?.length) {
    visualization = <StatCardDetails details={props.details} />
  } else if (sparklineVariant === 'line') {
    visualization = <LineSparkline values={props.sparkline} tone={tone} />
  } else {
    visualization = <BarSparkline values={props.sparkline} tone={tone} />
  }

  return (
    <div
      className={cn(
        'group flex flex-col justify-between sm:min-h-34 sm:gap-3',
        props.compactMobile ? 'gap-1.5' : 'gap-2',
        props.className
      )}
    >
      <div className='flex items-start justify-between gap-2'>
        <div className='text-muted-foreground flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-medium tracking-[0.1em] uppercase'>
          {props.indexTag ? (
            <span
              className='text-muted-foreground/70 shrink-0 tabular-nums'
              aria-hidden='true'
            >
              {props.indexTag}
            </span>
          ) : null}
          <Icon
            className={cn(
              'text-muted-foreground shrink-0',
              props.compactMobile ? 'size-3 sm:size-3.5' : 'size-3.5'
            )}
            aria-hidden='true'
          />
          <span className='line-clamp-1 leading-snug sm:line-clamp-2'>
            {props.title}
          </span>
        </div>
        {props.action && <div className='shrink-0'>{props.action}</div>}
      </div>

      {valueContent}

      <div className='hidden sm:block'>{visualization}</div>
    </div>
  )
}
