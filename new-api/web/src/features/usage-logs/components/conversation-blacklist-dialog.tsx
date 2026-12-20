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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ban, Eye, Loader2, ShieldAlert } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  blacklistContextRecord,
  createConversationBlacklist,
  updateConversationBlacklist,
} from '../api'
import type {
  ContextRecord,
  ConversationBlacklist,
  ConversationBlacklistScope,
} from '../data/schema'
import {
  BLACKLIST_STATUS,
  BLACKLIST_TTL_PRESETS,
  formatBlacklistTokenDisplay,
  formatBlacklistUserDisplay,
  getBlacklistContextCount,
  getBlacklistMatchTypeBadgeConfig,
  getBlacklistScopeBadgeConfig,
  getBlacklistSourceBadgeConfig,
  getBlacklistStatusBadgeConfig,
  MAX_BLACKLIST_TTL_SECONDS,
  truncateIdentifier,
} from '../lib/conversation-blacklist'
import { formatPreviewSnippet } from '../lib/raw-context-parser'
import { formatTokenSummary } from './raw-context-detail-dialog'

export type ConversationBlacklistDialogMode = 'create' | 'from-context' | 'edit'

type TtlPresetKey =
  | 'keep'
  | 'permanent'
  | '1h'
  | '24h'
  | '7d'
  | '30d'
  | 'custom'

export interface ConversationBlacklistDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: ConversationBlacklistDialogMode
  contextRecord?: ContextRecord | null
  entry?: ConversationBlacklist | null
  onSuccess?: (entry?: ConversationBlacklist) => void
  onViewContext?: (entry: ConversationBlacklist) => void
}

function isRequestJsonObject(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return false
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return (
      Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed)
    )
  } catch {
    return false
  }
}

function resolveTtlSeconds(
  preset: TtlPresetKey,
  customSecondsRaw: string
): { ttlSeconds?: number; errorKey?: string } {
  if (preset === 'keep') {
    return {}
  }
  if (preset === 'custom') {
    const parsed = Number.parseInt(customSecondsRaw.trim(), 10)
    if (
      !Number.isSafeInteger(parsed) ||
      parsed <= 0 ||
      parsed > MAX_BLACKLIST_TTL_SECONDS
    ) {
      return {
        errorKey:
          'Custom TTL must be an integer between 1 and 31,536,000 seconds',
      }
    }
    return { ttlSeconds: parsed }
  }
  const matched = BLACKLIST_TTL_PRESETS.find((item) => item.key === preset)
  return { ttlSeconds: matched ? matched.seconds : 0 }
}

function formatContextUserLabel(record: ContextRecord): string {
  if (record.username) {
    return record.user_id > 0
      ? `${record.username} (#${record.user_id})`
      : record.username
  }
  return record.user_id > 0 ? `#${record.user_id}` : '-'
}

function formatContextPreview(previewText: string): string {
  const parts = formatPreviewSnippet(previewText)
  if (parts.singleSnippet) return parts.singleSnippet
  const segments: string[] = []
  if (parts.userSnippet) segments.push(`U: ${parts.userSnippet}`)
  if (parts.replySnippet) segments.push(`A: ${parts.replySnippet}`)
  return segments.join(' | ') || '-'
}

