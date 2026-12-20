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
import { DEFAULT_LOGO } from '@/lib/constants'
import { cn } from '@/lib/utils'

export interface RainuoMarkProps {
  src?: string
  alt?: string
  className?: string
}

/**
 * Returns true when the configured logo URL points to a custom admin-uploaded
 * image rather than the built-in default mark.
 */
function isCustomLogoSource(src?: string): boolean {
  return Boolean(src) && src !== DEFAULT_LOGO && src !== '/logo.svg'
}

/**
 * Renders the monochrome geometric Rainuo developer mark using `currentColor`,
 * falling back to an `<img>` when the administrator configures a custom logo URL.
 */
export function RainuoMark(props: RainuoMarkProps) {
  if (isCustomLogoSource(props.src)) {
    return (
      <img
        src={props.src}
        alt={props.alt ?? 'Rainuo'}
        className={cn('size-full rounded-md object-contain', props.className)}
      />
    )
  }

  return (
    <svg
      viewBox='0 0 24 24'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
      role={props.alt ? 'img' : undefined}
      aria-label={props.alt}
      aria-hidden={props.alt ? undefined : 'true'}
      className={cn('size-full shrink-0 select-none', props.className)}
    >
      <rect
        x='2.5'
        y='2.5'
        width='19'
        height='19'
        rx='4.5'
        stroke='currentColor'
        strokeWidth='1.75'
      />
      <path
        d='M8.5 16.5V7.5H13C14.6569 7.5 16 8.84315 16 10.5C16 12.1569 14.6569 13.5 13 13.5H8.5'
        stroke='currentColor'
        strokeWidth='1.75'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M12.5 13.5L15.75 16.5'
        stroke='currentColor'
        strokeWidth='1.75'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <circle cx='17' cy='7' r='1.25' fill='currentColor' />
    </svg>
  )
}
