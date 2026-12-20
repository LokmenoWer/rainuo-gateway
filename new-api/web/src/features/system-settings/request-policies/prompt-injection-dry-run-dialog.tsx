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
import { useMutation } from '@tanstack/react-query'
import { Play, RotateCcw } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { resolveLocalizedText } from '@/lib/localized-text'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  dryRunRequestPlugin,
  type DryRunRecord,
  type DryRunRecordChange,
  type DryRunRequestPluginResult,
  type RequestPluginInstance,
} from './api'

type ProtocolFormat = 'openai' | 'openai_responses' | 'claude' | 'gemini'

const PROTOCOL_DEFAULTS: Record<
  ProtocolFormat,
  { path: string; model: string; body: Record<string, unknown> }
> = {
  openai: {
    path: '/v1/chat/completions',
    model: 'gpt-4o',
    body: {
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'Hello!' }],
    },
  },
  openai_responses: {
    path: '/v1/responses',
    model: 'gpt-4o',
    body: {
      model: 'gpt-4o',
      input: [{ role: 'user', content: 'Hello!' }],
    },
  },
  claude: {
    path: '/v1/messages',
    model: 'claude-3-7-sonnet-20250219',
    body: {
      model: 'claude-3-7-sonnet-20250219',
      max_tokens: 1024,
      messages: [{ role: 'user', content: 'Hello!' }],
    },
  },
  gemini: {
    path: '/v1beta/models/gemini-2.5-flash:generateContent',
    model: 'gemini-2.5-flash',
    body: {
      contents: [{ role: 'user', parts: [{ text: 'Hello!' }] }],
    },
  },
}

function buildSampleBody(
  sampleBody: Record<string, unknown>,
  targetModel: string
): Record<string, unknown> {
  if (!Object.hasOwn(sampleBody, 'model')) {
    return sampleBody
  }
  return {
    ...sampleBody,
    model: targetModel,
  }
}

function asProtocolFormat(value: string | null): ProtocolFormat {
  if (
    value === 'openai' ||
    value === 'openai_responses' ||
    value === 'claude' ||
    value === 'gemini'
  ) {
    return value
  }
  return 'openai'
}

function formatPatchValue(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function formatRecordChange(change: DryRunRecordChange): string {
  const target = change.from ? `${change.from} -> ${change.path}` : change.path
  const base = `${change.op} ${target}`
  let suffix = ''
  if (change.value !== undefined) {
    suffix = `: ${formatPatchValue(change.value)}`
  } else if (change.type) {
    const lengthPart =
      typeof change.length === 'number' ? `, ${change.length}` : ''
    suffix = ` (${change.type}${lengthPart})`
  }
  return change.overridden
    ? `${base}${suffix} [overridden]`
    : `${base}${suffix}`
}

interface PromptInjectionDryRunDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instance: RequestPluginInstance | null
}

