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
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getGroups } from '@/features/users/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  PromptInjectConfig,
  PromptInjectMode,
  PromptInjectRule,
  PromptInjectTarget,
  RequestPluginInstance,
} from './api'

const TEMPLATE_VARIABLES = [
  '{{date}}',
  '{{datetime}}',
  '{{model}}',
  '{{upstream_model}}',
  '{{group}}',
  '{{username}}',
  '{{token_name}}',
  '{{channel_id}}',
] as const

type TriStateBoolean = 'inherit' | 'true' | 'false'
type OptionalTargetValue = 'inherit' | PromptInjectTarget
type OptionalModeValue = 'inherit' | PromptInjectMode
type PrimarySeparatorMode = 'default' | 'empty' | 'newline' | 'space' | 'custom'
type SubRuleSeparatorMode =
  | 'inherit'
  | 'empty'
  | 'double_newline'
  | 'newline'
  | 'space'
  | 'custom'

interface DraftRule {
  _key: string
  id: string
  name: string
  enabled: boolean
  target: OptionalTargetValue
  mode: OptionalModeValue
  content: string
  separatorMode: SubRuleSeparatorMode
  customSeparator: string
  templateVariables: TriStateBoolean
  groups: string[]
  groupsInput: string
  models: string[]
  modelsInput: string
  modelPattern: string
  tokenIdsText: string
  userIdsText: string
}

interface PromptInjectionRuleDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialInstance: RequestPluginInstance | null
  onSave: (instance: RequestPluginInstance) => Promise<void> | void
  isSaving?: boolean
}

let draftCounter = 0

function nextDraftKey(prefix: string): string {
  draftCounter += 1
  return `${prefix}-${draftCounter}`
}

function asTarget(
  value: unknown,
  fallback: PromptInjectTarget
): PromptInjectTarget {
  if (
    value === 'system' ||
    value === 'user_prefix' ||
    value === 'user_suffix'
  ) {
    return value
  }
  return fallback
}

function asMode(value: unknown, fallback: PromptInjectMode): PromptInjectMode {
  if (
    value === 'fallback' ||
    value === 'prepend' ||
    value === 'append' ||
    value === 'replace'
  ) {
    return value
  }
  return fallback
}

function asOptionalTarget(value: unknown): OptionalTargetValue {
  if (
    value === 'system' ||
    value === 'user_prefix' ||
    value === 'user_suffix'
  ) {
    return value
  }
  return 'inherit'
}

function asOptionalMode(value: unknown): OptionalModeValue {
  if (
    value === 'fallback' ||
    value === 'prepend' ||
    value === 'append' ||
    value === 'replace'
  ) {
    return value
  }
  return 'inherit'
}

function splitPrimarySeparator(value: unknown): {
  mode: PrimarySeparatorMode
  custom: string
} {
  if (value === undefined || value === null || value === '\n\n') {
    return { mode: 'default', custom: '' }
  }
  if (value === '') return { mode: 'empty', custom: '' }
  if (value === '\n') return { mode: 'newline', custom: '' }
  if (value === ' ') return { mode: 'space', custom: '' }
  if (typeof value === 'string') return { mode: 'custom', custom: value }
  return { mode: 'default', custom: '' }
}

function resolvePrimarySeparator(
  mode: PrimarySeparatorMode,
  custom: string,
  hadDoubleNewline: boolean
): string | undefined {
  if (mode === 'empty') return ''
  if (mode === 'newline') return '\n'
  if (mode === 'space') return ' '
  if (mode === 'custom') return custom
  return hadDoubleNewline ? '\n\n' : undefined
}

function splitSubRuleSeparator(value: unknown): {
  mode: SubRuleSeparatorMode
  custom: string
} {
  if (value === undefined || value === null) {
    return { mode: 'inherit', custom: '' }
  }
  if (value === '') return { mode: 'empty', custom: '' }
  if (value === '\n\n') return { mode: 'double_newline', custom: '' }
  if (value === '\n') return { mode: 'newline', custom: '' }
  if (value === ' ') return { mode: 'space', custom: '' }
  if (typeof value === 'string') return { mode: 'custom', custom: value }
  return { mode: 'inherit', custom: '' }
}

