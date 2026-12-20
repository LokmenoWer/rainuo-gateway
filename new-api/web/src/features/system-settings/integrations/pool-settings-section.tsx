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
import { t as translate } from 'i18next'
import { Fragment, useEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

// The bounds mirror GetPoolSetting in setting/operation_setting/pool_setting.go,
// which silently replaces an out-of-range value with its default.
const poolSchema = z.object({
  pool_setting: z
    .object({
      snapshot_enabled: z.boolean(),
      snapshot_interval_seconds: z.coerce.number().int().min(5).max(300),
      snapshot_ttl_seconds: z.coerce.number().int().min(10),
      circuit_breaker_enabled: z.boolean(),
      circuit_breaker_threshold: z.coerce.number().int().min(1).max(50),
      circuit_breaker_window_seconds: z.coerce.number().int().min(5).max(600),
      circuit_breaker_open_seconds: z.coerce.number().int().min(5).max(600),
      reconcile_enabled: z.boolean(),
      reconcile_interval_minutes: z.coerce.number().int().min(1),
      reconcile_lookback_minutes: z.coerce.number().int().min(5),
      alert_enabled: z.boolean(),
      alert_min_available_accounts: z.coerce.number().int().min(0),
      alert_cooldown_seconds: z.coerce.number().int().min(30),
      bridge_min_balance: z.coerce.number().positive(),
      bridge_target_balance: z.coerce.number().positive(),
    })
    .superRefine((value, ctx) => {
      if (value.snapshot_ttl_seconds < value.snapshot_interval_seconds * 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['snapshot_ttl_seconds'],
          message: translate('Must be at least twice the snapshot interval'),
        })
      }
      if (value.bridge_target_balance <= value.bridge_min_balance) {
        ctx.addIssue({
          code: 'custom',
          path: ['bridge_target_balance'],
          message: translate('Must be greater than the balance floor'),
        })
      }
    }),
})

type PoolFormInput = z.input<typeof poolSchema>
type PoolFormValues = z.output<typeof poolSchema>
type PoolFieldName = keyof PoolFormValues['pool_setting']

export type PoolSettingsValues = {
  [K in PoolFieldName as `pool_setting.${K}`]: PoolFormValues['pool_setting'][K]
}

type PoolSwitchName = {
  [K in PoolFieldName]: PoolFormValues['pool_setting'][K] extends boolean
    ? K
    : never
}[PoolFieldName]
type PoolNumberName = Exclude<PoolFieldName, PoolSwitchName>

type PoolFieldGroup = {
  titleKey: string
  descriptionKey: string
  switchName?: PoolSwitchName
  switchLabelKey?: string
  numbers: { name: PoolNumberName; labelKey: string; min: number }[]
}

const POOL_FIELD_GROUPS: PoolFieldGroup[] = [
  {
    titleKey: 'Pool status snapshot',
    descriptionKey:
      'The gateway polls each account pool and skips a pool channel whose instance is down or whose group has no schedulable account.',
    switchName: 'snapshot_enabled',
    switchLabelKey: 'Enable pool status snapshot',
    numbers: [
      {
        name: 'snapshot_interval_seconds',
        labelKey: 'Snapshot interval (seconds)',
        min: 5,
      },
      {
        name: 'snapshot_ttl_seconds',
        labelKey: 'Snapshot validity (seconds)',
        min: 10,
      },
    ],
  },
  {
    titleKey: 'Pool circuit breaker',
    descriptionKey:
      'After this many consecutive pool failures within the window, the pool channel is skipped for the open duration, then one request probes it.',
    switchName: 'circuit_breaker_enabled',
    switchLabelKey: 'Enable pool circuit breaker',
    numbers: [
      {
        name: 'circuit_breaker_threshold',
        labelKey: 'Consecutive failure threshold',
        min: 1,
      },
      {
        name: 'circuit_breaker_window_seconds',
        labelKey: 'Failure window (seconds)',
        min: 5,
      },
      {
        name: 'circuit_breaker_open_seconds',
        labelKey: 'Open duration (seconds)',
        min: 5,
      },
    ],
  },
  {
    titleKey: 'Pool cost reconciliation',
    descriptionKey:
      'Pool usage is matched to gateway consume logs on this schedule to compute upstream cost and gross margin.',
    switchName: 'reconcile_enabled',
    switchLabelKey: 'Enable pool cost reconciliation',
    numbers: [
      {
        name: 'reconcile_interval_minutes',
        labelKey: 'Reconciliation interval (minutes)',
        min: 1,
      },
      {
        name: 'reconcile_lookback_minutes',
        labelKey: 'Reconciliation lookback (minutes)',
        min: 5,
      },
    ],
  },
  {
    titleKey: 'Pool alerts',
    descriptionKey:
      'Administrators are notified when an account fails, a group runs low on schedulable accounts, a circuit opens, or reconciliation finds unmatched requests.',
    switchName: 'alert_enabled',
    switchLabelKey: 'Enable pool alerts',
    numbers: [
      {
        name: 'alert_min_available_accounts',
        labelKey: 'Minimum schedulable accounts per group',
        min: 0,
      },
      {
        name: 'alert_cooldown_seconds',
        labelKey: 'Alert cooldown (seconds)',
        min: 30,
      },
    ],
  },
  {
    titleKey: 'Bridge user balance',
    descriptionKey:
      'All gateway traffic is billed to one pool user. When its balance falls below the floor, the gateway tops it up to the target.',
    numbers: [
      { name: 'bridge_min_balance', labelKey: 'Balance floor', min: 0 },
      { name: 'bridge_target_balance', labelKey: 'Top-up target', min: 0 },
    ],
  },
]