export function PromptInjectionDryRunDialog(
  props: PromptInjectionDryRunDialogProps
) {
  const { t, i18n } = useTranslation()
  const baseId = useId()

  const [format, setFormat] = useState<ProtocolFormat>('openai')
  const [model, setModel] = useState(PROTOCOL_DEFAULTS.openai.model)
  const [group, setGroup] = useState('default')
  const [channelIdText, setChannelIdText] = useState('')
  const [payloadText, setPayloadText] = useState(() =>
    JSON.stringify(PROTOCOL_DEFAULTS.openai.body, null, 2)
  )
  const [parseError, setParseError] = useState<string | null>(null)
  const [result, setResult] = useState<DryRunRequestPluginResult | null>(null)

  const dryRunMutation = useMutation({
    mutationFn: dryRunRequestPlugin,
    meta: { errorToast: false },
    onSuccess: (data) => {
      setResult(data ?? null)
    },
  })

  useEffect(() => {
    if (!props.open) return
    const defaultGroup = props.instance?.groups?.[0] || 'default'
    const defaultModel =
      props.instance?.models?.[0] || PROTOCOL_DEFAULTS.openai.model
    setFormat('openai')
    setModel(defaultModel)
    setGroup(defaultGroup)
    setChannelIdText('')
    setPayloadText(
      JSON.stringify(
        buildSampleBody(PROTOCOL_DEFAULTS.openai.body, defaultModel),
        null,
        2
      )
    )
    setParseError(null)
    setResult(null)
    dryRunMutation.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, props.instance])

  const formatItems = useMemo(
    () => [
      { value: 'openai', label: t('OpenAI Chat Completions') },
      { value: 'openai_responses', label: t('OpenAI Responses') },
      { value: 'claude', label: t('Claude Messages') },
      { value: 'gemini', label: t('Google Gemini') },
    ],
    [t]
  )

  const handleFormatChange = (value: string | null) => {
    const nextFormat = asProtocolFormat(value)
    const prevModel =
      props.instance?.models?.[0] || PROTOCOL_DEFAULTS[format].model
    const nextModel =
      props.instance?.models?.[0] || PROTOCOL_DEFAULTS[nextFormat].model
    const prevDefault = JSON.stringify(
      buildSampleBody(PROTOCOL_DEFAULTS[format].body, prevModel),
      null,
      2
    )
    const nextDefault = buildSampleBody(
      PROTOCOL_DEFAULTS[nextFormat].body,
      nextModel
    )
    if (payloadText.trim() === prevDefault.trim()) {
      setPayloadText(JSON.stringify(nextDefault, null, 2))
    }
    if (model.trim() === prevModel) {
      setModel(nextModel)
    }
    setFormat(nextFormat)
  }

  const handleResetSample = () => {
    const sample = PROTOCOL_DEFAULTS[format]
    const defaultGroup = props.instance?.groups?.[0] || 'default'
    const defaultModel = props.instance?.models?.[0] || sample.model
    setModel(defaultModel)
    setGroup(defaultGroup)
    setPayloadText(
      JSON.stringify(buildSampleBody(sample.body, defaultModel), null, 2)
    )
    setParseError(null)
  }

  const handleRun = async () => {
    const trimmedModel = model.trim()
    if (!trimmedModel) {
      setParseError(
        t('A dry run needs a format, a model and a JSON object body')
      )
      return
    }

    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(payloadText)
      if (
        !parsedBody ||
        typeof parsedBody !== 'object' ||
        Array.isArray(parsedBody)
      ) {
        setParseError(
          t('A dry run needs a format, a model and a JSON object body')
        )
        return
      }
      setParseError(null)
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : t('Invalid JSON request payload')
      )
      return
    }

    const parsedChannelId = Number(channelIdText.trim())
    const channelId =
      channelIdText.trim() &&
      Number.isInteger(parsedChannelId) &&
      parsedChannelId > 0
        ? parsedChannelId
        : undefined

    try {
      await dryRunMutation.mutateAsync({
        format,
        path: PROTOCOL_DEFAULTS[format].path,
        model: trimmedModel,
        group: group.trim() || undefined,
        channel_id: channelId,
        body: parsedBody,
        instance: props.instance ?? undefined,
      })
    } catch {
      // Displayed inline via dryRunMutation.isError without firing a duplicate toast.
    }
  }

  const formattedResultBody = useMemo(() => {
    if (!result) return ''
    try {
      return JSON.stringify(result.body, null, 2)
    } catch {
      return String(result.body ?? '')
    }
  }, [result])

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        props.instance?.name
          ? t('Dry-run policy: {{name}}', { name: props.instance.name })
          : t('Dry-run prompt injection')
      }
      description={t(
        'Test how this policy patches request payloads across protocols without forwarding to an upstream channel.'
      )}
      contentClassName='sm:max-w-3xl'
      bodyClassName='max-h-[75vh] space-y-4 overflow-y-auto pr-1'
      footer={
        <div className='flex w-full justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          <Button
            type='button'
            onClick={() => void handleRun()}
            disabled={dryRunMutation.isPending}
          >
            <Play className='mr-1.5 size-4' aria-hidden='true' />
            {dryRunMutation.isPending ? t('Running...') : t('Run dry-run')}
          </Button>
        </div>
      }
    >
      <div className='grid gap-4 sm:grid-cols-4'>
        <div className='space-y-1.5 sm:col-span-2'>
          <Label htmlFor={`${baseId}-format`}>{t('Protocol format')}</Label>
          <Select
            items={formatItems}
            value={format}
            onValueChange={handleFormatChange}
          >
            <SelectTrigger id={`${baseId}-format`} className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {formatItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-model`}>{t('Model')}</Label>
          <Input
            id={`${baseId}-model`}
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder='gpt-4o'
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-group`}>{t('Group')}</Label>
          <Input
            id={`${baseId}-group`}
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            placeholder='default'
          />
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-4'>
        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-channel-id`}>
            {t('Channel ID (optional)')}
          </Label>
          <Input
            id={`${baseId}-channel-id`}
            value={channelIdText}
            onChange={(event) => setChannelIdText(event.target.value)}
            placeholder={t('e.g. 1')}
          />
        </div>
      </div>

      <div className='space-y-2'>
        <div className='flex items-center justify-between gap-2'>
          <Label htmlFor={`${baseId}-payload`}>
            {t('Sample request JSON')}
          </Label>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={handleResetSample}
          >
            <RotateCcw className='mr-1.5 size-3.5' aria-hidden='true' />
            {t('Reset sample')}
          </Button>
        </div>
        <Textarea
          id={`${baseId}-payload`}
          rows={7}
          className='font-mono text-xs'
          value={payloadText}
          onChange={(event) => setPayloadText(event.target.value)}
        />
        {parseError && (
          <Alert variant='destructive'>
            <AlertDescription>{parseError}</AlertDescription>
          </Alert>
        )}
      </div>

      {dryRunMutation.isError && (
        <Alert variant='destructive'>
          <AlertTitle>{t('Dry-run failed')}</AlertTitle>
          <AlertDescription>
            {getServerErrorMessage(
              dryRunMutation.error,
              t('Unable to execute dry-run request')
            )}
          </AlertDescription>
        </Alert>
      )}

      {result && (
        <div className='space-y-4 rounded-lg border p-4'>
          {result.rejected && (
            <Alert variant='destructive'>
              <AlertTitle>
                {t('Rejected ({{code}})', { code: result.rejected.code })}
              </AlertTitle>
              <AlertDescription>{result.rejected.message}</AlertDescription>
            </Alert>
          )}

          {result.failed && (
            <Alert variant='destructive'>
              <AlertTitle>{t('Execution error')}</AlertTitle>
              <AlertDescription>{result.failed.error}</AlertDescription>
            </Alert>
          )}

          <div className='space-y-2'>
            <h4 className='text-sm font-medium'>{t('Execution steps')}</h4>
            {(result.steps ?? []).length === 0 ? (
              <p className='text-muted-foreground text-xs'>
                {t('No matching steps ran for this request context.')}
              </p>
            ) : (
              <div className='space-y-2'>
                {(result.steps ?? []).map((step) => {
                  const effectCount =
                    typeof step.effects === 'number' ? step.effects : 0
                  const errorText = step.error || step.error_class
                  return (
                    <div
                      key={`${step.instance}-${step.stage ?? ''}-${step.action ?? ''}-${step.rule ?? ''}-${step.duration_ms ?? ''}`}
                      className='bg-muted/40 space-y-1.5 rounded-md border p-2.5 text-xs'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <span className='font-medium'>
                            {step.name || step.instance}
                          </span>
                          {step.stage && (
                            <Badge variant='outline'>{step.stage}</Badge>
                          )}
                          {step.action && (
                            <Badge variant='outline'>{step.action}</Badge>
                          )}
                          {step.rule && (
                            <Badge variant='secondary'>{step.rule}</Badge>
                          )}
                          {effectCount > 0 && (
                            <Badge variant='secondary'>
                              {t('{{count}} effects', { count: effectCount })}
                            </Badge>
                          )}
                        </div>
                        {typeof step.duration_ms === 'number' && (
                          <span className='text-muted-foreground'>
                            {step.duration_ms} ms
                          </span>
                        )}
                      </div>
                      {step.findings && step.findings.length > 0 && (
                        <div className='flex flex-wrap gap-1'>
                          {step.findings.map((finding) => (
                            <Badge
                              key={`${finding.rule}-${finding.category ?? ''}-${finding.count}`}
                              variant='secondary'
                            >
                              {`${finding.category || finding.rule} (${finding.count})`}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {errorText && (
                        <p className='text-destructive'>{errorText}</p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {result.record && result.record.length > 0 && (
            <div className='space-y-2'>
              <h4 className='text-sm font-medium'>{t('Audit record')}</h4>
              <div className='space-y-1.5'>
                {result.record.map((entry: DryRunRecord) => {
                  const displayName =
                    resolveLocalizedText(entry.name, i18n.language) ||
                    entry.plugin ||
                    t('Policy')
                  const displayNotice = resolveLocalizedText(
                    entry.notice,
                    i18n.language
                  )
                  const changeSummary = (entry.changes ?? [])
                    .map(formatRecordChange)
                    .join('|')
                  return (
                    <div
                      key={`${entry.plugin ?? 'rec'}-${entry.stage ?? ''}-${displayName}-${displayNotice}-${changeSummary}-${entry.truncated ?? 0}`}
                      className='flex flex-wrap items-center gap-1.5 text-xs'
                    >
                      <span className='font-medium'>{displayName}</span>
                      {entry.stage && (
                        <Badge variant='outline'>{entry.stage}</Badge>
                      )}
                      {entry.unchecked && (
                        <Badge variant='secondary'>{t('Unchecked')}</Badge>
                      )}
                      {entry.rejected?.code && (
                        <Badge variant='destructive'>
                          {entry.rejected.code}
                        </Badge>
                      )}
                      {entry.changes?.map((change) => {
                        const formatted = formatRecordChange(change)
                        return (
                          <Badge key={formatted} variant='outline'>
                            {formatted}
                          </Badge>
                        )
                      })}
                      {(entry.more_changes ?? 0) > 0 && (
                        <Badge variant='secondary'>+{entry.more_changes}</Badge>
                      )}
                      {entry.headers?.set && entry.headers.set.length > 0 && (
                        <Badge variant='outline'>
                          {`${t('Headers')}: ${entry.headers.set.join(', ')}`}
                        </Badge>
                      )}
                      {entry.headers?.remove &&
                        entry.headers.remove.length > 0 && (
                          <Badge variant='outline'>
                            {`${t('Removed headers')}: ${entry.headers.remove.join(', ')}`}
                          </Badge>
                        )}
                      {entry.findings?.map((finding) => (
                        <Badge
                          key={`${finding.category ?? 'finding'}-${finding.count}`}
                          variant='secondary'
                        >
                          {finding.category
                            ? `${finding.category}: ${finding.count}`
                            : String(finding.count)}
                        </Badge>
                      ))}
                      {(entry.masked ?? 0) > 0 && (
                        <Badge variant='secondary'>
                          {t('Masked ({{count}})', { count: entry.masked })}
                        </Badge>
                      )}
                      {(entry.truncated ?? 0) > 0 && (
                        <Badge variant='secondary'>
                          {t('Truncated ({{count}})', {
                            count: entry.truncated,
                          })}
                        </Badge>
                      )}
                      {displayNotice && (
                        <span className='text-muted-foreground'>
                          {displayNotice}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className='space-y-2'>
            <div className='flex items-center justify-between gap-2'>
              <h4 className='text-sm font-medium'>
                {t('Patched request payload')}
              </h4>
              <CopyButton value={formattedResultBody} />
            </div>
            <pre className='bg-muted max-h-64 overflow-auto rounded-md p-3 font-mono text-xs'>
              {formattedResultBody}
            </pre>
          </div>
        </div>
      )}
    </Dialog>
  )
}
