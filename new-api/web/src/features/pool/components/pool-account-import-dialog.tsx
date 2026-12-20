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
/* eslint-disable react-refresh/only-export-components */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  FileJson,
  FolderOpen,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { importPoolAccounts } from '../api'
import type {
  PoolChannel,
  PoolGroup,
  PoolImportResult,
  PoolInstanceStatus,
} from '../types'

const MAX_IMPORT_ENTRIES = 500

export type CPAAuthInspection = {
  totalCount: number
  codexCount: number
  nonCodexCount: number
  invalidCount: number
}

type SelectedAuthFile = {
  id: string
  name: string
  content: string
}

export type PoolAccountImportDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceKey?: string
  channels?: PoolChannel[]
  groups?: PoolGroup[]
  instances?: PoolInstanceStatus[]
  onImported?: () => void
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function hasNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

function stripBomAndTrim(value: string): string {
  return value.replace(/^\uFEFF/, '').trim()
}

function classifyCPAEntry(entry: unknown): 'codex' | 'nonCodex' | 'invalid' {
  if (!isPlainObject(entry)) return 'invalid'

  if (entry.type != null && typeof entry.type !== 'string') {
    return 'invalid'
  }
  const rawType =
    typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : ''
  if (rawType !== '' && rawType !== 'codex') {
    return 'nonCodex'
  }

  const tokens = isPlainObject(entry.tokens) ? entry.tokens : null
  const hasToken =
    hasNonEmptyString(entry.access_token) ||
    hasNonEmptyString(entry.refresh_token) ||
    (tokens != null &&
      (hasNonEmptyString(tokens.access_token) ||
        hasNonEmptyString(tokens.refresh_token)))

  return hasToken ? 'codex' : 'invalid'
}

function isValidJsonOrJsonlText(raw: string): boolean {
  const trimmed = stripBomAndTrim(raw)
  if (trimmed === '') return false

  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isPlainObject(parsed) || Array.isArray(parsed)
  } catch {
    if (!trimmed.includes('\n')) return false
    let validLineCount = 0
    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = stripBomAndTrim(rawLine)
      if (line === '') continue
      try {
        const parsedLine: unknown = JSON.parse(line)
        if (isPlainObject(parsedLine)) {
          validLineCount += 1
        }
      } catch {
        // Ignore individual malformed lines if other lines are valid JSONL.
      }
    }
    return validLineCount > 0
  }
}

export function inspectCPAAuthInputs(contents: string[]): CPAAuthInspection {
  let codexCount = 0
  let nonCodexCount = 0
  let invalidCount = 0

  const record = (kind: 'codex' | 'nonCodex' | 'invalid') => {
    if (kind === 'codex') codexCount += 1
    else if (kind === 'nonCodex') nonCodexCount += 1
    else invalidCount += 1
  }

  for (const raw of contents) {
    const trimmed = stripBomAndTrim(raw)
    if (trimmed === '') continue

    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          record(classifyCPAEntry(item))
        }
      } else {
        record(classifyCPAEntry(parsed))
      }
    } catch {
      if (trimmed.includes('\n')) {
        for (const rawLine of trimmed.split(/\r?\n/)) {
          const line = stripBomAndTrim(rawLine)
          if (line === '') continue
          try {
            const parsedLine: unknown = JSON.parse(line)
            record(classifyCPAEntry(parsedLine))
          } catch {
            invalidCount += 1
          }
        }
      } else {
        invalidCount += 1
      }
    }
  }

  return {
    totalCount: codexCount + nonCodexCount + invalidCount,
    codexCount,
    nonCodexCount,
    invalidCount,
  }
}