function buildFormDefaults(defaults: PoolSettingsValues): PoolFormInput {
  const fields: Record<string, boolean | number> = {}
  for (const [key, value] of Object.entries(defaults)) {
    fields[key.replace('pool_setting.', '')] = value
  }
  return { pool_setting: fields } as PoolFormInput
}

interface Props {
  defaultValues: PoolSettingsValues
}

export function PoolSettingsSection(props: Props) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const form = useForm<PoolFormInput, unknown, PoolFormValues>({
    resolver: zodResolver(poolSchema),
    defaultValues: buildFormDefaults(props.defaultValues),
  })

  const baselineRef = useRef<PoolSettingsValues>(props.defaultValues)
  const baselineSerializedRef = useRef(JSON.stringify(props.defaultValues))

  useEffect(() => {
    const serialized = JSON.stringify(props.defaultValues)
    if (serialized === baselineSerializedRef.current) return
    baselineRef.current = props.defaultValues
    baselineSerializedRef.current = serialized
    form.reset(buildFormDefaults(props.defaultValues))
  }, [props.defaultValues, form])

  const onSubmit = async (values: PoolFormValues) => {
    const saved = { ...baselineRef.current }
    const changed = (
      Object.keys(values.pool_setting) as PoolFieldName[]
    ).filter(
      (name) =>
        values.pool_setting[name] !== baselineRef.current[`pool_setting.${name}`]
    )
    if (changed.length === 0) {
      toast.info(t('No changes to save'))
      return
    }
    for (const name of changed) {
      const key = `pool_setting.${name}` as const
      await updateOption.mutateAsync({ key, value: values.pool_setting[name] })
      Object.assign(saved, { [key]: values.pool_setting[name] })
    }
    baselineRef.current = saved
    baselineSerializedRef.current = JSON.stringify(saved)
    form.reset(buildFormDefaults(saved))
  }

  return (
    <SettingsSection title={t('Account Pool Settings')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          {POOL_FIELD_GROUPS.map((group, index) => {
            const switchName = group.switchName
            const groupDisabled =
              switchName !== undefined &&
              !form.watch(`pool_setting.${switchName}`)
            return (
              <Fragment key={group.titleKey}>
                {index > 0 && <Separator />}
                <div>
                  <h4 className='font-medium'>{t(group.titleKey)}</h4>
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t(group.descriptionKey)}
                  </p>
                </div>
                <div className='grid grid-cols-1 gap-4 md:grid-cols-4'>
                  {switchName !== undefined && (
                    <FormField
                      control={form.control}
                      name={`pool_setting.${switchName}`}
                      render={({ field }) => (
                        <SettingsSwitchItem>
                          <SettingsSwitchContent>
                            <FormLabel>
                              {t(group.switchLabelKey ?? '')}
                            </FormLabel>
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
                  )}
                  {group.numbers.map((number) => (
                    <FormField
                      key={number.name}
                      control={form.control}
                      name={`pool_setting.${number.name}`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t(number.labelKey)}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={number.min}
                              step={1}
                              {...safeNumberFieldProps(field)}
                              disabled={groupDisabled}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ))}
                </div>
              </Fragment>
            )
          })}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
