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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FlaskConical,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { SettingsSection } from '../components/settings-section'
import {
  getRequestPluginInstances,
  saveRequestPluginInstances,
  type PromptInjectConfig,
  type RequestPluginInstance,
} from './api'
import { PromptInjectionDryRunDialog } from './prompt-injection-dry-run-dialog'
import { PromptInjectionRuleDialog } from './prompt-injection-rule-dialog'

const PROMPT_INJECT_PLUGIN_KEY = 'prompt-inject'
const MAX_INSTANCE_NAME_RUNES = 64

function safeStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function buildCopyName(sourceName: string, copyLabel: string): string {
  const trimmed = sourceName.trim()
  const suffix = ` (${copyLabel})`
  const suffixChars = [...suffix]
  const baseChars = [...trimmed]
  if (baseChars.length + suffixChars.length <= MAX_INSTANCE_NAME_RUNES) {
    return `${trimmed}${suffix}`
  }
  const availableBaseLen = MAX_INSTANCE_NAME_RUNES - suffixChars.length
  if (availableBaseLen <= 0) {
    return [...`${trimmed}${suffix}`]
      .slice(0, MAX_INSTANCE_NAME_RUNES)
      .join('')
      .trim()
  }
  const truncatedBase = baseChars
    .slice(0, availableBaseLen)
    .join('')
    .trimEnd()
  return [
    ...`${truncatedBase || baseChars.slice(0, availableBaseLen).join('')}${suffix}`,
  ]
    .slice(0, MAX_INSTANCE_NAME_RUNES)
    .join('')
}

interface PromptInjectionPreset {
  id: string
  labelKey: string
  instance: Omit<RequestPluginInstance, 'id'>
}

const QUICK_START_PRESETS: PromptInjectionPreset[] = [
  {
    id: 'preset-system-fallback',
    labelKey: 'Default system prompt',
    instance: {
      name: 'Default system prompt',
      plugin: PROMPT_INJECT_PLUGIN_KEY,
      enabled: true,
      global: true,
      groups: [],
      models: [],
      config: {
        target: 'system',
        mode: 'fallback',
        templateVariables: true,
        content:
          'Today is {{date}}. You are assisting {{username}} via {{model}}. Be accurate and concise.',
      } satisfies PromptInjectConfig,
    },
  },
  {
    id: 'preset-user-prefix',
    labelKey: 'Workspace context prefix',
    instance: {
      name: 'Workspace context prefix',
      plugin: PROMPT_INJECT_PLUGIN_KEY,
      enabled: true,
      global: false,
      groups: [],
      models: [],
      config: {
        target: 'user_prefix',
        mode: 'prepend',
        separator: '\n\n',
        templateVariables: true,
        content: '[Group: {{group}} | Model: {{model}} | Date: {{date}}]',
      } satisfies PromptInjectConfig,
    },
  },
  {
    id: 'preset-user-suffix',
    labelKey: 'Strict citation suffix',
    instance: {
      name: 'Strict citation suffix',
      plugin: PROMPT_INJECT_PLUGIN_KEY,
      enabled: true,
      global: true,
      groups: [],
      models: [],
      config: {
        target: 'user_suffix',
        mode: 'append',
        separator: '\n\n',
        templateVariables: true,
        content: 'Keep responses factual and clearly state any uncertainty.',
      } satisfies PromptInjectConfig,
    },
  },
]

function mergePromptInjectInstances(
  allInstances: RequestPluginInstance[],
  nextPromptInject: RequestPluginInstance[]
): RequestPluginInstance[] {
  const hasExistingPromptInject = allInstances.some(
    (item) => item.plugin === PROMPT_INJECT_PLUGIN_KEY
  )
  if (!hasExistingPromptInject) {
    return [...allInstances, ...nextPromptInject]
  }
  let cursor = 0
  const merged: RequestPluginInstance[] = []
  let lastPromptInjectIndex = -1
  for (const item of allInstances) {
    if (item.plugin !== PROMPT_INJECT_PLUGIN_KEY) {
      merged.push(item)
      continue
    }
    if (cursor < nextPromptInject.length) {
      lastPromptInjectIndex = merged.length
      merged.push(nextPromptInject[cursor])
      cursor += 1
    }
  }
  if (cursor < nextPromptInject.length) {
    const remaining = nextPromptInject.slice(cursor)
    const insertAt =
      lastPromptInjectIndex >= 0 ? lastPromptInjectIndex + 1 : merged.length
    merged.splice(insertAt, 0, ...remaining)
  }
  return merged
}

