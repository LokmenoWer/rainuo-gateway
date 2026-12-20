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
import {
  BarChartIcon,
  CodeSquareIcon,
  GraduationCapIcon,
  MessageSquarePlusIcon,
  NotepadTextIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

type PlaygroundEmptyStateProps = {
  disabled?: boolean
  onSelectPrompt: (prompt: string) => void
}

const starterPrompts = [
  { icon: BarChartIcon, text: 'Analyze data' },
  { icon: NotepadTextIcon, text: 'Summarize text' },
  { icon: CodeSquareIcon, text: 'Code' },
  { icon: GraduationCapIcon, text: 'Get advice' },
]

export function PlaygroundEmptyState(props: PlaygroundEmptyStateProps) {
  const { t } = useTranslation()

  return (
    <Empty className='min-h-[min(520px,calc(100svh-18rem))] gap-5 px-1 py-8 md:py-12'>
      <EmptyHeader className='max-w-2xl gap-4'>
        <EmptyMedia
          className='bg-muted/50 text-muted-foreground mb-0 size-11 rounded-xl border'
          variant='icon'
        >
          <MessageSquarePlusIcon aria-hidden='true' className='size-5' />
        </EmptyMedia>

        <EmptyTitle className='text-xl font-semibold tracking-tight md:text-2xl'>
          {t('Start a playground chat')}
        </EmptyTitle>
      </EmptyHeader>

      <EmptyContent className='max-w-2xl'>
        <div className='grid w-full gap-2 sm:grid-cols-2'>
          {starterPrompts.map(({ icon: Icon, text }) => {
            const prompt = t(text)

            return (
              <Button
                className='h-auto min-h-11 justify-start gap-2 px-3 py-2.5 text-left whitespace-normal'
                disabled={props.disabled}
                key={text}
                onClick={() => props.onSelectPrompt(prompt)}
                type='button'
                variant='outline'
              >
                <Icon
                  aria-hidden='true'
                  className='text-muted-foreground size-4 shrink-0'
                />
                <span>{prompt}</span>
              </Button>
            )
          })}
        </div>
      </EmptyContent>
    </Empty>
  )
}