function pickDefaultImportChannelId(
  channels: PoolChannel[],
  groups: PoolGroup[]
): string {
  if (channels.length === 0) return ''
  const groupById = new Map(groups.map((group) => [group.id, group]))

  const preferredOpenAI = channels.find((channel) => {
    if (!channel.sub2api_group_id) return false
    const group = groupById.get(channel.sub2api_group_id)
    return (
      group != null &&
      group.platform.toLowerCase() === 'openai' &&
      group.name !== 'mock-pool'
    )
  })
  if (preferredOpenAI) return String(preferredOpenAI.id)

  const anyOpenAI = channels.find((channel) => {
    if (!channel.sub2api_group_id) return false
    const group = groupById.get(channel.sub2api_group_id)
    return group != null && group.platform.toLowerCase() === 'openai'
  })
  if (anyOpenAI) return String(anyOpenAI.id)

  const nameOpenAI = channels.find((channel) =>
    channel.name.toLowerCase().includes('openai')
  )
  if (nameOpenAI) return String(nameOpenAI.id)

  return String(channels[0].id)
}

export function PoolAccountImportDialog(props: PoolAccountImportDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const nextFileIdRef = useRef(0)

  const [isDragActive, setIsDragActive] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState<SelectedAuthFile[]>([])
  const [pasteText, setPasteText] = useState('')
  const [updateExisting, setUpdateExisting] = useState(true)
  const [instanceDraft, setInstanceDraft] = useState<string | null>(null)
  const [channelDraft, setChannelDraft] = useState<string | null>(null)
  const [importResult, setImportResult] = useState<PoolImportResult | null>(
    null
  )

  const configuredInstances = (props.instances ?? []).filter(
    (inst) => inst.configured
  )
  const hasMultipleInstances = configuredInstances.length > 1

  let effectiveInstanceKey =
    props.instanceKey || props.instances?.[0]?.instance_key || ''
  if (hasMultipleInstances) {
    if (
      instanceDraft != null &&
      configuredInstances.some((inst) => inst.instance_key === instanceDraft)
    ) {
      effectiveInstanceKey = instanceDraft
    } else if (
      props.instanceKey &&
      configuredInstances.some(
        (inst) => inst.instance_key === props.instanceKey
      )
    ) {
      effectiveInstanceKey = props.instanceKey
    } else {
      effectiveInstanceKey = configuredInstances[0].instance_key
    }
  }

  const activeInstance = hasMultipleInstances
    ? configuredInstances.find(
        (inst) => inst.instance_key === effectiveInstanceKey
      )
    : props.instances?.[0]

  const availableChannels = hasMultipleInstances
    ? (activeInstance?.channels ?? [])
    : (props.channels ?? activeInstance?.channels ?? [])
  const availableGroups = hasMultipleInstances
    ? (activeInstance?.groups ?? [])
    : (props.groups ?? activeInstance?.groups ?? [])

  const groupById = new Map(availableGroups.map((group) => [group.id, group]))
  const defaultChannelId = pickDefaultImportChannelId(
    availableChannels,
    availableGroups
  )

  let effectiveChannelId = defaultChannelId
  if (channelDraft !== null) {
    if (channelDraft === '') {
      effectiveChannelId = ''
    } else if (
      availableChannels.some((channel) => String(channel.id) === channelDraft)
    ) {
      effectiveChannelId = channelDraft
    }
  }

  const contents = [
    ...selectedFiles.map((file) => file.content),
    ...(pasteText.trim() !== '' ? [pasteText] : []),
  ]
  const inspection = inspectCPAAuthInputs(contents)
  const isTooManyEntries = inspection.totalCount > MAX_IMPORT_ENTRIES
  const hasImportableEntries =
    inspection.codexCount + inspection.nonCodexCount > 0

  const resetFormState = () => {
    setIsDragActive(false)
    setSelectedFiles([])
    setPasteText('')
    setUpdateExisting(true)
    setInstanceDraft(null)
    setChannelDraft(null)
    setImportResult(null)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetFormState()
    }
    props.onOpenChange(nextOpen)
  }

  const processFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const nextFiles: SelectedAuthFile[] = []

    for (const file of fileList) {
      let text: string
      try {
        text = await file.text()
      } catch {
        toast.error(t('Failed to read file {{name}}', { name: file.name }))
        continue
      }

      if (!isValidJsonOrJsonlText(text)) {
        toast.error(
          t('Invalid JSON or JSONL file: {{name}}', { name: file.name })
        )
        continue
      }

      nextFileIdRef.current += 1
      nextFiles.push({
        id: `${nextFileIdRef.current}:${file.name}`,
        name: file.name,
        content: text,
      })
    }

    if (nextFiles.length > 0) {
      setSelectedFiles((prev) => [...prev, ...nextFiles])
      setImportResult(null)
    }
  }

  const importMutation = useMutation({
    mutationFn: async () => {
      const selectedChannel = availableChannels.find(
        (channel) => String(channel.id) === effectiveChannelId
      )
      const resolvedInstanceKey =
        effectiveInstanceKey || selectedChannel?.instance_key || undefined
      const resolvedChannelId =
        effectiveChannelId !== '' ? Number(effectiveChannelId) : undefined

      const res = await importPoolAccounts({
        instance_key: resolvedInstanceKey,
        channel_id: resolvedChannelId,
        contents,
        update_existing: updateExisting,
      })
      if (!res.success || res.data == null) {
        throw createServerError(res, t('Failed to import pool accounts'))
      }
      return res.data
    },
    onSuccess: async (result) => {
      setImportResult(result)
      await queryClient.invalidateQueries({ queryKey: ['pool', 'status'] })
      props.onImported?.()

      const summaryMessage = t(
        'Imported {{created}} created, {{updated}} updated, {{skipped}} skipped, {{failed}} failed',
        {
          created: result.created,
          updated: result.updated,
          skipped: result.skipped,
          failed: result.failed,
        }
      )
      if (result.failed > 0) {
        toast.warning(summaryMessage)
      } else {
        toast.success(summaryMessage)
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to import pool accounts'))
    },
  })

  const errorDetails =
    importResult != null && (importResult.errors?.length ?? 0) > 0
      ? (importResult.errors ?? []).map((item) => ({
          key: `err-${item.index}-${item.name ?? ''}`,
          index: item.index,
          name: item.name,
          message: item.message,
        }))
      : (importResult?.items ?? [])
          .filter((item) => item.action === 'failed')
          .map((item) => ({
            key: `failed-${item.index}-${item.name ?? item.email ?? ''}`,
            index: item.index,
            name: item.name || item.email,
            message: item.message || t('Failed'),
          }))

  const warningDetails = (importResult?.warnings ?? []).map((item) => ({
    key: `warn-${item.index}-${item.name ?? ''}`,
    index: item.index,
    name: item.name,
    message: item.message,
  }))

  const skippedDetails = (importResult?.items ?? [])
    .filter((item) => item.action === 'skipped')
    .map((item) => ({
      key: `skip-${item.index}-${item.name ?? item.email ?? ''}`,
      index: item.index,
      name: item.name || item.email,
      message: item.message || t('Skipped'),
    }))

  const isSubmitDisabled =
    importMutation.isPending || !hasImportableEntries || isTooManyEntries

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      contentClassName='sm:max-w-2xl'
      title={t('Import Pool Accounts')}
      description={t(
        'Import CPA Codex OAuth accounts into Sub2API. Upload JSON files or paste JSON, JSON array, or JSONL.'
      )}
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => handleOpenChange(false)}
          >
            {t('Close')}
          </Button>
          <Button
            type='button'
            disabled={isSubmitDisabled}
            onClick={() => importMutation.mutate()}
          >
            {importMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <Upload className='size-4' aria-hidden='true' />
            )}
            {importMutation.isPending ? t('Importing...') : t('Start Import')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        {(hasMultipleInstances || availableChannels.length > 0) && (
          <div className='grid gap-3 sm:grid-cols-2'>
            {hasMultipleInstances && (
              <div className='space-y-1.5'>
                <Label htmlFor='pool-import-instance'>{t('Instance')}</Label>
                <NativeSelect
                  id='pool-import-instance'
                  className='w-full'
                  value={effectiveInstanceKey}
                  disabled={importMutation.isPending}
                  onChange={(event) => {
                    setInstanceDraft(event.target.value)
                    setChannelDraft(null)
                    setImportResult(null)
                  }}
                >
                  {configuredInstances.map((inst) => (
                    <NativeSelectOption
                      key={inst.instance_key}
                      value={inst.instance_key}
                    >
                      {inst.admin_url || inst.gateway_url || inst.instance_key}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            )}

            {availableChannels.length > 0 && (
              <div className='space-y-1.5'>
                <Label htmlFor='pool-import-channel'>
                  {t('Target Channel')}
                </Label>
                <NativeSelect
                  id='pool-import-channel'
                  className='w-full'
                  value={effectiveChannelId}
                  disabled={importMutation.isPending}
                  onChange={(event) => {
                    setChannelDraft(event.target.value)
                    setImportResult(null)
                  }}
                >
                  <NativeSelectOption value=''>
                    {t('Instance default')}
                  </NativeSelectOption>
                  {availableChannels.map((channel) => {
                    const group = channel.sub2api_group_id
                      ? groupById.get(channel.sub2api_group_id)
                      : undefined
                    const label = group
                      ? `${channel.name} (${group.name})`
                      : channel.name
                    return (
                      <NativeSelectOption
                        key={channel.id}
                        value={String(channel.id)}
                      >
                        {label}
                      </NativeSelectOption>
                    )
                  })}
                </NativeSelect>
              </div>
            )}
          </div>
        )}

        <div
          className={cn(
            'flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center transition-colors',
            isDragActive ? 'border-primary bg-primary/5' : 'bg-muted/20'
          )}
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragActive(true)
          }}
          onDragLeave={() => setIsDragActive(false)}
          onDrop={(event) => {
            event.preventDefault()
            setIsDragActive(false)
            void processFiles(event.dataTransfer.files)
          }}
        >
          {selectedFiles.length > 0 ? (
            <FileJson
              aria-hidden='true'
              className='text-muted-foreground size-5'
            />
          ) : (
            <Upload
              aria-hidden='true'
              className='text-muted-foreground size-5'
            />
          )}
          <div className='space-y-0.5'>
            <p className='text-sm font-medium'>
              {t('Drop CPA JSON files here')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Supports single JSON object, JSON array, or JSONL (.json). Up to 500 entries per import.'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={importMutation.isPending}
            onClick={() => inputRef.current?.click()}
          >
            <FolderOpen className='size-4' aria-hidden='true' />
            {t('Choose files')}
          </Button>
          <label className='sr-only' htmlFor='pool-cpa-import-files'>
            {t('CPA JSON files')}
          </label>
          <input
            ref={inputRef}
            id='pool-cpa-import-files'
            type='file'
            accept='.json,application/json'
            multiple
            className='sr-only'
            onChange={(event) => {
              void processFiles(event.target.files)
              event.target.value = ''
            }}
          />
        </div>

        {selectedFiles.length > 0 && (
          <div className='space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-xs font-medium'>
                {t('Selected files ({{count}})', {
                  count: selectedFiles.length,
                })}
              </span>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                disabled={importMutation.isPending}
                onClick={() => {
                  setSelectedFiles([])
                  setImportResult(null)
                }}
              >
                <Trash2 className='size-3' aria-hidden='true' />
                {t('Clear')}
              </Button>
            </div>
            <div className='flex flex-wrap gap-1.5'>
              {selectedFiles.map((file) => (
                <Badge key={file.id} variant='secondary' className='gap-1 pr-1'>
                  <span className='max-w-[200px] truncate font-mono text-[11px]'>
                    {file.name}
                  </span>
                  <button
                    type='button'
                    aria-label={t('Remove {{name}}', { name: file.name })}
                    className='hover:text-foreground text-muted-foreground rounded p-0.5'
                    disabled={importMutation.isPending}
                    onClick={() => {
                      setSelectedFiles((prev) =>
                        prev.filter((item) => item.id !== file.id)
                      )
                      setImportResult(null)
                    }}
                  >
                    <X className='size-3' aria-hidden='true' />
                  </button>
                </Badge>
              ))}
            </div>
          </div>
        )}

        <div className='space-y-1.5'>
          <Label htmlFor='pool-cpa-import-paste'>
            {t('Paste CPA JSON or JSONL')}
          </Label>
          <Textarea
            id='pool-cpa-import-paste'
            rows={5}
            className='font-mono text-xs'
            disabled={importMutation.isPending}
            placeholder={t(
              'Paste CPA Codex auth JSON object, array, or JSONL lines...'
            )}
            value={pasteText}
            onChange={(event) => {
              setPasteText(event.target.value)
              setImportResult(null)
            }}
          />
        </div>

        <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5'>
          <span className='text-muted-foreground text-xs font-medium'>
            {t('Pre-check')}
          </span>
          <div className='flex flex-wrap items-center gap-2'>
            <StatusBadge
              label={t('Codex: {{count}}', { count: inspection.codexCount })}
              variant={inspection.codexCount > 0 ? 'success' : 'neutral'}
              size='sm'
              copyable={false}
            />
            <StatusBadge
              label={t('Non-Codex (skipped): {{count}}', {
                count: inspection.nonCodexCount,
              })}
              variant={inspection.nonCodexCount > 0 ? 'warning' : 'neutral'}
              size='sm'
              copyable={false}
            />
            <StatusBadge
              label={t('Invalid: {{count}}', {
                count: inspection.invalidCount,
              })}
              variant={inspection.invalidCount > 0 ? 'danger' : 'neutral'}
              size='sm'
              copyable={false}
            />
          </div>
        </div>

        {isTooManyEntries && (
          <Alert variant='destructive'>
            <AlertTriangle aria-hidden='true' />
            <AlertDescription>
              {t('Maximum {{max}} entries per import (currently {{count}}).', {
                max: MAX_IMPORT_ENTRIES,
                count: inspection.totalCount,
              })}
            </AlertDescription>
          </Alert>
        )}

        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
          <div className='space-y-0.5'>
            <Label htmlFor='pool-import-update-existing'>
              {t('Update existing accounts')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Overwrite tokens when an account with the same name or email already exists.'
              )}
            </p>
          </div>
          <Switch
            id='pool-import-update-existing'
            checked={updateExisting}
            disabled={importMutation.isPending}
            onCheckedChange={(checked) => setUpdateExisting(checked)}
          />
        </div>

        {importResult != null && (
          <div className='bg-muted/30 space-y-3 rounded-lg border p-3'>
            <div className='text-sm font-medium'>{t('Import Result')}</div>
            <div className='flex flex-wrap items-center gap-2'>
              <StatusBadge
                label={t('Created: {{count}}', { count: importResult.created })}
                variant={importResult.created > 0 ? 'success' : 'neutral'}
                size='sm'
                copyable={false}
              />
              <StatusBadge
                label={t('Updated: {{count}}', { count: importResult.updated })}
                variant={importResult.updated > 0 ? 'info' : 'neutral'}
                size='sm'
                copyable={false}
              />
              <StatusBadge
                label={t('Skipped: {{count}}', { count: importResult.skipped })}
                variant={importResult.skipped > 0 ? 'warning' : 'neutral'}
                size='sm'
                copyable={false}
              />
              <StatusBadge
                label={t('Failed: {{count}}', { count: importResult.failed })}
                variant={importResult.failed > 0 ? 'danger' : 'neutral'}
                size='sm'
                copyable={false}
              />
            </div>

            {errorDetails.length > 0 && (
              <div className='space-y-1'>
                <div className='text-destructive text-xs font-medium'>
                  {t('Errors')}
                </div>
                <ul className='text-destructive max-h-32 space-y-1 overflow-y-auto text-xs'>
                  {errorDetails.map((item) => (
                    <li key={item.key} className='break-words'>
                      #{item.index}
                      {item.name ? ` (${item.name})` : ''}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {warningDetails.length > 0 && (
              <div className='space-y-1'>
                <div className='text-xs font-medium text-amber-600 dark:text-amber-400'>
                  {t('Warnings')}
                </div>
                <ul className='max-h-32 space-y-1 overflow-y-auto text-xs text-amber-700 dark:text-amber-300'>
                  {warningDetails.map((item) => (
                    <li key={item.key} className='break-words'>
                      #{item.index}
                      {item.name ? ` (${item.name})` : ''}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {skippedDetails.length > 0 && (
              <div className='space-y-1'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Skipped items')}
                </div>
                <ul className='text-muted-foreground max-h-32 space-y-1 overflow-y-auto text-xs'>
                  {skippedDetails.map((item) => (
                    <li key={item.key} className='break-words'>
                      #{item.index}
                      {item.name ? ` (${item.name})` : ''}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