function resolveSubRuleSeparator(
  mode: SubRuleSeparatorMode,
  custom: string
): string | undefined {
  if (mode === 'inherit') return undefined
  if (mode === 'empty') return ''
  if (mode === 'double_newline') return '\n\n'
  if (mode === 'newline') return '\n'
  if (mode === 'space') return ' '
  return custom
}

function isPrimarySeparatorMode(value: unknown): value is PrimarySeparatorMode {
  return (
    value === 'default' ||
    value === 'empty' ||
    value === 'newline' ||
    value === 'space' ||
    value === 'custom'
  )
}

function isSubRuleSeparatorMode(value: unknown): value is SubRuleSeparatorMode {
  return (
    value === 'inherit' ||
    value === 'empty' ||
    value === 'double_newline' ||
    value === 'newline' ||
    value === 'space' ||
    value === 'custom'
  )
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

function mergePendingTags(existing: string[], rawInput: string): string[] {
  const candidates = rawInput
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (candidates.length === 0) return existing
  const next = [...existing]
  for (const candidate of candidates) {
    if (!next.includes(candidate)) {
      next.push(candidate)
    }
  }
  return next
}

function formatNumberList(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .filter(
      (item): item is number =>
        typeof item === 'number' && Number.isFinite(item)
    )
    .join(', ')
}

function parseNumberList(raw: string): number[] {
  const seen = new Set<number>()
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const num = Number(trimmed)
    if (Number.isInteger(num) && num > 0) {
      seen.add(num)
    }
  }
  return [...seen]
}

function toTriState(value: unknown): TriStateBoolean {
  if (value === true) return 'true'
  if (value === false) return 'false'
  return 'inherit'
}

