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
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import { testContextStorage } from '../api'
import {
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'
import { HistoryLogCleanup } from './history-log-cleanup'
import { ServerLogFiles } from './server-log-files'

const MAX_CONTEXT_TARGET_LIST_LENGTH = 16384
const MAX_CONTEXT_COMPLIANCE_KEYWORDS_LENGTH = 32768

function createLogSettingsSchema(t: (key: string) => string) {
  const targetListTooLongMessage = t('The raw context target list is too long')
  const complianceKeywordsTooLongMessage = t(
    'The compliance keyword rule list is too long'
  )
  return z.object({
    LogConsumeEnabled: z.boolean(),
    log_setting: z.object({
      user_export_enabled: z.boolean(),
      max_range_days: z.number().int().min(1),
    }),
    context_setting: z.object({
      enabled: z.boolean(),
      max_items: z.number().int().min(1),
      max_bytes: z.number().int().min(0),
      mode: z.enum(['all', 'selective']),
      target_users: z
        .string()
        .max(MAX_CONTEXT_TARGET_LIST_LENGTH, targetListTooLongMessage),
      target_tokens: z
        .string()
        .max(MAX_CONTEXT_TARGET_LIST_LENGTH, targetListTooLongMessage),
      record_on_risk: z.boolean(),
      strip_inline_media: z.boolean(),
      encrypt_at_rest: z.boolean(),
      detect_secret_leaks: z.boolean(),
      compliance_keywords: z
        .string()
        .max(
          MAX_CONTEXT_COMPLIANCE_KEYWORDS_LENGTH,
          complianceKeywordsTooLongMessage
        ),
      storage_mode: z.enum(['db', 'local', 's3']),
      local_dir: z.string(),
      s3_endpoint: z.string(),
      s3_region: z.string(),
      s3_bucket: z.string(),
      s3_key_prefix: z.string(),
      s3_access_key_id: z.string(),
      s3_secret_access_key: z.string(),
      s3_force_path_style: z.boolean(),
      s3_compression: z.enum(['none', 'gzip', 'zstd']),
      s3_inline_max_bytes: z.number().int().min(0),
      s3_fallback_to_db: z.boolean(),
      s3_compact_storage: z.boolean(),
    }),
  })
}

type LogSettingsFormValues = z.infer<ReturnType<typeof createLogSettingsSchema>>

type LogSettingsSectionProps = {
  defaultValues: {
    LogConsumeEnabled: boolean
    'log_setting.user_export_enabled': boolean
    'log_setting.max_range_days': number
    'context_setting.enabled': boolean
    'context_setting.max_items': number
    'context_setting.max_bytes': number
    'context_setting.mode'?: 'all' | 'selective'
    'context_setting.target_users'?: string
    'context_setting.target_tokens'?: string
    'context_setting.record_on_risk'?: boolean
    'context_setting.strip_inline_media'?: boolean
    'context_setting.encrypt_at_rest'?: boolean
    'context_setting.detect_secret_leaks'?: boolean
    'context_setting.compliance_keywords'?: string
    'context_setting.storage_mode'?: 'db' | 'local' | 's3'
    'context_setting.local_dir'?: string
    'context_setting.s3_endpoint'?: string
    'context_setting.s3_region'?: string
    'context_setting.s3_bucket'?: string
    'context_setting.s3_key_prefix'?: string
    'context_setting.s3_access_key_id'?: string
    'context_setting.s3_secret_access_key_configured'?: boolean
    'context_setting.s3_force_path_style'?: boolean
    'context_setting.s3_compression'?: 'none' | 'gzip' | 'zstd'
    'context_setting.s3_inline_max_bytes'?: number
    'context_setting.s3_fallback_to_db'?: boolean
    'context_setting.s3_compact_storage'?: boolean
  }
}

export function LogSettingsSection(props: LogSettingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const recordingTitleId = useId()
  const searchTitleId = useId()
  const contextTitleId = useId()
  const initialMode =
    props.defaultValues['context_setting.mode'] === 'all'
      ? 'all'
      : 'selective'
  const initialTargetUsers =
    props.defaultValues['context_setting.target_users'] ?? ''
  const initialTargetTokens =
    props.defaultValues['context_setting.target_tokens'] ?? ''
  const initialRecordOnRisk =
    props.defaultValues['context_setting.record_on_risk'] ?? false
  const initialStripInlineMedia =
    props.defaultValues['context_setting.strip_inline_media'] ?? true
  const initialEncryptAtRest =
    props.defaultValues['context_setting.encrypt_at_rest'] ?? true
  const initialDetectSecretLeaks =
    props.defaultValues['context_setting.detect_secret_leaks'] ?? true
  const initialComplianceKeywords =
    props.defaultValues['context_setting.compliance_keywords'] ?? ''
  const initialStorageMode =
    props.defaultValues['context_setting.storage_mode'] === 's3' ||
    props.defaultValues['context_setting.storage_mode'] === 'local'
      ? props.defaultValues['context_setting.storage_mode']
      : 'db'
  const initialLocalDir =
    props.defaultValues['context_setting.local_dir'] ?? './data/context_records'
  const initialS3Endpoint =
    props.defaultValues['context_setting.s3_endpoint'] ?? ''
  const initialS3Region =
    props.defaultValues['context_setting.s3_region'] ?? 'auto'
  const initialS3Bucket = props.defaultValues['context_setting.s3_bucket'] ?? ''
  const initialS3KeyPrefix =
    props.defaultValues['context_setting.s3_key_prefix'] ?? 'contexts'
  const initialS3AccessKeyId =
    props.defaultValues['context_setting.s3_access_key_id'] ?? ''
  const initialS3SecretConfigured =
    props.defaultValues['context_setting.s3_secret_access_key_configured'] ??
    false
  const initialS3ForcePathStyle =
    props.defaultValues['context_setting.s3_force_path_style'] ?? true
  const initialS3Compression =
    props.defaultValues['context_setting.s3_compression'] === 'none' ||
    props.defaultValues['context_setting.s3_compression'] === 'gzip'
      ? props.defaultValues['context_setting.s3_compression']
      : 'zstd'
  const initialS3InlineMaxBytes =
    props.defaultValues['context_setting.s3_inline_max_bytes'] ?? 0
  const initialS3FallbackToDb =
    props.defaultValues['context_setting.s3_fallback_to_db'] ?? true
  const initialS3CompactStorage =
    props.defaultValues['context_setting.s3_compact_storage'] ?? true
  const formDefaults = useMemo<LogSettingsFormValues>(
    () => ({
      LogConsumeEnabled: props.defaultValues.LogConsumeEnabled,
      log_setting: {
        user_export_enabled:
          props.defaultValues['log_setting.user_export_enabled'],
        max_range_days: props.defaultValues['log_setting.max_range_days'],
      },
      context_setting: {
        enabled: props.defaultValues['context_setting.enabled'],
        max_items: props.defaultValues['context_setting.max_items'],
        max_bytes: props.defaultValues['context_setting.max_bytes'],
        mode: initialMode,
        target_users: initialTargetUsers,
        target_tokens: initialTargetTokens,
        record_on_risk: initialRecordOnRisk,
        strip_inline_media: initialStripInlineMedia,
        encrypt_at_rest: initialEncryptAtRest,
        detect_secret_leaks: initialDetectSecretLeaks,
        compliance_keywords: initialComplianceKeywords,
        storage_mode: initialStorageMode,
        local_dir: initialLocalDir,
        s3_endpoint: initialS3Endpoint,
        s3_region: initialS3Region,
        s3_bucket: initialS3Bucket,
        s3_key_prefix: initialS3KeyPrefix,
        s3_access_key_id: initialS3AccessKeyId,
        s3_secret_access_key: '',
        s3_force_path_style: initialS3ForcePathStyle,
        s3_compression: initialS3Compression,
        s3_inline_max_bytes: initialS3InlineMaxBytes,
        s3_fallback_to_db: initialS3FallbackToDb,
        s3_compact_storage: initialS3CompactStorage,
      },
    }),
    [
      props.defaultValues,
      initialMode,
      initialTargetUsers,
      initialTargetTokens,
      initialRecordOnRisk,
      initialStripInlineMedia,
      initialEncryptAtRest,
      initialDetectSecretLeaks,
      initialComplianceKeywords,
      initialStorageMode,
      initialLocalDir,
      initialS3Endpoint,
      initialS3Region,
      initialS3Bucket,
      initialS3KeyPrefix,
      initialS3AccessKeyId,
      initialS3ForcePathStyle,
      initialS3Compression,
      initialS3InlineMaxBytes,
      initialS3FallbackToDb,
      initialS3CompactStorage,
    ]
  )
  const logSettingsSchema = useMemo(() => createLogSettingsSchema(t), [t])
  const form = useForm<LogSettingsFormValues>({
    resolver: zodResolver(logSettingsSchema),
    defaultValues: formDefaults,
  })
  const storageMode = form.watch('context_setting.storage_mode')
  const [storageTestState, setStorageTestState] = useState<{
    state: 'idle' | 'testing' | 'success' | 'error'
    message?: string
  }>({ state: 'idle' })

  useEffect(() => {
    form.reset(formDefaults)
  }, [formDefaults, form])

  const onSubmit = async (values: LogSettingsFormValues) => {
    const baseline = {
      LogConsumeEnabled: props.defaultValues.LogConsumeEnabled,
      'log_setting.user_export_enabled':
        props.defaultValues['log_setting.user_export_enabled'],
      'log_setting.max_range_days':
        props.defaultValues['log_setting.max_range_days'],
      'context_setting.enabled': props.defaultValues['context_setting.enabled'],
      'context_setting.max_items':
        props.defaultValues['context_setting.max_items'],
      'context_setting.max_bytes':
        props.defaultValues['context_setting.max_bytes'],
      'context_setting.mode': initialMode,
      'context_setting.target_users': initialTargetUsers,
      'context_setting.target_tokens': initialTargetTokens,
      'context_setting.record_on_risk': initialRecordOnRisk,
      'context_setting.strip_inline_media': initialStripInlineMedia,
      'context_setting.encrypt_at_rest': initialEncryptAtRest,
      'context_setting.detect_secret_leaks': initialDetectSecretLeaks,
      'context_setting.compliance_keywords': initialComplianceKeywords,
      'context_setting.storage_mode': initialStorageMode,
      'context_setting.local_dir': initialLocalDir,
      'context_setting.s3_endpoint': initialS3Endpoint,
      'context_setting.s3_region': initialS3Region,
      'context_setting.s3_bucket': initialS3Bucket,
      'context_setting.s3_key_prefix': initialS3KeyPrefix,
      'context_setting.s3_access_key_id': initialS3AccessKeyId,
      'context_setting.s3_force_path_style': initialS3ForcePathStyle,
      'context_setting.s3_compression': initialS3Compression,
      'context_setting.s3_inline_max_bytes': initialS3InlineMaxBytes,
      'context_setting.s3_fallback_to_db': initialS3FallbackToDb,
      'context_setting.s3_compact_storage': initialS3CompactStorage,
    } as const
    const changes = [
      ['LogConsumeEnabled', values.LogConsumeEnabled],
      [
        'log_setting.user_export_enabled',
        values.log_setting.user_export_enabled,
      ],
      ['log_setting.max_range_days', values.log_setting.max_range_days],
      ['context_setting.enabled', values.context_setting.enabled],
      ['context_setting.max_items', values.context_setting.max_items],
      ['context_setting.max_bytes', values.context_setting.max_bytes],
      ['context_setting.mode', values.context_setting.mode],
      ['context_setting.target_users', values.context_setting.target_users],
      ['context_setting.target_tokens', values.context_setting.target_tokens],
      ['context_setting.record_on_risk', values.context_setting.record_on_risk],
      [
        'context_setting.strip_inline_media',
        values.context_setting.strip_inline_media,
      ],
      [
        'context_setting.encrypt_at_rest',
        values.context_setting.encrypt_at_rest,
      ],
      [
        'context_setting.detect_secret_leaks',
        values.context_setting.detect_secret_leaks,
      ],
      [
        'context_setting.compliance_keywords',
        values.context_setting.compliance_keywords,
      ],
      ['context_setting.storage_mode', values.context_setting.storage_mode],
      ['context_setting.local_dir', values.context_setting.local_dir],
      ['context_setting.s3_endpoint', values.context_setting.s3_endpoint],
      ['context_setting.s3_region', values.context_setting.s3_region],
      ['context_setting.s3_bucket', values.context_setting.s3_bucket],
      ['context_setting.s3_key_prefix', values.context_setting.s3_key_prefix],
      [
        'context_setting.s3_access_key_id',
        values.context_setting.s3_access_key_id,
      ],
      [
        'context_setting.s3_force_path_style',
        values.context_setting.s3_force_path_style,
      ],
      ['context_setting.s3_compression', values.context_setting.s3_compression],
      [
        'context_setting.s3_inline_max_bytes',
        values.context_setting.s3_inline_max_bytes,
      ],
      [
        'context_setting.s3_fallback_to_db',
        values.context_setting.s3_fallback_to_db,
      ],
      [
        'context_setting.s3_compact_storage',
        values.context_setting.s3_compact_storage,
      ],
    ] as const
    for (const [key, value] of changes) {
      if (value === baseline[key]) continue
      await updateOption.mutateAsync({ key, value })
    }
    const secret = values.context_setting.s3_secret_access_key.trim()
    if (secret) {
      await updateOption.mutateAsync({
        key: 'context_setting.s3_secret_access_key',
        value: secret,
      })
    }
  }

  const testStorage = async () => {
    setStorageTestState({ state: 'testing' })
    const values = form.getValues().context_setting
    try {
      const result = await testContextStorage({
        storage_mode: values.storage_mode,
        local_dir: values.local_dir,
        s3_endpoint: values.s3_endpoint,
        s3_region: values.s3_region,
        s3_bucket: values.s3_bucket,
        s3_key_prefix: values.s3_key_prefix,
        s3_access_key_id: values.s3_access_key_id,
        s3_secret_access_key: values.s3_secret_access_key,
        s3_force_path_style: values.s3_force_path_style,
        s3_compression: values.s3_compression,
        s3_inline_max_bytes: values.s3_inline_max_bytes,
        s3_fallback_to_db: values.s3_fallback_to_db,
        s3_compact_storage: values.s3_compact_storage,
      })
      if (!result.success) {
        throw new Error(result.message || t('Connection failed'))
      }
      const duration = result.data?.duration_ms
      const message =
        duration === undefined
          ? t('Connection successful')
          : t('Connection successful in {{duration}} ms', { duration })
      setStorageTestState({ state: 'success', message })
      toast.success(message)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t('Connection failed')
      setStorageTestState({ state: 'error', message })
      toast.error(message)
    }
  }

  return (
    <SettingsSection title={t('Log Maintenance')} className='gap-6'>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
            saveLabel='Save log settings'
          />
          <div
            role='group'
            aria-labelledby={recordingTitleId}
            className='flex min-w-0 flex-col gap-4'
          >
            <h4 id={recordingTitleId} className='font-medium'>
              {t('Log recording')}
            </h4>
            <FormField
              control={form.control}
              name='LogConsumeEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Record quota usage')}</FormLabel>
                    <FormDescription>
                      {t(
                        'Track per-request consumption to power usage analytics. Keeping this on increases database writes.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
          </div>

          <Separator />

          <div
            role='group'
            aria-labelledby={searchTitleId}
            className='flex min-w-0 flex-col gap-4'
          >
            <h4 id={searchTitleId} className='font-medium'>
              {t('Log search and export')}
            </h4>
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='log_setting.user_export_enabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Allow users to export logs')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Users can download their own logs from the usage log page. Administrators can always export.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </SettingsSwitchItem>
                )}
              />
              <FormField
                control={form.control}
                name='log_setting.max_range_days'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Longest log time range (days)')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'The longest time range a user can view at once in the logs and on the dashboard, and the longest range any export can cover.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>
          </div>

          <Separator />

          <div
            role='group'
            aria-labelledby={contextTitleId}
            className='flex min-w-0 flex-col gap-4'
          >
            <h4 id={contextTitleId} className='font-medium'>
              {t('Raw context recording')}
            </h4>
            <FormField
              control={form.control}
              name='context_setting.enabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Record raw request and response context')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'Keep the request body and the exact response bytes of each relay call, joined to its usage log by request id. Records share the retention window of the usage logs.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='context_setting.max_items'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Raw context page size')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'The largest number of raw context records one query returns at once.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='context_setting.max_bytes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Raw context byte limit')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={0}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Set to 0 to record complete untruncated raw request and response payloads; positive values truncate payloads after this many bytes.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>
            <FormField
              control={form.control}
              name='context_setting.mode'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Raw context recording mode')}</FormLabel>
                  <Select
                    items={[
                      {
                        value: 'all',
                        label: t(
                          'Record all requests (unless disabled per API key or user)'
                        ),
                      },
                      {
                        value: 'selective',
                        label: t('Only record targeted API keys and users'),
                      },
                    ]}
                    onValueChange={(value) =>
                      value !== null && field.onChange(value)
                    }
                    value={field.value}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        <SelectItem value='all'>
                          {t(
                            'Record all requests (unless disabled per API key or user)'
                          )}
                        </SelectItem>
                        <SelectItem value='selective'>
                          {t('Only record targeted API keys and users')}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t(
                      'Per-API-key and per-user recording policies override the global mode when explicitly enabled or disabled.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='context_setting.target_users'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Target users for raw context')}</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        rows={3}
                        placeholder={t(
                          'Usernames or user IDs, separated by commas or newlines'
                        )}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Requests from matching users are recorded even in selective mode.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='context_setting.target_tokens'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Target API keys for raw context')}
                    </FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        rows={3}
                        placeholder={t(
                          'API key names or token IDs, separated by commas or newlines'
                        )}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Requests using matching API keys are recorded even in selective mode.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>
            <FormField
              control={form.control}
              name='context_setting.record_on_risk'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Capture risky requests automatically')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'In selective mode, still capture and persist requests that trigger compliance risk rules unless raw context recording is disabled for that user or API key.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='context_setting.strip_inline_media'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Strip inline base64 media payloads')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'Replace large inline base64 images, audio, and files with metadata placeholders before storing raw payloads so prompt text stays intact.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='context_setting.encrypt_at_rest'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Encrypt stored context payloads at rest')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'Encrypt raw request, response, and reconstructed conversation payloads before database storage using the server encryption key.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='context_setting.detect_secret_leaks'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Detect secret and credential leaks')}
                    </FormLabel>
                    <FormDescription>
                      {t(
                        'Scan request and response text for API keys, AWS access keys, and private keys, and flag matching records for compliance review.'
                      )}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='context_setting.compliance_keywords'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Compliance keyword and regex rules')}
                  </FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={4}
                      placeholder={t(
                        'One rule per line or comma-separated: keyword, high:keyword, re:pattern, medium:re:pattern'
                      )}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Rules support plain keywords or regular expressions with optional low, medium, or high severity prefixes (for example high:confidential or medium:re:ssn\\d{4}).'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Separator />

            <div
              data-settings-form-span='full'
              className='flex min-w-0 flex-col gap-4'
            >
              <div>
                <h5 className='font-medium'>{t('Context payload storage')}</h5>
                <p className='text-muted-foreground text-sm'>
                  {t(
                    'Keep searchable metadata in the database and optionally store large raw payloads in a private S3-compatible bucket such as Cloudflare R2.'
                  )}
                </p>
              </div>
              <FormField
                control={form.control}
                name='context_setting.storage_mode'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Payload storage mode')}</FormLabel>
                    <Select
                      items={[
                        { value: 'db', label: t('Database') },
                        { value: 'local', label: t('Local Disk') },
                        {
                          value: 's3',
                          label: t('S3-compatible object storage'),
                        },
                      ]}
                      onValueChange={(value) =>
                        value !== null && field.onChange(value)
                      }
                      value={field.value}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          <SelectItem value='db'>{t('Database')}</SelectItem>
                          <SelectItem value='local'>
                            {t('Local Disk')}
                          </SelectItem>
                          <SelectItem value='s3'>
                            {t('S3-compatible object storage')}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {t(
                        'Database keeps payloads in context_records. S3 mode uploads records larger than the inline threshold and keeps their metadata in the database.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {(storageMode === 'local' || storageMode === 's3') && (
                <>
                  <SettingsFormGrid>
                    {storageMode === 'local' && (
                      <FormField
                        control={form.control}
                        name='context_setting.local_dir'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              {t('Local storage directory')}
                            </FormLabel>
                            <FormControl>
                              <Input
                                placeholder='./data/context_records'
                                autoComplete='off'
                                {...field}
                              />
                            </FormControl>
                            <FormDescription>
                              {t(
                                'Directory on the server filesystem where offloaded context payloads are stored.'
                              )}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}
                    {storageMode === 's3' && (
                      <>
                        <FormField
                          control={form.control}
                          name='context_setting.s3_endpoint'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('S3 endpoint')}</FormLabel>
                              <FormControl>
                                <Input
                                  type='url'
                                  inputMode='url'
                                  placeholder={t(
                                    'https://account.r2.cloudflarestorage.com'
                                  )}
                                  {...field}
                                />
                              </FormControl>
                              <FormDescription>
                                {t(
                                  'Use the S3 API endpoint for your provider. Cloudflare R2 endpoints are private bucket endpoints.'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='context_setting.s3_region'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('S3 region')}</FormLabel>
                              <FormControl>
                                <Input placeholder='auto' {...field} />
                              </FormControl>
                              <FormDescription>
                                {t(
                                  'Use auto for Cloudflare R2 or the region required by your S3 provider.'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='context_setting.s3_bucket'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('S3 bucket')}</FormLabel>
                              <FormControl>
                                <Input autoComplete='off' {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='context_setting.s3_key_prefix'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('Object key prefix')}</FormLabel>
                              <FormControl>
                                <Input placeholder='contexts' {...field} />
                              </FormControl>
                              <FormDescription>
                                {t(
                                  'Optional folder-like prefix used for new context payload objects.'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='context_setting.s3_access_key_id'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('S3 access key ID')}</FormLabel>
                              <FormControl>
                                <Input autoComplete='off' {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name='context_setting.s3_secret_access_key'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('S3 secret access key')}</FormLabel>
                              <FormControl>
                                <Input
                                  type='password'
                                  autoComplete='new-password'
                                  placeholder={
                                    initialS3SecretConfigured
                                      ? t(
                                          'Configured. Enter a new value to replace it.'
                                        )
                                      : t('Enter secret access key')
                                  }
                                  {...field}
                                />
                              </FormControl>
                              <FormDescription>
                                {initialS3SecretConfigured
                                  ? t(
                                      'A secret is already configured. Leave this blank to keep it.'
                                    )
                                  : t(
                                      'Stored encrypted and never returned to the browser.'
                                    )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </>
                    )}
                    <FormField
                      control={form.control}
                      name='context_setting.s3_compression'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Payload compression')}</FormLabel>
                          <Select
                            items={[
                              { value: 'zstd', label: 'zstd' },
                              { value: 'gzip', label: 'gzip' },
                              { value: 'none', label: t('None') },
                            ]}
                            onValueChange={(value) =>
                              value !== null && field.onChange(value)
                            }
                            value={field.value}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent alignItemWithTrigger={false}>
                              <SelectGroup>
                                <SelectItem value='zstd'>zstd</SelectItem>
                                <SelectItem value='gzip'>gzip</SelectItem>
                                <SelectItem value='none'>
                                  {t('None')}
                                </SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <FormDescription>
                            {t(
                              'Compression runs before optional at-rest encryption.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='context_setting.s3_inline_max_bytes'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('Inline payload threshold (bytes)')}
                          </FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={0}
                              step={1}
                              {...safeNumberFieldProps(field)}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Payloads at or below this size stay in the database. Set to 0 to send every non-empty payload to object storage.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </SettingsFormGrid>
                  {storageMode === 's3' && (
                    <FormField
                      control={form.control}
                      name='context_setting.s3_force_path_style'
                      render={({ field }) => (
                        <SettingsSwitchItem>
                          <SettingsSwitchContent>
                            <FormLabel>
                              {t('Use S3 path-style requests')}
                            </FormLabel>
                            <FormDescription>
                              {t(
                                'Keep enabled for most S3-compatible providers and local MinIO deployments.'
                              )}
                            </FormDescription>
                          </SettingsSwitchContent>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                          <FormMessage />
                        </SettingsSwitchItem>
                      )}
                    />
                  )}
                  <FormField
                    control={form.control}
                    name='context_setting.s3_compact_storage'
                    render={({ field }) => (
                      <SettingsSwitchItem>
                        <SettingsSwitchContent>
                          <FormLabel>
                            {t('Compact & deduplicate payloads')}
                          </FormLabel>
                          <FormDescription>
                            {t(
                              'Collapse streaming SSE responses into final payloads and deduplicate repeated prompt prefixes.'
                            )}
                          </FormDescription>
                        </SettingsSwitchContent>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <FormMessage />
                      </SettingsSwitchItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='context_setting.s3_fallback_to_db'
                    render={({ field }) => (
                      <SettingsSwitchItem>
                        <SettingsSwitchContent>
                          <FormLabel>
                            {t(
                              'Fall back to database when object storage fails'
                            )}
                          </FormLabel>
                          <FormDescription>
                            {t(
                              'Keep the complete payload in the database when an upload fails. Disable to retain metadata only.'
                            )}
                          </FormDescription>
                        </SettingsSwitchContent>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <FormMessage />
                      </SettingsSwitchItem>
                    )}
                  />
                  <div
                    data-settings-form-span='full'
                    className='flex flex-wrap items-center gap-3'
                  >
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={testStorage}
                      disabled={storageTestState.state === 'testing'}
                    >
                      {storageTestState.state === 'testing'
                        ? t('Testing connection...')
                        : t('Test connection')}
                    </Button>
                    {storageTestState.message && (
                      <span
                        className={
                          storageTestState.state === 'error'
                            ? 'text-destructive text-sm'
                            : 'text-muted-foreground text-sm'
                        }
                      >
                        {storageTestState.message}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </SettingsForm>
      </Form>

      <Separator />

      <HistoryLogCleanup />

      <Separator />

      <ServerLogFiles />
    </SettingsSection>
  )
}
