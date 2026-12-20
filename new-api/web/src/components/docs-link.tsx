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
import { Link, useRouter } from '@tanstack/react-router'
import { CircleHelp } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type DocsSectionId =
  | 'overview'
  | 'models'
  | 'keys'
  | 'usage-logs'
  | 'wallet'
  | 'account-security'
  | 'playground-chat'
  | 'referral-agent'

interface DocsLinkProps {
  section: DocsSectionId
  label?: string
  className?: string
}

export function DocsLink(props: DocsLinkProps) {
  const { t } = useTranslation()
  const router = useRouter({ warn: false }) as object | undefined
  const resolvedLabel = props.label ?? t('View documentation')
  const linkClassName = cn(
    'text-muted-foreground/75 hover:text-foreground focus-visible:ring-ring inline-flex size-5 shrink-0 items-center justify-center rounded-sm align-middle transition-colors focus-visible:ring-2 focus-visible:outline-none',
    props.className
  )

  const linkElement = router ? (
    <Link
      to='/docs'
      hash={props.section}
      aria-label={resolvedLabel}
      className={linkClassName}
    />
  ) : (
    <a
      href={`/docs#${props.section}`}
      aria-label={resolvedLabel}
      className={linkClassName}
    />
  )

  return (
    <TooltipProvider delay={200}>
      <Tooltip>
        <TooltipTrigger render={linkElement}>
          <CircleHelp className='size-3.5' aria-hidden='true' />
        </TooltipTrigger>
        <TooltipContent>{resolvedLabel}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
