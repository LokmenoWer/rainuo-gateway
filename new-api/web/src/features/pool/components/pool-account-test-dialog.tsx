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
import { useMutation, useQuery } from '@tanstack/react-query'
import { Loader2, Sparkles } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Label } from '@/components/ui/label'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { executePoolAccountAction, getPoolAccountModels } from '../api'
import { pickDefaultPoolTestModel } from '../lib/account-state'
import type { PoolAccount, PoolAccountActionResult } from '../types'

type ModelComboboxItem = {
  value: string
  label: string
  isCustom?: boolean
}

type PoolAccountTestDialogProps = {
  account: PoolAccount
  open: boolean
  instanceKey?: string
  onOpenChange: (open: boolean) => void
  onTested?: () => void
}

export function PoolAccountTestDialog(props: PoolAccountTestDialogProps) {
  const { t } = useTranslation()
  const [modelDraft, setModelDraft] = useState<string | null>(null)
  const [comboboxOpen, setComboboxOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [testResult, setTestResult] = useState<PoolAccountActionResult | null>(
    null
  )
  const comboboxAnchor = useComboboxAnchor()

  const resolvedInstanceKey = props.account.instance_key || props.instanceKey

  const modelsQuery = useQuery({
    queryKey: [
      'pool',
      'account-models',
      resolvedInstanceKey ?? '',
      props.account.id,
    ],
    queryFn: async () => {
      const res = await getPoolAccountModels(props.account.id, {
        instance_key: resolvedInstanceKey,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to load available models'))
      }
      return res.data ?? []
    },
    enabled: props.open,
    retry: false,
    staleTime: 30_000,
    meta: { errorToast: false },
  })

  const models = modelsQuery.data ?? []
  const defaultModelId = pickDefaultPoolTestModel(
    models,
    props.account.platform
  )
  const selectedModelId = modelDraft ?? defaultModelId

  const presetOptions: ModelComboboxItem[] = models.map((model) => {
    const hasDistinctLabel =
      Boolean(model.display_name) && model.display_name !== model.id
    return {
      value: model.id,
      label: hasDistinctLabel
        ? `${model.display_name} (${model.id})`
        : model.id,
    }
  })

  const trimmedSelected = selectedModelId.trim()
  const optionsWithSelected: ModelComboboxItem[] =
    trimmedSelected !== '' &&
    !presetOptions.some((item) => item.value === trimmedSelected)
      ? [
          { value: trimmedSelected, label: trimmedSelected, isCustom: true },
          ...presetOptions,
        ]
      : presetOptions

  const trimmedSearch = search.trim()
  const hasExactSearchMatch =
    trimmedSearch === '' ||
    optionsWithSelected.some(
      (item) =>
        item.value.toLowerCase() === trimmedSearch.toLowerCase() ||
        item.label.toLowerCase() === trimmedSearch.toLowerCase()
    )
  const comboboxItems: ModelComboboxItem[] = hasExactSearchMatch
    ? optionsWithSelected
    : [
        ...optionsWithSelected,
        { value: trimmedSearch, label: trimmedSearch, isCustom: true },
      ]

  const selectedOption =
    optionsWithSelected.find((item) => item.value === trimmedSelected) ?? null
  const displayedValue = selectedOption?.label ?? trimmedSelected

  const resolveEffectiveModelId = () =>
    (comboboxOpen && trimmedSearch !== ''
      ? trimmedSearch
      : selectedModelId
    ).trim()

  const testMutation = useMutation({
    mutationFn: async () => {
      const trimmedModel = resolveEffectiveModelId()
      if (comboboxOpen && trimmedSearch !== '') {
        setModelDraft(trimmedSearch)
        setComboboxOpen(false)
      }
      const res = await executePoolAccountAction(props.account.id, 'test', {
        model_id: trimmedModel || undefined,
        instance_key: resolvedInstanceKey,
      })
      if (!res.success) {
        throw createServerError(res, t('Account test failed'))
      }
      return res.data
    },
    onSuccess: (data) => {
      setTestResult(data ?? null)
      if (data && !data.success) {
        toast.error(data.message || t('Account test failed'))
      } else {
        const detail = data?.output
          ? `${data.model ? `[${data.model}] ` : ''}${data.output.slice(0, 80)}`
          : data?.message || t('Connectivity verified')
        toast.success(
          t('Account {{name}} test passed: {{detail}}', {
            name: props.account.name,
            detail,
          })
        )
      }
      props.onTested?.()
    },
    onError: (error) => {
      const message =
        error instanceof Error ? error.message : t('Account test failed')
      setTestResult({
        action: 'test',
        account_id: props.account.id,
        instance_key: resolvedInstanceKey,
        success: false,
        model: resolveEffectiveModelId() || undefined,
        message,
      })
      handleServerError(error, t('Account test failed'))
    },
  })

  let helperText = t(
    'Select a supported model for this account or type any custom model ID.'
  )
  if (modelsQuery.isLoading) {
    helperText = t('Loading available models...')
  } else if (modelsQuery.isError) {
    helperText = t(
      'Failed to load model list; you can still enter a model ID manually.'
    )
  } else if (models.length === 0) {
    helperText = t('No preset models returned; enter a model ID manually.')
  }

  let inputPlaceholder = t('Select or enter model ID')
  if (modelsQuery.isLoading) {
    inputPlaceholder = t('Loading available models...')
  } else if (comboboxOpen && displayedValue !== '') {
    inputPlaceholder = displayedValue
  }

  let submitLabel = t('Start Test')
  if (testMutation.isPending) {
    submitLabel = t('Testing...')
  } else if (testResult != null) {
    submitLabel = t('Retest')
  }

  let resultText = ''
  if (testResult != null) {
    resultText = testResult.success
      ? testResult.output || testResult.message || ''
      : testResult.message || testResult.output || ''
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      contentClassName='sm:max-w-lg'
      title={t('Test Account')}
      description={`${props.account.name} (${props.account.platform} / ${props.account.type})`}
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          <Button
            type='button'
            disabled={testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Sparkles className='size-3.5' />
            )}
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='space-y-1.5'>
          <Label htmlFor='pool-account-test-model'>{t('Test Model')}</Label>
          <Combobox<ModelComboboxItem>
            items={comboboxItems}
            value={selectedOption}
            disabled={testMutation.isPending}
            open={comboboxOpen && !testMutation.isPending}
            autoHighlight
            inputValue={comboboxOpen ? search : displayedValue}
            onInputValueChange={(value, details) => {
              if (details.reason === 'input-change') setSearch(value)
            }}
            onOpenChange={(nextOpen, details) => {
              if (
                !nextOpen &&
                search.trim() !== '' &&
                details.reason !== 'escape-key' &&
                details.reason !== 'item-press'
              ) {
                setModelDraft(search.trim())
              }
              setComboboxOpen(nextOpen)
              if (details.reason !== 'input-change') setSearch('')
            }}
            onValueChange={(option) => {
              if (option) setModelDraft(option.value)
            }}
            filter={(option, query) => {
              const term = query.trim().toLowerCase()
              if (!term) return true
              return (
                option.label.toLowerCase().includes(term) ||
                option.value.toLowerCase().includes(term)
              )
            }}
            isItemEqualToValue={(item, value) => item.value === value.value}
          >
            <div ref={comboboxAnchor} className='w-full min-w-0'>
              <ComboboxInput
                id='pool-account-test-model'
                disabled={testMutation.isPending}
                placeholder={inputPlaceholder}
                triggerAriaLabel={t('Test Model')}
                className='w-full'
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  if (
                    e.key === 'Enter' &&
                    !comboboxOpen &&
                    !testMutation.isPending
                  ) {
                    e.preventDefault()
                    testMutation.mutate()
                  }
                }}
              />
            </div>
            <ComboboxContent anchor={comboboxAnchor}>
              <ComboboxEmpty>{t('No results found')}</ComboboxEmpty>
              <ComboboxList>
                {(option: ModelComboboxItem) => (
                  <ComboboxItem key={option.value} value={option}>
                    <span className='min-w-0 break-words'>
                      {option.label}
                      {option.isCustom && (
                        <span className='text-muted-foreground block text-xs'>
                          {t('Use custom model ID')}
                        </span>
                      )}
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <p
            className={cn(
              'text-xs',
              modelsQuery.isError
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-muted-foreground'
            )}
          >
            {helperText}
          </p>
        </div>

        {testResult != null && (
          <div
            className={cn(
              'space-y-2 rounded-lg border p-3',
              testResult.success
                ? 'border-border bg-muted/30'
                : 'border-destructive/40 bg-destructive/5'
            )}
          >
            <div className='flex items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <StatusBadge
                  label={
                    testResult.success ? t('Test Passed') : t('Test Failed')
                  }
                  variant={testResult.success ? 'success' : 'danger'}
                  copyable={false}
                />
                {Boolean(testResult.model) && (
                  <span className='bg-background text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[11px]'>
                    {testResult.model}
                  </span>
                )}
              </div>
              {resultText !== '' && (
                <CopyButton
                  size='sm'
                  variant='ghost'
                  value={resultText}
                  tooltip={t('Copy')}
                />
              )}
            </div>
            <pre className='max-h-48 overflow-auto font-mono text-xs break-words whitespace-pre-wrap'>
              {resultText || t('Connectivity verified')}
            </pre>
          </div>
        )}
      </div>
    </Dialog>
  )
}