function fromTriState(value: TriStateBoolean): boolean | undefined {
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

function insertTokenAtCursor(
  currentValue: string,
  token: string,
  textarea: HTMLTextAreaElement | null
): string {
  if (!textarea || document.activeElement !== textarea) {
    const next = `${currentValue}${token}`
    if (textarea) {
      requestAnimationFrame(() => {
        textarea.focus()
        textarea.setSelectionRange(next.length, next.length)
      })
    }
    return next
  }
  const start = textarea.selectionStart ?? currentValue.length
  const end = textarea.selectionEnd ?? currentValue.length
  const next = `${currentValue.slice(0, start)}${token}${currentValue.slice(end)}`
  requestAnimationFrame(() => {
    textarea.focus()
    const caret = start + token.length
    textarea.setSelectionRange(caret, caret)
  })
  return next
}

function TagListField(props: {
  id: string
  label: string
  placeholder: string
  values: string[]
  onChange: (next: string[]) => void
  inputValue?: string
  onInputValueChange?: (next: string) => void
  suggestions?: string[]
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [uncontrolledInput, setUncontrolledInput] = useState('')
  const inputValue = props.inputValue ?? uncontrolledInput
  const setInputValue = props.onInputValueChange ?? setUncontrolledInput

  const addTags = (raw: string) => {
    const next = mergePendingTags(props.values, raw)
    if (next.length === props.values.length && !raw.trim()) return
    if (next.length !== props.values.length) {
      props.onChange(next)
    }
    setInputValue('')
  }

  const removeTag = (value: string) => {
    props.onChange(props.values.filter((item) => item !== value))
  }

  const toggleSuggestion = (suggestion: string) => {
    if (props.values.includes(suggestion)) {
      removeTag(suggestion)
      return
    }
    props.onChange([...props.values, suggestion])
  }

  return (
    <div className='space-y-2'>
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className='flex gap-2'>
        <Input
          id={props.id}
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault()
              addTags(inputValue)
            }
          }}
          placeholder={props.placeholder}
          disabled={props.disabled}
        />
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => addTags(inputValue)}
          disabled={props.disabled || !inputValue.trim()}
        >
          {t('Add')}
        </Button>
      </div>
      {props.values.length > 0 && (
        <div className='flex flex-wrap gap-1.5'>
          {props.values.map((tag) => (
            <Badge key={tag} variant='secondary' className='gap-1 pr-1'>
              <span>{tag}</span>
              <button
                type='button'
                aria-label={t('Remove {{item}}', { item: tag })}
                onClick={() => removeTag(tag)}
                disabled={props.disabled}
                className='text-muted-foreground hover:text-foreground rounded-xs p-0.5'
              >
                <X className='size-3' aria-hidden='true' />
              </button>
            </Badge>
          ))}
        </div>
      )}
      {props.suggestions && props.suggestions.length > 0 && (
        <div className='flex flex-wrap items-center gap-1.5'>
          <span className='text-muted-foreground text-xs'>
            {t('Available:')}
          </span>
          {props.suggestions.map((suggestion) => {
            const selected = props.values.includes(suggestion)
            return (
              <Button
                key={suggestion}
                type='button'
                variant={selected ? 'default' : 'outline'}
                size='sm'
                className='h-6 px-2 text-xs'
                onClick={() => toggleSuggestion(suggestion)}
                disabled={props.disabled}
              >
                {suggestion}
              </Button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function createDraftRule(rule?: PromptInjectRule): DraftRule {
  const sep = splitSubRuleSeparator(rule?.separator)
  return {
    _key: nextDraftKey('subrule'),
    id: typeof rule?.id === 'string' ? rule.id : '',
    name: typeof rule?.name === 'string' ? rule.name : '',
    enabled: rule?.enabled !== false,
    target: asOptionalTarget(rule?.target),
    mode: asOptionalMode(rule?.mode),
    content: typeof rule?.content === 'string' ? rule.content : '',
    separatorMode: sep.mode,
    customSeparator: sep.custom,
    templateVariables: toTriState(rule?.templateVariables),
    groups: asStringArray(rule?.groups),
    groupsInput: '',
    models: asStringArray(rule?.models),
    modelsInput: '',
    modelPattern:
      typeof rule?.modelPattern === 'string' ? rule.modelPattern : '',
    tokenIdsText: formatNumberList(rule?.tokenIds),
    userIdsText: formatNumberList(rule?.userIds),
  }
}

export function PromptInjectionRuleDialog(
  props: PromptInjectionRuleDialogProps
) {
  const { t } = useTranslation()
  const baseId = useId()

  const primaryTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const subRuleTextareaRefs = useRef<
    Record<string, HTMLTextAreaElement | null>
  >({})

  const [name, setName] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [globalScope, setGlobalScope] = useState(true)
  const [groups, setGroups] = useState<string[]>([])
  const [groupsInput, setGroupsInput] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [modelsInput, setModelsInput] = useState('')

  const [target, setTarget] = useState<PromptInjectTarget>('system')
  const [mode, setMode] = useState<PromptInjectMode>('fallback')
  const [content, setContent] = useState('')
  const [separatorMode, setSeparatorMode] =
    useState<PrimarySeparatorMode>('default')
  const [customSeparator, setCustomSeparator] = useState('')
  const [templateVariables, setTemplateVariables] = useState(true)
  const [modelPattern, setModelPattern] = useState('')
  const [tokenIdsText, setTokenIdsText] = useState('')
  const [userIdsText, setUserIdsText] = useState('')
  const [notice, setNotice] = useState('')
  const [rules, setRules] = useState<DraftRule[]>([])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const groupsQuery = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: props.open,
    meta: { errorToast: false },
  })
  const availableGroups = useMemo(
    () => (Array.isArray(groupsQuery.data?.data) ? groupsQuery.data.data : []),
    [groupsQuery.data]
  )

  const effectiveGroups = useMemo(
    () => mergePendingTags(groups, groupsInput),
    [groups, groupsInput]
  )
  const hasSelectedGroups = effectiveGroups.length > 0

  const handleGroupsChange = (next: string[]) => {
    setGroups(next)
    if (next.length > 0) {
      setGlobalScope(false)
    } else if (groups.length > 0 && !groupsInput.trim()) {
      setGlobalScope(true)
    }
  }

  useEffect(() => {
    if (!props.open) return
    const instance = props.initialInstance
    const config = (instance?.config ?? {}) as Record<string, unknown>

    const initialGroups = asStringArray(instance?.groups)
    setName(instance?.name ?? '')
    setEnabled(instance ? instance.enabled : true)
    setGlobalScope(
      instance ? instance.global && initialGroups.length === 0 : true
    )
    setGroups(initialGroups)
    setGroupsInput('')
    setModels(asStringArray(instance?.models))
    setModelsInput('')

    setTarget(asTarget(config.target, 'system'))
    setMode(asMode(config.mode, 'fallback'))
    setContent(typeof config.content === 'string' ? config.content : '')
    const sep = splitPrimarySeparator(config.separator)
    setSeparatorMode(sep.mode)
    setCustomSeparator(sep.custom)
    setTemplateVariables(config.templateVariables !== false)
    setModelPattern(
      typeof config.modelPattern === 'string' ? config.modelPattern : ''
    )
    setTokenIdsText(formatNumberList(config.tokenIds))
    setUserIdsText(formatNumberList(config.userIds))
    setNotice(typeof config.notice === 'string' ? config.notice : '')

    const rawRules = Array.isArray(config.rules) ? config.rules : []
    setRules(
      rawRules
        .filter(
          (item): item is PromptInjectRule =>
            typeof item === 'object' && item !== null
        )
        .map((item) => createDraftRule(item))
    )
    setErrorMessage(null)
  }, [props.open, props.initialInstance])

  const targetItems = useMemo(
    () => [
      { value: 'system', label: t('System prompt') },
      { value: 'user_prefix', label: t('Prepend to first user message') },
      { value: 'user_suffix', label: t('Append to last user message') },
    ],
    [t]
  )

  const modeItems = useMemo(
    () => [
      { value: 'fallback', label: t('Fallback (only if empty)') },
      { value: 'prepend', label: t('Prepend') },
      { value: 'append', label: t('Append') },
      { value: 'replace', label: t('Replace') },
    ],
    [t]
  )

  const subRuleTargetItems = useMemo(
    () => [
      { value: 'inherit', label: t('Inherit from policy') },
      ...targetItems,
    ],
    [t, targetItems]
  )

  const subRuleModeItems = useMemo(
    () => [{ value: 'inherit', label: t('Inherit from policy') }, ...modeItems],
    [t, modeItems]
  )

  const primarySeparatorItems = useMemo(
    () => [
      { value: 'default', label: t('Default (blank line)') },
      { value: 'empty', label: t('None (empty string)') },
      { value: 'newline', label: t('Single newline') },
      { value: 'space', label: t('Space') },
      { value: 'custom', label: t('Custom') },
    ],
    [t]
  )

  const subRuleSeparatorItems = useMemo(
    () => [
      { value: 'inherit', label: t('Inherit from policy') },
      { value: 'empty', label: t('None (empty string)') },
      { value: 'double_newline', label: t('Blank line') },
      { value: 'newline', label: t('Single newline') },
      { value: 'space', label: t('Space') },
      { value: 'custom', label: t('Custom') },
    ],
    [t]
  )

  const triStateItems = useMemo(
    () => [
      { value: 'inherit', label: t('Inherit from policy') },
      { value: 'true', label: t('Enabled') },
      { value: 'false', label: t('Disabled') },
    ],
    [t]
  )

  const updateRule = (key: string, patch: Partial<DraftRule>) => {
    setRules((prev) =>
      prev.map((rule) => (rule._key === key ? { ...rule, ...patch } : rule))
    )
  }

  const moveRule = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= rules.length) return
    setRules((prev) => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(nextIndex, 0, moved)
      return next
    })
  }

  const removeRule = (key: string) => {
    setRules((prev) => prev.filter((rule) => rule._key !== key))
  }

  const addSubRule = () => {
    setRules((prev) => [...prev, createDraftRule()])
  }

  const handleSubmit = async () => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setErrorMessage(t('Policy name is required'))
      return
    }

    const emptySubRule = rules.find((rule) => !rule.content.trim())
    if (emptySubRule) {
      setErrorMessage(t('Each sub-rule must have non-empty prompt content'))
      return
    }

    if (!content.trim() && rules.length === 0) {
      setErrorMessage(
        t('Prompt content is required unless at least one sub-rule is defined')
      )
      return
    }

    setErrorMessage(null)

    const existingConfig = (props.initialInstance?.config ?? {}) as Record<
      string,
      unknown
    >
    const nextConfig: Record<string, unknown> = {
      ...existingConfig,
      target,
      mode,
      content,
      templateVariables,
    } satisfies Partial<PromptInjectConfig> & Record<string, unknown>

    const resolvedPrimarySeparator = resolvePrimarySeparator(
      separatorMode,
      customSeparator,
      existingConfig.separator === '\n\n'
    )
    if (resolvedPrimarySeparator !== undefined) {
      nextConfig.separator = resolvedPrimarySeparator
    } else {
      delete nextConfig.separator
    }

    if (modelPattern.trim()) {
      nextConfig.modelPattern = modelPattern.trim()
    } else {
      delete nextConfig.modelPattern
    }

    const parsedTokenIds = parseNumberList(tokenIdsText)
    if (parsedTokenIds.length > 0) {
      nextConfig.tokenIds = parsedTokenIds
    } else {
      delete nextConfig.tokenIds
    }

    const parsedUserIds = parseNumberList(userIdsText)
    if (parsedUserIds.length > 0) {
      nextConfig.userIds = parsedUserIds
    } else {
      delete nextConfig.userIds
    }

    if (notice.trim()) {
      nextConfig.notice = notice.trim()
    } else {
      delete nextConfig.notice
    }

    if (rules.length > 0) {
      nextConfig.rules = rules.map((rule, index): PromptInjectRule => {
        const built: PromptInjectRule = {
          id: rule.id.trim() || `rule-${index + 1}`,
          enabled: rule.enabled,
          content: rule.content,
        }
        if (rule.name.trim()) built.name = rule.name.trim()
        if (rule.target !== 'inherit') built.target = rule.target
        if (rule.mode !== 'inherit') built.mode = rule.mode
        const resolvedSubRuleSep = resolveSubRuleSeparator(
          rule.separatorMode,
          rule.customSeparator
        )
        if (resolvedSubRuleSep !== undefined) {
          built.separator = resolvedSubRuleSep
        }
        const tri = fromTriState(rule.templateVariables)
        if (tri !== undefined) built.templateVariables = tri
        const rGroups = mergePendingTags(rule.groups, rule.groupsInput)
        const rModels = mergePendingTags(rule.models, rule.modelsInput)
        if (rGroups.length > 0) built.groups = rGroups
        if (rModels.length > 0) built.models = rModels
        if (rule.modelPattern.trim()) {
          built.modelPattern = rule.modelPattern.trim()
        }
        const rTokens = parseNumberList(rule.tokenIdsText)
        if (rTokens.length > 0) built.tokenIds = rTokens
        const rUsers = parseNumberList(rule.userIdsText)
        if (rUsers.length > 0) built.userIds = rUsers
        return built
      })
    } else {
      delete nextConfig.rules
    }

    const committedGroups = mergePendingTags(groups, groupsInput)
    const committedModels = mergePendingTags(models, modelsInput)

    const nextInstance: RequestPluginInstance = {
      id: props.initialInstance?.id,
      name: trimmedName,
      plugin: 'prompt-inject',
      enabled,
      global: committedGroups.length > 0 ? false : globalScope,
      groups: committedGroups,
      models: committedModels,
      config: nextConfig,
    }

    try {
      await props.onSave(nextInstance)
    } catch {
      // Save errors are surfaced by the caller; prevent unhandled rejections.
    }
  }

  const dialogTitle = props.initialInstance?.id
    ? t('Edit prompt injection policy')
    : t('Add prompt injection policy')

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={dialogTitle}
      description={t(
        'Configure system or user prompt injection rules, scope filters, template variables, and ordered sub-rules.'
      )}
      contentClassName='sm:max-w-3xl'
      bodyClassName='max-h-[72vh] space-y-5 overflow-y-auto pr-1'
      footer={
        <div className='flex w-full justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
            disabled={props.isSaving}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => void handleSubmit()}
            disabled={props.isSaving}
          >
            {props.isSaving ? t('Saving...') : t('Save policy')}
          </Button>
        </div>
      }
    >
      {errorMessage && (
        <Alert variant='destructive'>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor={`${baseId}-name`}>{t('Policy name')}</Label>
          <Input
            id={`${baseId}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('e.g. Global brand system prompt')}
            disabled={props.isSaving}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor={`${baseId}-notice`}>{t('Audit notice')}</Label>
          <Input
            id={`${baseId}-notice`}
            value={notice}
            onChange={(event) => setNotice(event.target.value)}
            placeholder={t('Optional short label recorded in request logs')}
            disabled={props.isSaving}
          />
        </div>
      </div>

      <div className='grid gap-4 rounded-lg border p-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between gap-3'>
          <div>
            <Label htmlFor={`${baseId}-enabled`}>{t('Enabled')}</Label>
            <p className='text-muted-foreground text-xs'>
              {t('Turn this policy on or off without deleting it.')}
            </p>
          </div>
          <Switch
            id={`${baseId}-enabled`}
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={props.isSaving}
          />
        </div>

        <div className='flex items-center justify-between gap-3'>
          <div>
            <Label htmlFor={`${baseId}-global`}>{t('Global policy')}</Label>
            <p className='text-muted-foreground text-xs'>
              {hasSelectedGroups
                ? t(
                    'Restricted to selected groups; clear groups to switch between global and channel-bound scope.'
                  )
                : t(
                    'Apply across all channels unless bound selectively per channel.'
                  )}
            </p>
          </div>
          <Switch
            id={`${baseId}-global`}
            checked={hasSelectedGroups ? false : globalScope}
            onCheckedChange={setGlobalScope}
            disabled={props.isSaving || hasSelectedGroups}
          />
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <TagListField
          id={`${baseId}-groups`}
          label={t('Groups')}
          placeholder={t('Add group name and press Enter')}
          values={groups}
          onChange={handleGroupsChange}
          inputValue={groupsInput}
          onInputValueChange={setGroupsInput}
          suggestions={availableGroups}
          disabled={props.isSaving}
        />
        <TagListField
          id={`${baseId}-models`}
          label={t('Models')}
          placeholder={t('Add model name and press Enter')}
          values={models}
          onChange={setModels}
          inputValue={modelsInput}
          onInputValueChange={setModelsInput}
          disabled={props.isSaving}
        />
      </div>

      <div className='space-y-4 rounded-lg border p-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h4 className='text-sm font-medium'>{t('Primary injection rule')}</h4>
          <div className='flex items-center gap-2'>
            <Label htmlFor={`${baseId}-template-vars`} className='text-xs'>
              {t('Template variables')}
            </Label>
            <Switch
              id={`${baseId}-template-vars`}
              checked={templateVariables}
              onCheckedChange={setTemplateVariables}
              disabled={props.isSaving}
            />
          </div>
        </div>

        <div className='grid gap-4 sm:grid-cols-3'>
          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-target`}>{t('Target')}</Label>
            <Select
              items={targetItems}
              value={target}
              onValueChange={(value) => {
                if (value) setTarget(asTarget(value, 'system'))
              }}
              disabled={props.isSaving}
            >
              <SelectTrigger id={`${baseId}-target`} className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {targetItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-mode`}>{t('Mode')}</Label>
            <Select
              items={modeItems}
              value={mode}
              onValueChange={(value) => {
                if (value) setMode(asMode(value, 'fallback'))
              }}
              disabled={props.isSaving}
            >
              <SelectTrigger id={`${baseId}-mode`} className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {modeItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-separator`}>{t('Separator')}</Label>
            <Select
              items={primarySeparatorItems}
              value={separatorMode}
              onValueChange={(value) => {
                if (isPrimarySeparatorMode(value)) {
                  setSeparatorMode(value)
                }
              }}
              disabled={props.isSaving}
            >
              <SelectTrigger id={`${baseId}-separator`} className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {primarySeparatorItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {separatorMode === 'custom' && (
              <Input
                aria-label={t('Custom separator')}
                value={customSeparator}
                onChange={(event) => setCustomSeparator(event.target.value)}
                placeholder={t('Enter custom separator')}
                disabled={props.isSaving}
              />
            )}
          </div>
        </div>

        <div className='grid gap-4 sm:grid-cols-3'>
          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-model-pattern`}>
              {t('Model pattern (regex / glob)')}
            </Label>
            <Input
              id={`${baseId}-model-pattern`}
              value={modelPattern}
              onChange={(event) => setModelPattern(event.target.value)}
              placeholder={t('e.g. ^gpt-4.*')}
              disabled={props.isSaving}
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-token-ids`}>
              {t('Token IDs (comma-separated)')}
            </Label>
            <Input
              id={`${baseId}-token-ids`}
              value={tokenIdsText}
              onChange={(event) => setTokenIdsText(event.target.value)}
              placeholder={t('e.g. 12, 34')}
              disabled={props.isSaving}
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor={`${baseId}-user-ids`}>
              {t('User IDs (comma-separated)')}
            </Label>
            <Input
              id={`${baseId}-user-ids`}
              value={userIdsText}
              onChange={(event) => setUserIdsText(event.target.value)}
              placeholder={t('e.g. 101, 202')}
              disabled={props.isSaving}
            />
          </div>
        </div>

        <div className='space-y-2'>
          <Label htmlFor={`${baseId}-content`}>{t('Prompt content')}</Label>
          <Textarea
            ref={primaryTextareaRef}
            id={`${baseId}-content`}
            rows={4}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder={t('Enter prompt text to inject...')}
            disabled={props.isSaving}
          />
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='text-muted-foreground text-xs'>
              {t('Insert variable:')}
            </span>
            {TEMPLATE_VARIABLES.map((token) => (
              <Button
                key={token}
                type='button'
                variant='outline'
                size='sm'
                className='h-6 px-2 font-mono text-xs'
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  setContent((prev) =>
                    insertTokenAtCursor(prev, token, primaryTextareaRef.current)
                  )
                }
                disabled={props.isSaving}
              >
                {token}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className='space-y-3'>
        <div className='flex items-center justify-between gap-2'>
          <div>
            <h4 className='text-sm font-medium'>
              {t('Ordered sub-rules ({{count}})', { count: rules.length })}
            </h4>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Optional targeted sub-rules evaluated sequentially after or instead of the primary rule.'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={addSubRule}
            disabled={props.isSaving}
          >
            <Plus className='mr-1.5 size-4' aria-hidden='true' />
            {t('Add sub-rule')}
          </Button>
        </div>

        {rules.map((rule, index) => (
          <div key={rule._key} className='space-y-3 rounded-lg border p-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-1 items-center gap-2'>
                <Badge variant='outline'>#{index + 1}</Badge>
                <Input
                  aria-label={t('Sub-rule {{index}} name', {
                    index: index + 1,
                  })}
                  value={rule.name}
                  onChange={(event) =>
                    updateRule(rule._key, { name: event.target.value })
                  }
                  placeholder={t('Sub-rule name (optional)')}
                  className='max-w-xs'
                  disabled={props.isSaving}
                />
              </div>
              <div className='flex items-center gap-1.5'>
                <Switch
                  aria-label={t('Enable sub-rule {{index}}', {
                    index: index + 1,
                  })}
                  checked={rule.enabled}
                  onCheckedChange={(checked) =>
                    updateRule(rule._key, { enabled: checked })
                  }
                  disabled={props.isSaving}
                />
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Move sub-rule {{index}} up', {
                    index: index + 1,
                  })}
                  onClick={() => moveRule(index, -1)}
                  disabled={props.isSaving || index === 0}
                >
                  <ArrowUp className='size-4' aria-hidden='true' />
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Move sub-rule {{index}} down', {
                    index: index + 1,
                  })}
                  onClick={() => moveRule(index, 1)}
                  disabled={props.isSaving || index === rules.length - 1}
                >
                  <ArrowDown className='size-4' aria-hidden='true' />
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Remove sub-rule {{index}}', {
                    index: index + 1,
                  })}
                  onClick={() => removeRule(rule._key)}
                  disabled={props.isSaving}
                >
                  <Trash2
                    className='text-destructive size-4'
                    aria-hidden='true'
                  />
                </Button>
              </div>
            </div>

            <div className='grid gap-3 sm:grid-cols-4'>
              <div className='space-y-1.5'>
                <Label htmlFor={`${baseId}-subrule-${rule._key}-target`}>
                  {t('Target')}
                </Label>
                <Select
                  items={subRuleTargetItems}
                  value={rule.target}
                  onValueChange={(value) =>
                    updateRule(rule._key, { target: asOptionalTarget(value) })
                  }
                  disabled={props.isSaving}
                >
                  <SelectTrigger
                    id={`${baseId}-subrule-${rule._key}-target`}
                    className='w-full'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {subRuleTargetItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${baseId}-subrule-${rule._key}-mode`}>
                  {t('Mode')}
                </Label>
                <Select
                  items={subRuleModeItems}
                  value={rule.mode}
                  onValueChange={(value) =>
                    updateRule(rule._key, { mode: asOptionalMode(value) })
                  }
                  disabled={props.isSaving}
                >
                  <SelectTrigger
                    id={`${baseId}-subrule-${rule._key}-mode`}
                    className='w-full'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {subRuleModeItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${baseId}-subrule-${rule._key}-separator`}>
                  {t('Separator')}
                </Label>
                <Select
                  items={subRuleSeparatorItems}
                  value={rule.separatorMode}
                  onValueChange={(value) => {
                    if (isSubRuleSeparatorMode(value)) {
                      updateRule(rule._key, { separatorMode: value })
                    }
                  }}
                  disabled={props.isSaving}
                >
                  <SelectTrigger
                    id={`${baseId}-subrule-${rule._key}-separator`}
                    className='w-full'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {subRuleSeparatorItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {rule.separatorMode === 'custom' && (
                  <Input
                    aria-label={t('Sub-rule {{index}} custom separator', {
                      index: index + 1,
                    })}
                    value={rule.customSeparator}
                    onChange={(event) =>
                      updateRule(rule._key, {
                        customSeparator: event.target.value,
                      })
                    }
                    placeholder={t('Enter custom separator')}
                    disabled={props.isSaving}
                  />
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${baseId}-subrule-${rule._key}-template-vars`}>
                  {t('Template variables')}
                </Label>
                <Select
                  items={triStateItems}
                  value={rule.templateVariables}
                  onValueChange={(value) => {
                    if (
                      value === 'inherit' ||
                      value === 'true' ||
                      value === 'false'
                    ) {
                      updateRule(rule._key, { templateVariables: value })
                    }
                  }}
                  disabled={props.isSaving}
                >
                  <SelectTrigger
                    id={`${baseId}-subrule-${rule._key}-template-vars`}
                    className='w-full'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {triStateItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='grid gap-3 sm:grid-cols-2'>
              <TagListField
                id={`${baseId}-subrule-${rule._key}-groups`}
                label={t('Groups')}
                placeholder={t('Add group filter')}
                values={rule.groups}
                onChange={(next) => updateRule(rule._key, { groups: next })}
                inputValue={rule.groupsInput}
                onInputValueChange={(next) =>
                  updateRule(rule._key, { groupsInput: next })
                }
                suggestions={availableGroups}
                disabled={props.isSaving}
              />
              <TagListField
                id={`${baseId}-subrule-${rule._key}-models`}
                label={t('Models')}
                placeholder={t('Add model filter')}
                values={rule.models}
                onChange={(next) => updateRule(rule._key, { models: next })}
                inputValue={rule.modelsInput}
                onInputValueChange={(next) =>
                  updateRule(rule._key, { modelsInput: next })
                }
                disabled={props.isSaving}
              />
            </div>

            <div className='grid gap-3 sm:grid-cols-3'>
              <div className='space-y-1.5'>
                <Label>{t('Model pattern')}</Label>
                <Input
                  value={rule.modelPattern}
                  onChange={(event) =>
                    updateRule(rule._key, { modelPattern: event.target.value })
                  }
                  placeholder={t('e.g. ^claude-.*')}
                  disabled={props.isSaving}
                />
              </div>
              <div className='space-y-1.5'>
                <Label>{t('Token IDs')}</Label>
                <Input
                  value={rule.tokenIdsText}
                  onChange={(event) =>
                    updateRule(rule._key, { tokenIdsText: event.target.value })
                  }
                  placeholder={t('e.g. 12, 34')}
                  disabled={props.isSaving}
                />
              </div>
              <div className='space-y-1.5'>
                <Label>{t('User IDs')}</Label>
                <Input
                  value={rule.userIdsText}
                  onChange={(event) =>
                    updateRule(rule._key, { userIdsText: event.target.value })
                  }
                  placeholder={t('e.g. 101, 202')}
                  disabled={props.isSaving}
                />
              </div>
            </div>

            <div className='space-y-1.5'>
              <Label>{t('Sub-rule prompt content')}</Label>
              <Textarea
                ref={(el) => {
                  subRuleTextareaRefs.current[rule._key] = el
                }}
                rows={3}
                value={rule.content}
                onChange={(event) =>
                  updateRule(rule._key, { content: event.target.value })
                }
                placeholder={t('Enter prompt text for this sub-rule...')}
                disabled={props.isSaving}
              />
              <div className='flex flex-wrap items-center gap-1'>
                {TEMPLATE_VARIABLES.map((token) => (
                  <Button
                    key={token}
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-6 px-2 font-mono text-xs'
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const nextContent = insertTokenAtCursor(
                        rule.content,
                        token,
                        subRuleTextareaRefs.current[rule._key] ?? null
                      )
                      updateRule(rule._key, { content: nextContent })
                    }}
                    disabled={props.isSaving}
                  >
                    {token}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
