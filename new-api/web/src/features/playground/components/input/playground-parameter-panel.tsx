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
  ChevronDownIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { DocsLink } from '@/components/docs-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  ADVANCED_PLAYGROUND_PARAMETER_CONTROLS,
  getParameterControlValueText,
  getParameterRangeLabel,
  normalizeParameterNumberValue,
  PLAYGROUND_PARAMETER_CONTROLS,
  PLAYGROUND_PARAMETER_PANEL_SCROLL_CLASS,
  PRIMARY_PLAYGROUND_PARAMETER_CONTROLS,
  type PlaygroundParameterControl,
  type PlaygroundParameterKey,
} from '../../lib/parameters/playground-parameters'
import type { ParameterEnabled, PlaygroundConfig } from '../../types'

type PlaygroundParameterPanelProps = {
  config: PlaygroundConfig
  disabled?: boolean
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onParameterEnabledChange: (
    key: PlaygroundParameterKey,
    value: boolean
  ) => void
  onResetConfig?: () => void
  parameterEnabled: ParameterEnabled
}

type PlaygroundParameterContentProps = PlaygroundParameterPanelProps & {
  compact?: boolean
}

type PlaygroundParameterRowProps = {
  control: PlaygroundParameterControl
  disabled?: boolean
  enabled: boolean
  locale?: string
  onEnabledChange: (value: boolean) => void
  onValueChange: (value: number | null) => void
  value: number | null
}

function PlaygroundParameterRow(props: PlaygroundParameterRowProps) {
  const { t } = useTranslation()
  const controlId = `playground-${props.control.key}`
  const isUnsetSeed = props.control.key === 'seed' && props.value === null
  const valueText = isUnsetSeed
    ? t('Not set')
    : getParameterControlValueText(props.control.key, props.value, props.locale)
  const rangeText = getParameterRangeLabel(props.control, props.locale)
  const unitText = props.control.unitKey ? t(props.control.unitKey) : null

  return (
    <div
      className={cn(
        'border-border/70 bg-background/60 grid gap-2 rounded-lg border p-3 transition-opacity',
        (!props.enabled || props.disabled) && 'opacity-55'
      )}
    >
      <div className='flex items-start justify-between gap-3'>
        <div className='min-w-0 space-y-0.5'>
          <div className='flex min-w-0 items-center gap-2'>
            <Label className='block truncate leading-5' htmlFor={controlId}>
              {t(props.control.labelKey)}
            </Label>
            <Badge
              className='h-5 max-w-28 shrink-0 px-1.5 font-mono text-[11px] tabular-nums'
              variant='outline'
            >
              {valueText}
            </Badge>
          </div>
          <div className='text-muted-foreground flex items-center gap-1 text-[11px] leading-4 tabular-nums'>
            <span>{rangeText}</span>
            {unitText ? <span>{unitText}</span> : null}
          </div>
        </div>

        <Switch
          aria-label={t('Enable {{parameter}}', {
            parameter: t(props.control.labelKey),
          })}
          checked={props.enabled}
          disabled={props.disabled}
          onCheckedChange={props.onEnabledChange}
          size='sm'
        />
      </div>

      {props.control.valueType === 'slider' ? (
        <Slider
          className='py-1.5'
          disabled={props.disabled || !props.enabled}
          id={controlId}
          max={props.control.max}
          min={props.control.min}
          onValueChange={(nextValue) => {
            const firstValue = Array.isArray(nextValue)
              ? nextValue[0]
              : nextValue
            props.onValueChange(
              normalizeParameterNumberValue(props.control.key, firstValue)
            )
          }}
          step={props.control.step}
          value={[Number(props.value ?? props.control.min)]}
        />
      ) : (
        <Input
          disabled={props.disabled || !props.enabled}
          id={controlId}
          inputMode='numeric'
          max={props.control.max}
          min={props.control.min}
          onChange={(event) => {
            props.onValueChange(
              normalizeParameterNumberValue(
                props.control.key,
                event.target.value
              )
            )
          }}
          step={props.control.step}
          type='number'
          value={props.value ?? ''}
        />
      )}
    </div>
  )
}

function PlaygroundParameterHeaderActions(props: {
  disabled?: boolean
  onResetConfig?: () => void
}) {
  const { t } = useTranslation()

  if (!props.onResetConfig) {
    return null
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={t('Reset')}
            className='size-7 shrink-0'
            disabled={props.disabled}
            onClick={props.onResetConfig}
            size='icon-sm'
            type='button'
            variant='ghost'
          >
            <RotateCcwIcon aria-hidden='true' className='size-3.5' />
          </Button>
        }
      />
      <TooltipContent>
        <p>{t('Reset')}</p>
      </TooltipContent>
    </Tooltip>
  )
}

