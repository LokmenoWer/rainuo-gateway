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

import { RainuoMark } from './rainuo-mark'

interface HeaderLogoProps {
  src: string
  alt?: string
  loading: boolean
  logoLoaded: boolean
  className?: string
}

/**
 * Logo component for header with loading state
 * Shows vector RainuoMark by default, or custom image once loaded
 */
export function HeaderLogo(props: HeaderLogoProps) {
  const alt = props.alt ?? 'Rainuo'
  const isCustomLogo =
    Boolean(props.src) &&
    props.src !== DEFAULT_LOGO &&
    props.src !== '/logo.svg'

  if (!isCustomLogo) {
    return (
      <RainuoMark
        alt={alt}
        className={cn(
          'size-6 rounded-lg transition-opacity duration-200',
          props.loading ? 'opacity-0' : 'opacity-100',
          props.className
        )}
      />
    )
  }

  return (
    <img
      src={props.src}
      alt={alt}
      className={cn(
        'h-6 w-6 rounded-lg transition-opacity duration-200',
        !props.loading && props.logoLoaded ? 'opacity-100' : 'opacity-0',
        props.className
      )}
    />
  )
}