export function ConversationBlacklistDialog(
  props: ConversationBlacklistDialogProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const [scope, setScope] = useState<ConversationBlacklistScope>('global')
  const [userIdInput, setUserIdInput] = useState('')
  const [tokenIdInput, setTokenIdInput] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [sampleInput, setSampleInput] = useState('')
  const [relayFormat, setRelayFormat] = useState('auto')
  const [modelName, setModelName] = useState('')
  const [ttlPreset, setTtlPreset] = useState<TtlPresetKey>('permanent')
  const [customTtlSeconds, setCustomTtlSeconds] = useState('3600')
  const [reason, setReason] = useState('')
  const [customMessage, setCustomMessage] = useState('')
  const [markViolation, setMarkViolation] = useState(true)
  const [editStatus, setEditStatus] = useState<1 | 2>(BLACKLIST_STATUS.ACTIVE)
  const [validationError, setValidationError] = useState<string | null>(null)

  const contextRecordId = props.contextRecord?.id ?? 0
  const entryId = props.entry?.id ?? 0

  useEffect(() => {
    if (!props.open) return
    setValidationError(null)
    if (props.mode === 'from-context' && props.contextRecord) {
      const rec = props.contextRecord
      let defaultScope: ConversationBlacklistScope = 'global'
      if (rec.user_id > 0) {
        defaultScope = 'user'
      } else if (rec.token_id > 0) {
        defaultScope = 'token'
      }
      setScope(defaultScope)
      setUserIdInput(rec.user_id > 0 ? String(rec.user_id) : '')
      setTokenIdInput(rec.token_id > 0 ? String(rec.token_id) : '')
      setSessionId(rec.session_id || '')
      setSampleInput('')
      setRelayFormat(rec.relay_format || 'auto')
      setModelName(rec.model_name || '')
      setTtlPreset('permanent')
      setCustomTtlSeconds('3600')
      setReason(rec.review_note || '')
      setCustomMessage('')
      setMarkViolation(true)
      return
    }

    if (props.mode === 'edit' && props.entry) {
      const entry = props.entry
      setScope(entry.scope)
      setTtlPreset('keep')
      setCustomTtlSeconds('3600')
      setReason(entry.reason || '')
      setCustomMessage(entry.custom_message || '')
      setEditStatus(
        entry.status === BLACKLIST_STATUS.REVOKED
          ? BLACKLIST_STATUS.REVOKED
          : BLACKLIST_STATUS.ACTIVE
      )
      return
    }

    setScope('global')
    setUserIdInput('')
    setTokenIdInput('')
    setSessionId('')
    setSampleInput('')
    setRelayFormat('auto')
    setModelName('')
    setTtlPreset('permanent')
    setCustomTtlSeconds('3600')
    setReason('')
    setCustomMessage('')
    setMarkViolation(true)
    setEditStatus(BLACKLIST_STATUS.ACTIVE)
  }, [
    props.open,
    props.mode,
    contextRecordId,
    entryId,
    props.contextRecord,
    props.entry,
  ])

  const invalidateBlacklistQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['conversation-blacklists'] }),
      queryClient.invalidateQueries({ queryKey: ['conversation-blacklist'] }),
      queryClient.invalidateQueries({
        queryKey: ['conversation-blacklist-contexts'],
      }),
      queryClient.invalidateQueries({
        queryKey: ['usage-log-context-records'],
      }),
      queryClient.invalidateQueries({
        queryKey: ['usage-log-context-record-detail'],
      }),
      queryClient.invalidateQueries({ queryKey: ['log-raw-context'] }),
    ])
  }

  const createMutation = useMutation({
    mutationFn: async () => {
      const ttlResult = resolveTtlSeconds(ttlPreset, customTtlSeconds)
      if (ttlResult.errorKey) {
        throw new Error(t(ttlResult.errorKey))
      }
      const trimmedSession = sessionId.trim()
      const trimmedSample = sampleInput.trim()
      const isJsonBody = isRequestJsonObject(trimmedSample)
      const parsedUserId = Number.parseInt(userIdInput.trim(), 10)
      const parsedTokenId = Number.parseInt(tokenIdInput.trim(), 10)

      const res = await createConversationBlacklist({
        scope,
        user_id:
          Number.isSafeInteger(parsedUserId) && parsedUserId > 0
            ? parsedUserId
            : undefined,
        token_id:
          Number.isSafeInteger(parsedTokenId) && parsedTokenId > 0
            ? parsedTokenId
            : undefined,
        session_id: trimmedSession || undefined,
        sample_text: trimmedSample && !isJsonBody ? trimmedSample : undefined,
        request_body: trimmedSample && isJsonBody ? trimmedSample : undefined,
        relay_format: relayFormat !== 'auto' ? relayFormat : undefined,
        model_name: modelName.trim() || undefined,
        reason: reason.trim() || undefined,
        custom_message: customMessage.trim() || undefined,
        ttl_seconds: ttlResult.ttlSeconds,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to create blacklist rule'))
      }
      return res
    },
    onSuccess: async (res) => {
      toast.success(t('Blacklist rule created'))
      await invalidateBlacklistQueries()
      props.onOpenChange(false)
      props.onSuccess?.(res.data)
    },
    onError: (err) => {
      handleServerError(err, t('Failed to create blacklist rule'))
    },
  })

  const fromContextMutation = useMutation({
    mutationFn: async () => {
      if (!props.contextRecord || props.contextRecord.id <= 0) {
        throw new Error('Invalid context record id')
      }
      const ttlResult = resolveTtlSeconds(ttlPreset, customTtlSeconds)
      if (ttlResult.errorKey) {
        throw new Error(t(ttlResult.errorKey))
      }
      const res = await blacklistContextRecord(props.contextRecord.id, {
        scope,
        ttl_seconds: ttlResult.ttlSeconds,
        reason: reason.trim() || undefined,
        custom_message: customMessage.trim() || undefined,
        mark_violation: markViolation,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to blacklist conversation'))
      }
      return res
    },
    onSuccess: async (res) => {
      if (res.data?.already_existed) {
        toast.info(
          t('An active blacklist rule already exists for this conversation')
        )
      } else {
        toast.success(t('Conversation added to blacklist'))
      }
      await invalidateBlacklistQueries()
      props.onOpenChange(false)
      props.onSuccess?.(res.data?.entry)
    },
    onError: (err) => {
      handleServerError(err, t('Failed to blacklist conversation'))
    },
  })

  const editMutation = useMutation({
    mutationFn: async () => {
      if (!props.entry || props.entry.id <= 0) {
        throw new Error('Invalid blacklist entry id')
      }
      const ttlResult = resolveTtlSeconds(ttlPreset, customTtlSeconds)
      if (ttlResult.errorKey) {
        throw new Error(t(ttlResult.errorKey))
      }
      const res = await updateConversationBlacklist(props.entry.id, {
        status: editStatus,
        reason: reason.trim(),
        custom_message: customMessage.trim(),
        ttl_seconds: ttlResult.ttlSeconds,
      })
      if (!res.success) {
        throw createServerError(res, t('Failed to update blacklist rule'))
      }
      return res
    },
    onSuccess: async (res) => {
      toast.success(t('Blacklist rule updated'))
      await invalidateBlacklistQueries()
      props.onOpenChange(false)
      props.onSuccess?.(res.data)
    },
    onError: (err) => {
      handleServerError(err, t('Failed to update blacklist rule'))
    },
  })

  const isPending =
    createMutation.isPending ||
    fromContextMutation.isPending ||
    editMutation.isPending

  const scopeItems = useMemo(() => {
    const rec = props.contextRecord
    if (props.mode === 'from-context' && rec) {
      return [
        {
          value: 'user',
          label: t('User'),
          disabled: rec.user_id <= 0,
        },
        {
          value: 'token',
          label: t('API Key'),
          disabled: rec.token_id <= 0,
        },
        {
          value: 'global',
          label: t('Global'),
          disabled: false,
        },
      ]
    }
    return [
      { value: 'global', label: t('Global'), disabled: false },
      { value: 'user', label: t('User'), disabled: false },
      { value: 'token', label: t('API Key'), disabled: false },
    ]
  }, [props.contextRecord, props.mode, t])

  const relayFormatItems = useMemo(
    () => [
      { value: 'auto', label: t('Auto Detect') },
      { value: 'openai', label: 'OpenAI' },
      { value: 'claude', label: 'Claude' },
      { value: 'gemini', label: 'Gemini' },
    ],
    [t]
  )

  const editStatusItems = useMemo(
    () => [
      { value: String(BLACKLIST_STATUS.ACTIVE), label: t('Active') },
      { value: String(BLACKLIST_STATUS.REVOKED), label: t('Revoked') },
    ],
    [t]
  )

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setValidationError(null)

    const ttlCheck = resolveTtlSeconds(ttlPreset, customTtlSeconds)
    if (ttlCheck.errorKey) {
      setValidationError(t(ttlCheck.errorKey))
      return
    }

    if (props.mode === 'create') {
      if (!sessionId.trim() && !sampleInput.trim()) {
        setValidationError(
          t('Provide a Session ID, conversation sample text, or request JSON')
        )
        return
      }
      if (scope === 'user') {
        const uid = Number.parseInt(userIdInput.trim(), 10)
        if (!Number.isSafeInteger(uid) || uid <= 0) {
          setValidationError(t('User ID is required for user scope'))
          return
        }
      }
      if (scope === 'token') {
        const tid = Number.parseInt(tokenIdInput.trim(), 10)
        if (!Number.isSafeInteger(tid) || tid <= 0) {
          setValidationError(t('Token ID is required for token scope'))
          return
        }
      }
      createMutation.mutate()
      return
    }

    if (props.mode === 'from-context') {
      fromContextMutation.mutate()
      return
    }

    editMutation.mutate()
  }

  let dialogTitle = t('Add Blacklist Rule')
  let dialogDescription: string | undefined = t(
    'Block a conversation by Session ID and/or transcript fingerprint before upstream routing.'
  )
  let submitLabel = t('Add Blacklist Rule')

  if (props.mode === 'from-context') {
    dialogTitle = t('Blacklist Conversation')
    dialogDescription = t(
      'Create a conversation blacklist rule from this raw context record.'
    )
    submitLabel = t('Blacklist Conversation')
  } else if (props.mode === 'edit') {
    dialogTitle = t('Edit Blacklist Rule')
    dialogDescription = props.entry ? `#${props.entry.id}` : undefined
    submitLabel = t('Save Changes')
  }

  const editEntry = props.entry
  const contextRec = props.contextRecord
  const trimmedSampleInput = sampleInput.trim()
  const sampleDetectedAsJson = useMemo(
    () =>
      trimmedSampleInput ? isRequestJsonObject(trimmedSampleInput) : false,
    [trimmedSampleInput]
  )
  const editContextCount = editEntry ? getBlacklistContextCount(editEntry) : 0

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={dialogTitle}
      description={dialogDescription}
      contentClassName='sm:max-w-2xl max-h-[90vh]'
      footer={
        <div className='flex w-full items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={isPending}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='conversation-blacklist-form'
            variant={props.mode === 'edit' ? 'default' : 'destructive'}
            size='sm'
            disabled={isPending}
            className='gap-1.5'
          >
            {isPending ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Ban className='size-3.5' />
            )}
            {submitLabel}
          </Button>
        </div>
      }
    >
      <form
        id='conversation-blacklist-form'
        onSubmit={handleSubmit}
        className='space-y-4'
      >
        {props.mode === 'from-context' && contextRec && (
          <div className='bg-muted/30 space-y-2 rounded-md border p-3 text-xs'>
            <div className='flex items-center gap-1.5 font-medium'>
              <ShieldAlert className='text-warning size-3.5' />
              {t('Captured Context Summary')}
            </div>
            <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
              <div>
                <span className='text-muted-foreground'>{t('User')}: </span>
                <span className='font-mono'>
                  {formatContextUserLabel(contextRec)}
                </span>
              </div>
              <div>
                <span className='text-muted-foreground'>{t('Token')}: </span>
                <span className='font-mono'>
                  {formatTokenSummary(contextRec)}
                </span>
              </div>
              <div>
                <span className='text-muted-foreground'>{t('Model')}: </span>
                <span className='font-mono'>
                  {contextRec.model_name || '-'}
                </span>
              </div>
              <div className='flex items-center gap-1.5'>
                <span className='text-muted-foreground'>
                  {t('Session ID')}:{' '}
                </span>
                {contextRec.session_id ? (
                  <span className='inline-flex items-center gap-1 font-mono'>
                    {truncateIdentifier(contextRec.session_id, 24)}
                    <CopyButton
                      value={contextRec.session_id}
                      variant='ghost'
                      size='sm'
                      className='h-5 w-5 p-0'
                      iconClassName='size-3'
                      aria-label={`${t('Copy to clipboard')} ${t('Session ID')}`}
                    />
                  </span>
                ) : (
                  <span className='text-muted-foreground'>-</span>
                )}
              </div>
            </div>
            <div>
              <span className='text-muted-foreground'>{t('Preview')}: </span>
              <span className='text-foreground break-all'>
                {formatContextPreview(contextRec.preview_text)}
              </span>
            </div>
          </div>
        )}

        {props.mode === 'edit' && editEntry && (
          <div className='bg-muted/30 space-y-2.5 rounded-md border p-3 text-xs'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-1.5'>
                <StatusBadge
                  label={t(getBlacklistStatusBadgeConfig(editEntry).labelKey)}
                  variant={getBlacklistStatusBadgeConfig(editEntry).variant}
                  size='sm'
                  copyable={false}
                />
                <StatusBadge
                  label={t(
                    getBlacklistScopeBadgeConfig(editEntry.scope).labelKey
                  )}
                  variant={
                    getBlacklistScopeBadgeConfig(editEntry.scope).variant
                  }
                  size='sm'
                  copyable={false}
                />
                <StatusBadge
                  label={t(
                    getBlacklistMatchTypeBadgeConfig(editEntry.match_type)
                      .labelKey
                  )}
                  variant={
                    getBlacklistMatchTypeBadgeConfig(editEntry.match_type)
                      .variant
                  }
                  size='sm'
                  copyable={false}
                />
                <StatusBadge
                  label={t(
                    getBlacklistSourceBadgeConfig(editEntry.source).labelKey
                  )}
                  variant={
                    getBlacklistSourceBadgeConfig(editEntry.source).variant
                  }
                  size='sm'
                  copyable={false}
                />
              </div>
              {props.onViewContext && (
                <Button
                  type='button'
                  variant='outline'
                  size='xs'
                  className='h-6 gap-1 px-2 text-xs'
                  onClick={() => props.onViewContext?.(editEntry)}
                >
                  <Eye className='size-3' />
                  {editContextCount > 0
                    ? t('View Context ({{count}})', {
                        count: editContextCount,
                      })
                    : t('View Context')}
                </Button>
              )}
            </div>

            <div className='grid grid-cols-1 gap-1.5 sm:grid-cols-2'>
              {editEntry.session_id && (
                <div className='flex items-center gap-1 font-mono'>
                  <span className='text-muted-foreground shrink-0'>
                    {t('Session ID')}:
                  </span>
                  <span className='truncate' title={editEntry.session_id}>
                    {truncateIdentifier(editEntry.session_id, 28)}
                  </span>
                  <CopyButton
                    value={editEntry.session_id}
                    variant='ghost'
                    size='sm'
                    className='h-5 w-5 shrink-0 p-0'
                    iconClassName='size-3'
                    aria-label={`${t('Copy to clipboard')} ${t('Session ID')}`}
                  />
                </div>
              )}
              {editEntry.transcript_fingerprint && (
                <div className='flex items-center gap-1 font-mono'>
                  <span className='text-muted-foreground shrink-0'>
                    {t('Fingerprint')}:
                  </span>
                  <span className='truncate'>
                    {truncateIdentifier(editEntry.transcript_fingerprint, 18)}
                    {editEntry.transcript_prefix_len > 0
                      ? ` (${editEntry.transcript_prefix_len})`
                      : ''}
                  </span>
                  <CopyButton
                    value={editEntry.transcript_fingerprint}
                    variant='ghost'
                    size='sm'
                    className='h-5 w-5 shrink-0 p-0'
                    iconClassName='size-3'
                    aria-label={`${t('Copy to clipboard')} ${t('Fingerprint')}`}
                  />
                </div>
              )}
              {(editEntry.user_id > 0 || editEntry.username) && (
                <div className='font-mono'>
                  <span className='text-muted-foreground'>{t('User')}: </span>
                  <span>{formatBlacklistUserDisplay(editEntry)}</span>
                </div>
              )}
              {(editEntry.token_id > 0 || editEntry.token_name) && (
                <div className='font-mono'>
                  <span className='text-muted-foreground'>{t('Token')}: </span>
                  <span>{formatBlacklistTokenDisplay(editEntry)}</span>
                </div>
              )}
              <div className='font-mono'>
                <span className='text-muted-foreground'>{t('Hits')}: </span>
                <span>{formatNumber(editEntry.hit_count, locale)}</span>
                {editEntry.last_hit_at > 0 && (
                  <span className='text-muted-foreground'>
                    {' '}
                    · {formatTimestampToDate(editEntry.last_hit_at)}
                  </span>
                )}
              </div>
              <div className='font-mono'>
                <span className='text-muted-foreground'>
                  {t('Current Expiration')}:{' '}
                </span>
                <span>
                  {editEntry.expires_at > 0
                    ? formatTimestampToDate(editEntry.expires_at)
                    : t('Permanent')}
                </span>
              </div>
              <div className='font-mono'>
                <span className='text-muted-foreground'>{t('Created')}: </span>
                <span>
                  {formatTimestampToDate(editEntry.created_at)}
                  {editEntry.created_by ? ` (${editEntry.created_by})` : ''}
                </span>
              </div>
              {editEntry.source_request_id && (
                <div className='flex items-center gap-1 font-mono'>
                  <span className='text-muted-foreground shrink-0'>
                    {t('Source Request ID')}:
                  </span>
                  <span className='truncate'>
                    {truncateIdentifier(editEntry.source_request_id, 20)}
                  </span>
                  <CopyButton
                    value={editEntry.source_request_id}
                    variant='ghost'
                    size='sm'
                    className='h-5 w-5 shrink-0 p-0'
                    iconClassName='size-3'
                    aria-label={`${t('Copy to clipboard')} ${t('Source Request ID')}`}
                  />
                </div>
              )}
            </div>

            {editEntry.preview_text && (
              <div className='border-t pt-2'>
                <span className='text-muted-foreground'>{t('Preview')}: </span>
                <span className='text-foreground break-all'>
                  {formatContextPreview(editEntry.preview_text)}
                </span>
              </div>
            )}
          </div>
        )}

        {props.mode === 'create' && (
          <>
            <div className='space-y-1.5'>
              <Label htmlFor='blacklist-session-id'>{t('Session ID')}</Label>
              <Input
                id='blacklist-session-id'
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                placeholder={t(
                  'e.g. sess_abc123 or resp_... (optional if sample text is provided)'
                )}
                className='font-mono text-xs'
              />
            </div>

            <div className='space-y-1.5'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <Label htmlFor='blacklist-sample-input'>
                  {t('Conversation Sample Text or Request JSON')}
                </Label>
                {trimmedSampleInput && (
                  <StatusBadge
                    label={
                      sampleDetectedAsJson
                        ? t('Request JSON detected')
                        : t('Plain text prompt')
                    }
                    variant={sampleDetectedAsJson ? 'info' : 'neutral'}
                    size='sm'
                    copyable={false}
                  />
                )}
              </div>
              <Textarea
                id='blacklist-sample-input'
                value={sampleInput}
                onChange={(e) => setSampleInput(e.target.value)}
                placeholder={t(
                  'Paste the first user message text or a raw request JSON body (messages / input / contents)...'
                )}
                rows={4}
                className='font-mono text-xs'
              />
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Plain text is fingerprinted as a single-turn user message; JSON objects are normalized by protocol format.'
                )}
              </p>
            </div>

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='blacklist-relay-format'>
                  {t('Relay Format')}
                </Label>
                <Select
                  items={relayFormatItems}
                  value={relayFormat}
                  onValueChange={(value) => {
                    if (value !== null) setRelayFormat(value)
                  }}
                >
                  <SelectTrigger
                    id='blacklist-relay-format'
                    aria-label={t('Relay Format')}
                    className='w-full text-xs'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {relayFormatItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='blacklist-model-name'>
                  {t('Model Name')} ({t('Optional')})
                </Label>
                <Input
                  id='blacklist-model-name'
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder='gpt-5.4 / claude-sonnet-4-6'
                  className='font-mono text-xs'
                />
              </div>
            </div>
          </>
        )}

        {props.mode !== 'edit' && (
          <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
            <div className='space-y-1.5'>
              <Label htmlFor='blacklist-scope'>{t('Scope')}</Label>
              <Select
                items={scopeItems}
                value={scope}
                onValueChange={(value) => {
                  if (
                    value === 'global' ||
                    value === 'user' ||
                    value === 'token'
                  ) {
                    setScope(value)
                  }
                }}
              >
                <SelectTrigger
                  id='blacklist-scope'
                  aria-label={t('Scope')}
                  className='w-full text-xs'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {scopeItems.map((item) => (
                      <SelectItem
                        key={item.value}
                        value={item.value}
                        disabled={item.disabled}
                      >
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {props.mode === 'create' &&
              (scope === 'user' || scope === 'token') && (
                <div className='space-y-1.5'>
                  <Label htmlFor='blacklist-user-id'>
                    {t('User ID')}
                    {scope === 'user' ? ' *' : ''}
                  </Label>
                  <Input
                    id='blacklist-user-id'
                    type='number'
                    min={1}
                    value={userIdInput}
                    onChange={(e) => setUserIdInput(e.target.value)}
                    placeholder={t('Numeric User ID')}
                    className='font-mono text-xs'
                  />
                </div>
              )}

            {props.mode === 'create' && scope === 'token' && (
              <div className='space-y-1.5'>
                <Label htmlFor='blacklist-token-id'>{t('Token ID')} *</Label>
                <Input
                  id='blacklist-token-id'
                  type='number'
                  min={1}
                  value={tokenIdInput}
                  onChange={(e) => setTokenIdInput(e.target.value)}
                  placeholder={t('Numeric Token ID')}
                  className='font-mono text-xs'
                />
              </div>
            )}
          </div>
        )}

        {props.mode === 'edit' && (
          <div className='space-y-1.5'>
            <Label htmlFor='blacklist-edit-status'>{t('Status')}</Label>
            <Select
              items={editStatusItems}
              value={String(editStatus)}
              onValueChange={(value) => {
                if (value === String(BLACKLIST_STATUS.REVOKED)) {
                  setEditStatus(BLACKLIST_STATUS.REVOKED)
                } else if (value === String(BLACKLIST_STATUS.ACTIVE)) {
                  setEditStatus(BLACKLIST_STATUS.ACTIVE)
                }
              }}
            >
              <SelectTrigger
                id='blacklist-edit-status'
                aria-label={t('Status')}
                className='w-48 text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {editStatusItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        )}

        <div className='space-y-2'>
          <Label>{t('Expiration / TTL')}</Label>
          <div className='flex flex-wrap items-center gap-1.5'>
            {props.mode === 'edit' && (
              <Button
                type='button'
                size='xs'
                variant={ttlPreset === 'keep' ? 'default' : 'outline'}
                onClick={() => setTtlPreset('keep')}
              >
                {t('Keep Existing')}
              </Button>
            )}
            {BLACKLIST_TTL_PRESETS.map((preset) => (
              <Button
                key={preset.key}
                type='button'
                size='xs'
                variant={ttlPreset === preset.key ? 'default' : 'outline'}
                onClick={() => setTtlPreset(preset.key)}
              >
                {t(preset.labelKey)}
              </Button>
            ))}
            <Button
              type='button'
              size='xs'
              variant={ttlPreset === 'custom' ? 'default' : 'outline'}
              onClick={() => setTtlPreset('custom')}
            >
              {t('Custom')}
            </Button>
          </div>
          {ttlPreset === 'custom' && (
            <div className='flex items-center gap-2 pt-1'>
              <Input
                type='number'
                min={1}
                max={MAX_BLACKLIST_TTL_SECONDS}
                value={customTtlSeconds}
                onChange={(e) => setCustomTtlSeconds(e.target.value)}
                aria-label={t('Custom TTL (seconds)')}
                className='h-8 w-44 font-mono text-xs'
              />
              <span className='text-muted-foreground text-xs'>
                {t('seconds')}
              </span>
            </div>
          )}
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='blacklist-reason'>{t('Reason')}</Label>
          <Input
            id='blacklist-reason'
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t(
              'Why this conversation is blocked (internal audit reason)...'
            )}
            className='text-xs'
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='blacklist-custom-message'>
            {t('Custom Cyber Abuse Message')} ({t('Optional')})
          </Label>
          <Textarea
            id='blacklist-custom-message'
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            placeholder={t(
              'Leave blank to use the protocol default cyber abuse response template.'
            )}
            rows={2}
            maxLength={2048}
            className='text-xs'
          />
        </div>

        {props.mode === 'from-context' && (
          <div className='flex items-center gap-2 pt-1'>
            <Checkbox
              id='blacklist-mark-violation'
              checked={markViolation}
              onCheckedChange={(checked) => setMarkViolation(Boolean(checked))}
            />
            <Label
              htmlFor='blacklist-mark-violation'
              className='cursor-pointer text-xs font-normal'
            >
              {t('Also mark Raw Context record as Violation')}
            </Label>
          </div>
        )}

        {validationError && (
          <p role='alert' className='text-destructive text-xs font-medium'>
            {validationError}
          </p>
        )}
      </form>
    </Dialog>
  )
}