function generateInstanceId(
  name: string,
  allInstances: RequestPluginInstance[]
): string {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
  const base = slug ? `prompt-inject-${slug}` : 'prompt-inject'
  const existing = new Set(
    allInstances
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id))
  )
  if (!existing.has(base)) return base
  let suffix = 2
  while (existing.has(`${base}-${suffix}`)) {
    suffix += 1
  }
  return `${base}-${suffix}`
}

function getTargetLabelKey(target: unknown): string {
  if (target === 'user_prefix') return 'User prefix'
  if (target === 'user_suffix') return 'User suffix'
  return 'System prompt'
}

function getModeLabelKey(mode: unknown): string {
  if (mode === 'prepend') return 'Prepend'
  if (mode === 'append') return 'Append'
  if (mode === 'replace') return 'Replace'
  return 'Fallback'
}

export function PromptInjectionSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [dialogInstance, setDialogInstance] =
    useState<RequestPluginInstance | null>(null)
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false)

  const [dryRunInstance, setDryRunInstance] =
    useState<RequestPluginInstance | null>(null)
  const [dryRunOpen, setDryRunOpen] = useState(false)

  const [deleteIndex, setDeleteIndex] = useState<number | null>(null)

  const instancesQuery = useQuery({
    queryKey: ['request-plugin-instances'],
    queryFn: getRequestPluginInstances,
  })

  const allInstances = useMemo(
    () => instancesQuery.data ?? [],
    [instancesQuery.data]
  )
  const promptInjectInstances = useMemo(
    () =>
      allInstances.filter((item) => item.plugin === PROMPT_INJECT_PLUGIN_KEY),
    [allInstances]
  )

  const saveMutation = useMutation({
    mutationFn: saveRequestPluginInstances,
    onSuccess: (saved) => {
      queryClient.setQueryData(['request-plugin-instances'], saved)
      toast.success(t('Prompt injection policies saved'))
    },
    onError: (err) => {
      toast.error(
        getServerErrorMessage(
          err,
          t('Failed to save prompt injection policies')
        )
      )
    },
  })

  const persistPromptInjectList = async (nextList: RequestPluginInstance[]) => {
    const merged = mergePromptInjectInstances(allInstances, nextList)
    await saveMutation.mutateAsync(merged)
  }

  const openNewDialog = (preset?: PromptInjectionPreset) => {
    setEditingIndex(null)
    if (preset) {
      setDialogInstance({
        ...preset.instance,
        config: { ...preset.instance.config },
      })
    } else {
      setDialogInstance({
        name: '',
        plugin: PROMPT_INJECT_PLUGIN_KEY,
        enabled: true,
        global: true,
        groups: [],
        models: [],
        config: {
          target: 'system',
          mode: 'fallback',
          templateVariables: true,
          content: '',
        } satisfies PromptInjectConfig,
      })
    }
    setRuleDialogOpen(true)
  }

  const openEditDialog = (index: number) => {
    const target = promptInjectInstances[index]
    if (!target) return
    setEditingIndex(index)
    setDialogInstance(target)
    setRuleDialogOpen(true)
  }

  const handleSaveDialog = async (nextInstance: RequestPluginInstance) => {
    const ensuredId =
      nextInstance.id?.trim() ||
      generateInstanceId(nextInstance.name, allInstances)
    const normalized: RequestPluginInstance = {
      ...nextInstance,
      id: ensuredId,
      plugin: PROMPT_INJECT_PLUGIN_KEY,
    }
    const nextList = [...promptInjectInstances]
    if (
      editingIndex !== null &&
      editingIndex >= 0 &&
      editingIndex < nextList.length
    ) {
      nextList[editingIndex] = normalized
    } else {
      nextList.push(normalized)
    }
    try {
      await persistPromptInjectList(nextList)
      setRuleDialogOpen(false)
      setDialogInstance(null)
      setEditingIndex(null)
    } catch {
      // Handled by saveMutation.onError; keep the dialog open so the user can fix and retry.
    }
  }

  const handleToggleEnabled = (index: number, checked: boolean) => {
    const nextList = promptInjectInstances.map((item, idx) =>
      idx === index ? { ...item, enabled: checked } : item
    )
    void persistPromptInjectList(nextList).catch(() => undefined)
  }

  const handleMove = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= promptInjectInstances.length) return
    const nextList = [...promptInjectInstances]
    const [moved] = nextList.splice(index, 1)
    nextList.splice(nextIndex, 0, moved)
    void persistPromptInjectList(nextList).catch(() => undefined)
  }

  const handleDuplicate = (index: number) => {
    const source = promptInjectInstances[index]
    if (!source) return
    const copyName = buildCopyName(source.name, t('Copy'))
    const duplicated: RequestPluginInstance = {
      ...source,
      id: generateInstanceId(copyName, allInstances),
      name: copyName,
      groups: [...safeStringList(source.groups)],
      models: [...safeStringList(source.models)],
      config: source.config ? structuredClone(source.config) : undefined,
    }
    const nextList = [...promptInjectInstances]
    nextList.splice(index + 1, 0, duplicated)
    void persistPromptInjectList(nextList).catch(() => undefined)
  }

  const handleConfirmDelete = async () => {
    if (deleteIndex === null) return
    const nextList = promptInjectInstances.filter(
      (_, idx) => idx !== deleteIndex
    )
    try {
      await persistPromptInjectList(nextList)
      setDeleteIndex(null)
    } catch {
      // Handled by saveMutation.onError.
    }
  }

  const openDryRun = (instance: RequestPluginInstance) => {
    setDryRunInstance(instance)
    setDryRunOpen(true)
  }

  const deleteTarget =
    deleteIndex !== null ? promptInjectInstances[deleteIndex] : null

  return (
    <>
      <SettingsSection title={t('Prompt injection')}>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Inject or override system and user prompts across requests with scope filters, template variables, and channel bindings.'
            )}
          </p>
          <Button
            type='button'
            size='sm'
            onClick={() => openNewDialog()}
            disabled={instancesQuery.isLoading || saveMutation.isPending}
          >
            <Plus className='mr-1.5 size-4' aria-hidden='true' />
            {t('Add policy')}
          </Button>
        </div>
        {instancesQuery.isLoading && (
          <LoadingState message={t('Loading prompt injection policies...')} />
        )}

        {instancesQuery.isError && (
          <ErrorState
            title={t('Failed to load prompt injection policies')}
            description={getServerErrorMessage(
              instancesQuery.error,
              t('Unable to fetch request plugin instances')
            )}
            onRetry={() => void instancesQuery.refetch()}
          />
        )}

        {!instancesQuery.isLoading && !instancesQuery.isError && (
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center gap-2 rounded-lg border p-3'>
              <span className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                <Sparkles className='size-3.5' aria-hidden='true' />
                {t('Quick-start presets:')}
              </span>
              {QUICK_START_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 text-xs'
                  onClick={() => openNewDialog(preset)}
                  disabled={saveMutation.isPending}
                >
                  {t(preset.labelKey)}
                </Button>
              ))}
            </div>

            {promptInjectInstances.length === 0 ? (
              <div className='text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm'>
                {t(
                  'No prompt injection policies configured yet. Add a policy or start from a preset above.'
                )}
              </div>
            ) : (
              <div className='space-y-3'>
                {promptInjectInstances.map((instance, index) => {
                  const cfg = (instance.config ??
                    {}) as Partial<PromptInjectConfig>
                  const instanceGroups = safeStringList(instance.groups)
                  const instanceModels = safeStringList(instance.models)
                  const subRuleCount = Array.isArray(cfg.rules)
                    ? cfg.rules.length
                    : 0
                  const key = instance.id || `${instance.name}-${index}`
                  let scopeBadgeVariant: 'default' | 'secondary' | 'outline' =
                    'outline'
                  let scopeBadgeLabel = t('Channel-bound')
                  if (instanceGroups.length > 0) {
                    scopeBadgeVariant = 'secondary'
                    scopeBadgeLabel = t('Group-scoped')
                  } else if (instance.global) {
                    scopeBadgeVariant = 'default'
                    scopeBadgeLabel = t('Global')
                  }

                  return (
                    <div key={key} className='space-y-3 rounded-lg border p-4'>
                      <div className='flex flex-wrap items-start justify-between gap-3'>
                        <div className='min-w-0 flex-1 space-y-1.5'>
                          <div className='flex flex-wrap items-center gap-2'>
                            <Badge variant='outline'>#{index + 1}</Badge>
                            <span className='font-medium'>{instance.name}</span>
                            <Badge variant='secondary'>
                              {t(getTargetLabelKey(cfg.target))}
                            </Badge>
                            <Badge variant='outline'>
                              {t(getModeLabelKey(cfg.mode))}
                            </Badge>
                            <Badge variant={scopeBadgeVariant}>
                              {scopeBadgeLabel}
                            </Badge>
                            {subRuleCount > 0 && (
                              <Badge variant='secondary'>
                                {t('{{count}} sub-rules', {
                                  count: subRuleCount,
                                })}
                              </Badge>
                            )}
                          </div>

                          <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
                            {instanceGroups.length > 0 && (
                              <span>
                                {t('Groups')}: {instanceGroups.join(', ')}
                              </span>
                            )}
                            {instanceModels.length > 0 && (
                              <span>
                                {t('Models')}: {instanceModels.join(', ')}
                              </span>
                            )}
                            {cfg.modelPattern && (
                              <span>
                                {t('Pattern')}: {cfg.modelPattern}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className='flex flex-wrap items-center gap-1'>
                          <Switch
                            aria-label={t('Toggle {{name}}', {
                              name: instance.name,
                            })}
                            checked={instance.enabled}
                            onCheckedChange={(checked) =>
                              handleToggleEnabled(index, checked)
                            }
                            disabled={saveMutation.isPending}
                          />
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Move {{name}} up', {
                              name: instance.name,
                            })}
                            onClick={() => handleMove(index, -1)}
                            disabled={saveMutation.isPending || index === 0}
                          >
                            <ArrowUp className='size-4' aria-hidden='true' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Move {{name}} down', {
                              name: instance.name,
                            })}
                            onClick={() => handleMove(index, 1)}
                            disabled={
                              saveMutation.isPending ||
                              index === promptInjectInstances.length - 1
                            }
                          >
                            <ArrowDown className='size-4' aria-hidden='true' />
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => openDryRun(instance)}
                          >
                            <FlaskConical
                              className='mr-1.5 size-3.5'
                              aria-hidden='true'
                            />
                            {t('Dry run')}
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Edit {{name}}', {
                              name: instance.name,
                            })}
                            onClick={() => openEditDialog(index)}
                            disabled={saveMutation.isPending}
                          >
                            <Pencil className='size-4' aria-hidden='true' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Duplicate {{name}}', {
                              name: instance.name,
                            })}
                            onClick={() => handleDuplicate(index)}
                            disabled={saveMutation.isPending}
                          >
                            <Copy className='size-4' aria-hidden='true' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            aria-label={t('Delete {{name}}', {
                              name: instance.name,
                            })}
                            onClick={() => setDeleteIndex(index)}
                            disabled={saveMutation.isPending}
                          >
                            <Trash2
                              className='text-destructive size-4'
                              aria-hidden='true'
                            />
                          </Button>
                        </div>
                      </div>

                      {cfg.content && (
                        <p className='bg-muted/50 text-muted-foreground line-clamp-2 rounded-md px-3 py-2 font-mono text-xs'>
                          {cfg.content}
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </SettingsSection>

      <PromptInjectionRuleDialog
        open={ruleDialogOpen}
        onOpenChange={setRuleDialogOpen}
        initialInstance={dialogInstance}
        onSave={handleSaveDialog}
        isSaving={saveMutation.isPending}
      />

      <PromptInjectionDryRunDialog
        open={dryRunOpen}
        onOpenChange={setDryRunOpen}
        instance={dryRunInstance}
      />

      <ConfirmDialog
        open={deleteIndex !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteIndex(null)
        }}
        title={t('Delete prompt injection policy')}
        desc={t(
          'Are you sure you want to delete "{{name}}"? This action cannot be undone.',
          { name: deleteTarget?.name ?? '' }
        )}
        confirmText={t('Delete')}
        destructive
        isLoading={saveMutation.isPending}
        handleConfirm={() => void handleConfirmDelete()}
      />
    </>
  )
}
