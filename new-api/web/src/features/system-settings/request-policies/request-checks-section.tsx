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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ExternalLink, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { useForm, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { updateSystemOption } from '../api'
import { SettingsCard } from '../components/settings-card'
import {
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import type { SystemOptionsResponse } from '../types'
import { safeNumberFieldProps } from '../utils/numeric-field'
import {
  getRequestPluginInstances,
  saveRequestPluginInstances,
  type RequestPluginInstance,
} from './api'
import {
  CyberAbusePreviewCard,
  DEFAULT_CLAUDE_CYBER_MESSAGE,
  DEFAULT_GEMINI_CYBER_MESSAGE,
  DEFAULT_OPENAI_CYBER_MESSAGE,
} from './cyber-abuse-preview-card'
import type { ConversationBlacklistSettings } from './defaults'

const MAX_TTL_SECONDS = 31536000
const MAX_MESSAGE_BYTES = 2048

const TTL_PRESETS = [
  { labelKey: 'Permanent', seconds: 0 },
  { labelKey: '1h', seconds: 3600 },
  { labelKey: '24h', seconds: 86400 },
  { labelKey: '7d', seconds: 604800 },
  { labelKey: '30d', seconds: 2592000 },
] as const

const PROTOCOL_TEMPLATE_FIELDS = [
  {
    name: 'openai_message',
    labelKey: 'OpenAI message',
    placeholder: DEFAULT_OPENAI_CYBER_MESSAGE,
    descriptionKey:
      'Returned for OpenAI Chat Completions and OpenAI Responses API requests.',
  },
  {
    name: 'claude_message',
    labelKey: 'Claude message',
    placeholder: DEFAULT_CLAUDE_CYBER_MESSAGE,
    descriptionKey: 'Returned for Anthropic Claude /v1/messages requests.',
  },
  {
    name: 'gemini_message',
    labelKey: 'Gemini message',
    placeholder: DEFAULT_GEMINI_CYBER_MESSAGE,
    descriptionKey: 'Returned for Google Gemini API requests.',
  },
] as const

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

function createRequestChecksSchema(t: (key: string) => string) {
  const ttlMessage = t('Enter a non-negative integer between 0 and 31,536,000')
  const messageTooLong = t('Message must not exceed 2048 bytes')

  const ttlField = z
    .number()
    .int(ttlMessage)
    .min(0, ttlMessage)
    .max(MAX_TTL_SECONDS, ttlMessage)

  const templateField = z
    .string()
    .refine((value) => utf8ByteLength(value.trim()) <= MAX_MESSAGE_BYTES, {
      message: messageTooLong,
    })

  return z.object({
    filter_enabled: z.boolean(),
    filter_keywords: z.string(),
    blacklist_enabled: z.boolean(),
    default_ttl_seconds: ttlField,
    auto_block_on_request_filter: z.boolean(),
    auto_block_on_upstream_cyber: z.boolean(),
    auto_block_ttl_seconds: ttlField,
    auto_block_on_context_violation: z.boolean(),
    openai_message: templateField,
    claude_message: templateField,
    gemini_message: templateField,
  })
}

type RequestChecksFormValues = z.infer<
  ReturnType<typeof createRequestChecksSchema>
>

type SensitiveBaseline = {
  enabled: boolean
  keywords: string
}

type NormalizedBlacklistValues = {
  'conversation_blacklist_setting.enabled': boolean
  'conversation_blacklist_setting.default_ttl_seconds': number
  'conversation_blacklist_setting.auto_block_on_request_filter': boolean
  'conversation_blacklist_setting.auto_block_on_upstream_cyber': boolean
  'conversation_blacklist_setting.auto_block_ttl_seconds': number
  'conversation_blacklist_setting.auto_block_on_context_violation': boolean
  'conversation_blacklist_setting.openai_message': string
  'conversation_blacklist_setting.claude_message': string
  'conversation_blacklist_setting.gemini_message': string
}

function isGlobalSensitiveFilterCandidate(instance: RequestPluginInstance) {
  return (
    instance.plugin === 'request-filter' &&
    instance.global === true &&
    (instance.groups?.length ?? 0) === 0 &&
    (instance.models?.length ?? 0) === 0
  )
}

function findSensitiveFilterInstanceIndex(
  instances: RequestPluginInstance[]
): number {
  const candidates = instances
    .map((instance, index) => ({ instance, index }))
    .filter(({ instance }) => isGlobalSensitiveFilterCandidate(instance))

  if (candidates.length === 0) return -1

  const byName = candidates.find(
    ({ instance }) =>
      instance.name === '敏感词' || instance.name === 'Sensitive words'
  )
  if (byName) return byName.index

  const byEmptyRules = candidates.find(({ instance }) => {
    const rules = instance.config?.rules
    return Array.isArray(rules) && rules.length === 0
  })
  if (byEmptyRules) return byEmptyRules.index

  return candidates[0].index
}

function extractSensitiveFormDefaults(
  instance?: RequestPluginInstance
): SensitiveBaseline {
  return {
    enabled: Boolean(instance?.enabled),
    keywords:
      typeof instance?.config?.keywords === 'string'
        ? instance.config.keywords
        : '',
  }
}

function normalizeBlacklistDefaults(
  defaults: ConversationBlacklistSettings
): NormalizedBlacklistValues {
  return {
    'conversation_blacklist_setting.enabled':
      defaults['conversation_blacklist_setting.enabled'],
    'conversation_blacklist_setting.default_ttl_seconds':
      defaults['conversation_blacklist_setting.default_ttl_seconds'],
    'conversation_blacklist_setting.auto_block_on_request_filter':
      defaults['conversation_blacklist_setting.auto_block_on_request_filter'],
    'conversation_blacklist_setting.auto_block_on_upstream_cyber':
      defaults['conversation_blacklist_setting.auto_block_on_upstream_cyber'],
    'conversation_blacklist_setting.auto_block_ttl_seconds':
      defaults['conversation_blacklist_setting.auto_block_ttl_seconds'],
    'conversation_blacklist_setting.auto_block_on_context_violation':
      defaults[
        'conversation_blacklist_setting.auto_block_on_context_violation'
      ],
    'conversation_blacklist_setting.openai_message':
      defaults['conversation_blacklist_setting.openai_message'].trim(),
    'conversation_blacklist_setting.claude_message':
      defaults['conversation_blacklist_setting.claude_message'].trim(),
    'conversation_blacklist_setting.gemini_message':
      defaults['conversation_blacklist_setting.gemini_message'].trim(),
  }
}

function normalizeBlacklistFormValues(
  values: RequestChecksFormValues
): NormalizedBlacklistValues {
  return {
    'conversation_blacklist_setting.enabled': values.blacklist_enabled,
    'conversation_blacklist_setting.default_ttl_seconds':
      values.default_ttl_seconds,
    'conversation_blacklist_setting.auto_block_on_request_filter':
      values.auto_block_on_request_filter,
    'conversation_blacklist_setting.auto_block_on_upstream_cyber':
      values.auto_block_on_upstream_cyber,
    'conversation_blacklist_setting.auto_block_ttl_seconds':
      values.auto_block_ttl_seconds,
    'conversation_blacklist_setting.auto_block_on_context_violation':
      values.auto_block_on_context_violation,
    'conversation_blacklist_setting.openai_message':
      values.openai_message.trim(),
    'conversation_blacklist_setting.claude_message':
      values.claude_message.trim(),
    'conversation_blacklist_setting.gemini_message':
      values.gemini_message.trim(),
  }
}

function patchSystemOptionsCache(
  queryClient: ReturnType<typeof useQueryClient>,
  updates: Array<{
    key: keyof NormalizedBlacklistValues
    value: string | boolean | number
  }>
) {
  if (updates.length === 0) return
  queryClient.setQueryData<SystemOptionsResponse>(
    ['system-options'],
    (prev) => {
      if (!prev?.data) return prev
      const updatedMap = new Map(
        updates.map((item) => [item.key as string, String(item.value)])
      )
      const existingKeys = new Set(prev.data.map((item) => item.key))
      const nextData = prev.data.map((item) =>
        updatedMap.has(item.key)
          ? { ...item, value: updatedMap.get(item.key) ?? item.value }
          : item
      )
      for (const [key, value] of updatedMap) {
        if (!existingKeys.has(key)) {
          nextData.push({ key, value })
        }
      }
      return { ...prev, data: nextData }
    }
  )
}

type TtlPresetsFieldProps = {
  control: Control<RequestChecksFormValues>
  name: 'default_ttl_seconds' | 'auto_block_ttl_seconds'
  label: string
  description: string
  presetsAriaLabel: string
  currentValue: number
  onSelectPreset: (seconds: number) => void
}

function TtlPresetsField(props: TtlPresetsFieldProps) {
  const { t } = useTranslation()

  return (
    <FormField
      control={props.control}
      name={props.name}
      render={({ field }) => (
        <FormItem data-settings-form-span='full'>
          <FormLabel>{props.label}</FormLabel>
          <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
            <FormControl>
              <Input
                type='number'
                min={0}
                max={MAX_TTL_SECONDS}
                step={1}
                className='sm:max-w-56'
                {...safeNumberFieldProps(field)}
              />
            </FormControl>
            <div
              role='group'
              aria-label={props.presetsAriaLabel}
              className='flex flex-wrap items-center gap-1.5'
            >
              {TTL_PRESETS.map((preset) => (
                <Button
                  key={preset.seconds}
                  type='button'
                  size='sm'
                  variant={
                    props.currentValue === preset.seconds
                      ? 'default'
                      : 'outline'
                  }
                  aria-pressed={props.currentValue === preset.seconds}
                  onClick={() => props.onSelectPreset(preset.seconds)}
                >
                  {t(preset.labelKey)}
                </Button>
              ))}
            </div>
          </div>
          <FormDescription>{props.description}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

type RequestChecksSectionProps = {
  defaultValues: ConversationBlacklistSettings
}

export function RequestChecksSection(props: RequestChecksSectionProps) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['request-plugin-instances'],
    queryFn: getRequestPluginInstances,
    staleTime: Infinity,
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) {
    return (
      <ErrorState
        title={t('Failed to load settings')}
        onRetry={() => void query.refetch()}
      />
    )
  }
  return (
    <RequestChecksEditor
      instances={query.data}
      defaultValues={props.defaultValues}
    />
  )
}

type RequestChecksEditorProps = {
  instances: RequestPluginInstance[]
  defaultValues: ConversationBlacklistSettings
}

function RequestChecksEditor(props: RequestChecksEditorProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()

  const matchedIndex = useMemo(
    () => findSensitiveFilterInstanceIndex(props.instances),
    [props.instances]
  )
  const matched = matchedIndex >= 0 ? props.instances[matchedIndex] : undefined

  const filterEnabledDefault = Boolean(matched?.enabled)
  const filterKeywordsDefault =
    typeof matched?.config?.keywords === 'string' ? matched.config.keywords : ''

  const filterDefaults = useMemo<SensitiveBaseline>(
    () => ({
      enabled: filterEnabledDefault,
      keywords: filterKeywordsDefault,
    }),
    [filterEnabledDefault, filterKeywordsDefault]
  )

  const blacklistEnabled =
    props.defaultValues['conversation_blacklist_setting.enabled']
  const defaultTtlDefault =
    props.defaultValues['conversation_blacklist_setting.default_ttl_seconds']
  const autoBlockRequestFilterDefault =
    props.defaultValues[
      'conversation_blacklist_setting.auto_block_on_request_filter'
    ]
  const autoBlockUpstreamCyberDefault =
    props.defaultValues[
      'conversation_blacklist_setting.auto_block_on_upstream_cyber'
    ]
  const autoBlockTtlDefault =
    props.defaultValues['conversation_blacklist_setting.auto_block_ttl_seconds']
  const autoBlockContextViolationDefault =
    props.defaultValues[
      'conversation_blacklist_setting.auto_block_on_context_violation'
    ]
  const openaiMessageDefault =
    props.defaultValues['conversation_blacklist_setting.openai_message']
  const claudeMessageDefault =
    props.defaultValues['conversation_blacklist_setting.claude_message']
  const geminiMessageDefault =
    props.defaultValues['conversation_blacklist_setting.gemini_message']

  const blacklistDefaults = useMemo<NormalizedBlacklistValues>(
    () => ({
      'conversation_blacklist_setting.enabled': blacklistEnabled,
      'conversation_blacklist_setting.default_ttl_seconds': defaultTtlDefault,
      'conversation_blacklist_setting.auto_block_on_request_filter':
        autoBlockRequestFilterDefault,
      'conversation_blacklist_setting.auto_block_on_upstream_cyber':
        autoBlockUpstreamCyberDefault,
      'conversation_blacklist_setting.auto_block_ttl_seconds':
        autoBlockTtlDefault,
      'conversation_blacklist_setting.auto_block_on_context_violation':
        autoBlockContextViolationDefault,
      'conversation_blacklist_setting.openai_message':
        openaiMessageDefault.trim(),
      'conversation_blacklist_setting.claude_message':
        claudeMessageDefault.trim(),
      'conversation_blacklist_setting.gemini_message':
        geminiMessageDefault.trim(),
    }),
    [
      blacklistEnabled,
      defaultTtlDefault,
      autoBlockRequestFilterDefault,
      autoBlockUpstreamCyberDefault,
      autoBlockTtlDefault,
      autoBlockContextViolationDefault,
      openaiMessageDefault,
      claudeMessageDefault,
      geminiMessageDefault,
    ]
  )

  const formDefaults = useMemo<RequestChecksFormValues>(
    () => ({
      filter_enabled: filterDefaults.enabled,
      filter_keywords: filterDefaults.keywords,
      blacklist_enabled: blacklistEnabled,
      default_ttl_seconds: defaultTtlDefault,
      auto_block_on_request_filter: autoBlockRequestFilterDefault,
      auto_block_on_upstream_cyber: autoBlockUpstreamCyberDefault,
      auto_block_ttl_seconds: autoBlockTtlDefault,
      auto_block_on_context_violation: autoBlockContextViolationDefault,
      openai_message: openaiMessageDefault,
      claude_message: claudeMessageDefault,
      gemini_message: geminiMessageDefault,
    }),
    [
      filterDefaults,
      blacklistEnabled,
      defaultTtlDefault,
      autoBlockRequestFilterDefault,
      autoBlockUpstreamCyberDefault,
      autoBlockTtlDefault,
      autoBlockContextViolationDefault,
      openaiMessageDefault,
      claudeMessageDefault,
      geminiMessageDefault,
    ]
  )

  const schema = useMemo(() => createRequestChecksSchema(t), [t])
  const filterBaselineRef = useRef<SensitiveBaseline>(filterDefaults)
  const blacklistBaselineRef = useRef<NormalizedBlacklistValues>(
    normalizeBlacklistDefaults(props.defaultValues)
  )
  const prevFormDefaultsRef = useRef<RequestChecksFormValues>(formDefaults)

  const form = useForm<RequestChecksFormValues>({
    resolver: zodResolver(schema),
    defaultValues: formDefaults,
  })

  // Subscribe so background refetches preserve unsaved edits via keepDirtyValues.
  const { dirtyFields } = form.formState
  void dirtyFields

  useEffect(() => {
    if (prevFormDefaultsRef.current === formDefaults) return
    prevFormDefaultsRef.current = formDefaults
    filterBaselineRef.current = filterDefaults
    blacklistBaselineRef.current = blacklistDefaults
    form.reset(formDefaults, { keepDirtyValues: true })
  }, [formDefaults, filterDefaults, blacklistDefaults, form])

  const filterEnabled = form.watch('filter_enabled')
  const filterKeywords = form.watch('filter_keywords')
  const defaultTtlSeconds = form.watch('default_ttl_seconds')
  const autoBlockTtlSeconds = form.watch('auto_block_ttl_seconds')
  const openAIMessage = form.watch('openai_message')
  const claudeMessage = form.watch('claude_message')
  const geminiMessage = form.watch('gemini_message')

  const onSubmit = async (values: RequestChecksFormValues) => {
    const filterChanged =
      values.filter_enabled !== filterBaselineRef.current.enabled ||
      values.filter_keywords !== filterBaselineRef.current.keywords

    const normalizedBlacklist = normalizeBlacklistFormValues(values)
    const changedOptionKeys = (
      Object.keys(normalizedBlacklist) as Array<keyof NormalizedBlacklistValues>
    ).filter(
      (key) => normalizedBlacklist[key] !== blacklistBaselineRef.current[key]
    )

    if (!filterChanged && changedOptionKeys.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    let savedInstancesResult: RequestPluginInstance[] | null = null
    const updatedOptions: Array<{
      key: keyof NormalizedBlacklistValues
      value: string | boolean | number
    }> = []

    try {
      if (filterChanged) {
        const nextInstances: RequestPluginInstance[] =
          matchedIndex >= 0 && matched
            ? props.instances.map((instance, index) =>
                index === matchedIndex
                  ? {
                      ...instance,
                      enabled: values.filter_enabled,
                      config: {
                        ...instance.config,
                        keywords: values.filter_keywords,
                      },
                    }
                  : instance
              )
            : [
                ...props.instances,
                {
                  name: i18n.language?.toLowerCase().startsWith('zh')
                    ? '敏感词'
                    : 'Sensitive words',
                  plugin: 'request-filter',
                  enabled: values.filter_enabled,
                  global: true,
                  groups: [],
                  models: [],
                  config: {
                    rules: [],
                    keywords: values.filter_keywords,
                    keywordsCaseSensitive: false,
                    message: '',
                    replies: false,
                  },
                },
              ]

        const saved = await saveRequestPluginInstances(nextInstances)
        const savedMatchedIndex = findSensitiveFilterInstanceIndex(saved)
        filterBaselineRef.current = extractSensitiveFormDefaults(
          savedMatchedIndex >= 0 ? saved[savedMatchedIndex] : undefined
        )
        savedInstancesResult = saved
      }

      for (const key of changedOptionKeys) {
        await requireServerSuccess(
          await updateSystemOption({
            key,
            value: normalizedBlacklist[key],
          })
        )
        blacklistBaselineRef.current = {
          ...blacklistBaselineRef.current,
          [key]: normalizedBlacklist[key],
        }
        updatedOptions.push({ key, value: normalizedBlacklist[key] })
      }

      const committedValues: RequestChecksFormValues = {
        ...values,
        filter_enabled: filterBaselineRef.current.enabled,
        filter_keywords: filterBaselineRef.current.keywords,
        openai_message:
          normalizedBlacklist['conversation_blacklist_setting.openai_message'],
        claude_message:
          normalizedBlacklist['conversation_blacklist_setting.claude_message'],
        gemini_message:
          normalizedBlacklist['conversation_blacklist_setting.gemini_message'],
      }
      prevFormDefaultsRef.current = committedValues
      form.reset(committedValues)

      if (savedInstancesResult) {
        queryClient.setQueryData(
          ['request-plugin-instances'],
          savedInstancesResult
        )
      }
      patchSystemOptionsCache(queryClient, updatedOptions)

      toast.success(t('Saved successfully'))
    } catch (error) {
      if (savedInstancesResult) {
        queryClient.setQueryData(
          ['request-plugin-instances'],
          savedInstancesResult
        )
      }
      patchSystemOptionsCache(queryClient, updatedOptions)
      handleServerError(error)
    }
  }

  return (
    <SettingsSection title={t('Request checks')}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Configure request keyword filtering, conversation blacklist enforcement, auto-block rules, and protocol-native Cyber Abuse responses.'
          )}
        </p>
        <Link
          to='/usage-logs/$section'
          params={{ section: 'blacklist' }}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <span>{t('Open Blacklist Console')}</span>
          <ExternalLink data-icon='inline-end' aria-hidden='true' />
        </Link>
      </div>

      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={form.formState.isSubmitting}
          />

          <div className='min-w-0 space-y-4'>
            <SettingsCard
              title={t('Request text filtering')}
              description={t(
                'Checks text extracted from supported requests against keywords, ignoring case. A match rejects the request before upstream processing and does not affect channel health. Images, audio and generated responses are not checked.'
              )}
              className='shadow-none'
            >
              <SettingsFormGrid>
                <Alert data-settings-form-span='full'>
                  <AlertDescription>
                    {filterEnabled && filterKeywords.trim()
                      ? t(
                          'Prompt text filtering is active with the current form values.'
                        )
                      : t(
                          'Prompt text filtering needs filtering enabled and a non-empty keyword list.'
                        )}
                  </AlertDescription>
                </Alert>

                <FormField
                  control={form.control}
                  name='filter_enabled'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Enable filtering')}</FormLabel>
                        <FormDescription>
                          {t(
                            'Blocks messages when sensitive keywords are detected.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='filter_keywords'
                  render={({ field }) => (
                    <FormItem data-settings-form-span='full'>
                      <FormLabel>{t('Blocked keywords')}</FormLabel>
                      <FormControl>
                        <Textarea
                          rows={8}
                          placeholder={t('Enter one keyword per line')}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Each line represents one keyword (case-insensitive). Matched requests return the protocol Cyber Abuse response configured below. Leave blank to disable the list while keeping the switch state.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SettingsFormGrid>
            </SettingsCard>

            <SettingsCard
              title={t('General & Manual Defaults')}
              description={t(
                'Configure global enforcement and default expiration for manually blacklisted conversations.'
              )}
              className='shadow-none'
            >
              <SettingsFormGrid>
                <FormField
                  control={form.control}
                  name='blacklist_enabled'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Enable Conversation Blacklist')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Enforce active conversation blacklist rules before upstream relay routing and billing.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <TtlPresetsField
                  control={form.control}
                  name='default_ttl_seconds'
                  label={t('Default manual block TTL (seconds)')}
                  description={t(
                    'Default expiration for new manual blocks in seconds. Set to 0 for a permanent block (max 31,536,000 seconds / 365 days).'
                  )}
                  presetsAriaLabel={t('Default manual block TTL presets')}
                  currentValue={defaultTtlSeconds}
                  onSelectPreset={(seconds) =>
                    form.setValue('default_ttl_seconds', seconds, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                />
              </SettingsFormGrid>
            </SettingsCard>

            <SettingsCard
              title={t('Auto-Block Rules')}
              description={t(
                'Automatically add conversations to the blacklist when request checks trigger, upstream cyber abuse errors occur, or compliance violations are flagged.'
              )}
              className='shadow-none'
            >
              <SettingsFormGrid>
                <FormField
                  control={form.control}
                  name='auto_block_on_request_filter'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Auto-block on request check match')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Automatically blacklist the conversation when a request matches the blocked keywords above.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='auto_block_on_upstream_cyber'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Auto-block on upstream cyber abuse response')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Automatically blacklist the conversation when an upstream provider returns a cyber_policy or cyber abuse rejection.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='auto_block_on_context_violation'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>
                          {t('Auto-block on Raw Context violation')}
                        </FormLabel>
                        <FormDescription>
                          {t(
                            'Automatically blacklist the associated conversation when a Raw Context record is marked as Violation during review.'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <TtlPresetsField
                  control={form.control}
                  name='auto_block_ttl_seconds'
                  label={t('Auto-block TTL (seconds)')}
                  description={t(
                    'Expiration duration in seconds for automatically created blocks. Set to 0 for permanent (default 86,400 seconds / 24 hours).'
                  )}
                  presetsAriaLabel={t('Auto-block TTL presets')}
                  currentValue={autoBlockTtlSeconds}
                  onSelectPreset={(seconds) =>
                    form.setValue('auto_block_ttl_seconds', seconds, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                />
              </SettingsFormGrid>
            </SettingsCard>

            <SettingsCard
              title={t('Protocol Cyber Abuse Response Templates')}
              description={t(
                'Customize the error message returned to clients for each API protocol. Leave blank to use the built-in upstream-compatible default with no gateway watermark.'
              )}
              className='shadow-none'
            >
              <div className='space-y-5'>
                {PROTOCOL_TEMPLATE_FIELDS.map((templateField) => (
                  <FormField
                    key={templateField.name}
                    control={form.control}
                    name={templateField.name}
                    render={({ field }) => (
                      <FormItem>
                        <div className='flex items-center justify-between gap-2'>
                          <FormLabel>{t(templateField.labelKey)}</FormLabel>
                          <Button
                            type='button'
                            variant='outline'
                            size='xs'
                            onClick={() =>
                              form.setValue(templateField.name, '', {
                                shouldDirty: true,
                                shouldValidate: true,
                              })
                            }
                          >
                            <RotateCcw
                              data-icon='inline-start'
                              aria-hidden='true'
                            />
                            <span>{t('Reset to Default')}</span>
                          </Button>
                        </div>
                        <FormControl>
                          <Textarea
                            rows={3}
                            placeholder={templateField.placeholder}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(templateField.descriptionKey)}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}

                <CyberAbusePreviewCard
                  openaiMessage={openAIMessage}
                  claudeMessage={claudeMessage}
                  geminiMessage={geminiMessage}
                />
              </div>
            </SettingsCard>
          </div>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