function PlaygroundParameterContent(props: PlaygroundParameterContentProps) {
  const { i18n, t } = useTranslation()
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const updateParameterConfig = (
    key: PlaygroundParameterKey,
    value: number | null
  ) => {
    if (key === 'seed') {
      props.onConfigChange('seed', value)
      return
    }

    props.onConfigChange(key, value ?? 0)
  }

  const advancedActiveCount = ADVANCED_PLAYGROUND_PARAMETER_CONTROLS.filter(
    (control) => props.parameterEnabled[control.key]
  ).length

  return (
    <div
      className={cn(
        'grid gap-2.5',
        PLAYGROUND_PARAMETER_PANEL_SCROLL_CLASS,
        props.compact ? 'px-4 pb-4' : 'p-1'
      )}
    >
      {PRIMARY_PLAYGROUND_PARAMETER_CONTROLS.map((control) => (
        <PlaygroundParameterRow
          control={control}
          disabled={props.disabled}
          enabled={props.parameterEnabled[control.key]}
          key={control.key}
          locale={locale}
          onEnabledChange={(checked) =>
            props.onParameterEnabledChange(control.key, checked)
          }
          onValueChange={(nextValue) =>
            updateParameterConfig(control.key, nextValue)
          }
          value={props.config[control.key]}
        />
      ))}

      <Collapsible onOpenChange={setIsAdvancedOpen} open={isAdvancedOpen}>
        <CollapsibleTrigger
          render={
            <Button
              className='text-muted-foreground hover:text-foreground h-8 w-full justify-between px-2 text-xs font-medium'
              size='sm'
              type='button'
              variant='ghost'
            />
          }
        >
          <span className='flex items-center gap-2'>
            <span>{t('Advanced')}</span>
            {advancedActiveCount > 0 ? (
              <Badge
                className='h-4 min-w-4 px-1 font-mono text-[10px] tabular-nums'
                variant='secondary'
              >
                {formatNumber(advancedActiveCount, locale)}
              </Badge>
            ) : null}
          </span>
          <ChevronDownIcon
            aria-hidden='true'
            className={cn(
              'size-3.5 transition-transform duration-150',
              isAdvancedOpen && 'rotate-180'
            )}
          />
        </CollapsibleTrigger>

        <CollapsibleContent className='grid gap-2.5 pt-2'>
          <div
            className={cn(
              'border-border/70 bg-background/60 flex items-center justify-between gap-3 rounded-lg border p-3 transition-opacity',
              props.disabled && 'opacity-55'
            )}
          >
            <Label
              className='block truncate leading-5'
              htmlFor='playground-stream'
            >
              {t('Streaming')}
            </Label>
            <Switch
              aria-label={t('Streaming')}
              checked={props.config.stream}
              disabled={props.disabled}
              id='playground-stream'
              onCheckedChange={(checked) =>
                props.onConfigChange('stream', checked)
              }
              size='sm'
            />
          </div>

          {ADVANCED_PLAYGROUND_PARAMETER_CONTROLS.map((control) => (
            <PlaygroundParameterRow
              control={control}
              disabled={props.disabled}
              enabled={props.parameterEnabled[control.key]}
              key={control.key}
              locale={locale}
              onEnabledChange={(checked) =>
                props.onParameterEnabledChange(control.key, checked)
              }
              onValueChange={(nextValue) =>
                updateParameterConfig(control.key, nextValue)
              }
              value={props.config[control.key]}
            />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

export function PlaygroundParameterPanel(props: PlaygroundParameterPanelProps) {
  const { i18n, t } = useTranslation()
  const isMobile = useIsMobile()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const activeCount = PLAYGROUND_PARAMETER_CONTROLS.filter(
    (control) => props.parameterEnabled[control.key]
  ).length

  const trigger = (
    <PromptInputButton
      aria-label={t('Parameters')}
      className='text-muted-foreground hover:text-foreground hover:bg-muted/70 relative font-medium'
      disabled={props.disabled}
      variant='ghost'
    >
      <SlidersHorizontalIcon size={16} />
      <span className='bg-primary text-primary-foreground absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] leading-none font-semibold tabular-nums'>
        {formatNumber(activeCount, locale)}
      </span>
    </PromptInputButton>
  )

  if (isMobile) {
    return (
      <Sheet>
        <Tooltip>
          <TooltipTrigger render={<SheetTrigger render={trigger} />} />
          <TooltipContent>
            <p>{t('Parameters')}</p>
          </TooltipContent>
        </Tooltip>
        <SheetContent
          className='max-h-[85vh] overflow-hidden rounded-t-xl'
          side='bottom'
        >
          <SheetHeader className='flex-row items-center justify-between gap-2 pr-8'>
            <div className='flex min-w-0 items-center gap-1.5'>
              <SheetTitle>{t('Parameter settings')}</SheetTitle>
              <DocsLink section='playground-chat' />
            </div>
            <PlaygroundParameterHeaderActions
              disabled={props.disabled}
              onResetConfig={props.onResetConfig}
            />
          </SheetHeader>
          <PlaygroundParameterContent
            compact
            config={props.config}
            disabled={props.disabled}
            onConfigChange={props.onConfigChange}
            onParameterEnabledChange={props.onParameterEnabledChange}
            onResetConfig={props.onResetConfig}
            parameterEnabled={props.parameterEnabled}
          />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={trigger} />} />
        <TooltipContent>
          <p>{t('Parameters')}</p>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align='start'
        className='w-[22rem] max-w-[calc(100vw-2rem)] gap-3 p-3'
        collisionPadding={8}
        side='top'
        sideOffset={8}
      >
        <div className='flex items-center justify-between gap-2 px-1'>
          <div className='flex min-w-0 items-center gap-1.5'>
            <div className='truncate text-sm font-semibold'>
              {t('Parameter settings')}
            </div>
            <DocsLink section='playground-chat' />
          </div>
          <PlaygroundParameterHeaderActions
            disabled={props.disabled}
            onResetConfig={props.onResetConfig}
          />
        </div>
        <PlaygroundParameterContent
          config={props.config}
          disabled={props.disabled}
          onConfigChange={props.onConfigChange}
          onParameterEnabledChange={props.onParameterEnabledChange}
          onResetConfig={props.onResetConfig}
          parameterEnabled={props.parameterEnabled}
        />
      </PopoverContent>
    </Popover>
  )
}
