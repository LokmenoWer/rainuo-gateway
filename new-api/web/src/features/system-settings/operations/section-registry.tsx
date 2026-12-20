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
import { SystemBehaviorSection } from '../general/system-behavior-section'
import { EmailSettingsSection } from '../integrations/email-settings-section'
import { MonitoringSettingsSection } from '../integrations/monitoring-settings-section'
import { PoolSettingsSection } from '../integrations/pool-settings-section'
import { WorkerSettingsSection } from '../integrations/worker-settings-section'
import { LogSettingsSection } from '../maintenance/log-settings-section'
import { PerformanceSection } from '../maintenance/performance-section'
import { UpdateCheckerSection } from '../maintenance/update-checker-section'
import type { OperationsSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'

const OPERATIONS_SECTIONS = [
  {
    id: 'behavior',
    titleKey: 'System Behavior',
    build: (settings: OperationsSettings) => (
      <SystemBehaviorSection
        defaultValues={{
          DefaultCollapseSidebar: settings.DefaultCollapseSidebar,
          DemoSiteEnabled: settings.DemoSiteEnabled,
          SelfUseModeEnabled: settings.SelfUseModeEnabled,
        }}
      />
    ),
  },
  {
    id: 'alerts',
    titleKey: 'Model performance metrics',
    build: (settings: OperationsSettings) => (
      <MonitoringSettingsSection
        defaultValues={{
          'perf_metrics_setting.enabled':
            settings['perf_metrics_setting.enabled'] ?? true,
          'perf_metrics_setting.flush_interval':
            settings['perf_metrics_setting.flush_interval'] ?? 5,
          'perf_metrics_setting.bucket_time':
            settings['perf_metrics_setting.bucket_time'] ?? 'hour',
          'perf_metrics_setting.retention_days':
            settings['perf_metrics_setting.retention_days'] ?? 0,
        }}
      />
    ),
  },
  {
    id: 'email',
    titleKey: 'Email & Notifications',
    build: (settings: OperationsSettings) => (
      <EmailSettingsSection
        defaultValues={{
          QuotaRemindEnabled: settings.QuotaRemindEnabled,
          QuotaRemindThreshold: settings.QuotaRemindThreshold,
          EmailProvider: settings.EmailProvider,
          ResendApiKey: settings.ResendApiKey,
          ResendKeyConfigured: settings.ResendKeyConfigured,
          ResendFrom: settings.ResendFrom,
          SMTPServer: settings.SMTPServer,
          SMTPPort: settings.SMTPPort,
          SMTPAccount: settings.SMTPAccount,
          SMTPFrom: settings.SMTPFrom,
          SMTPToken: settings.SMTPToken,
          SMTPSSLEnabled: settings.SMTPSSLEnabled,
          SMTPStartTLSEnabled: settings.SMTPStartTLSEnabled,
          SMTPInsecureSkipVerify: settings.SMTPInsecureSkipVerify,
          SMTPForceAuthLogin: settings.SMTPForceAuthLogin,
        }}
      />
    ),
  },
  {
    id: 'worker',
    titleKey: 'Worker Proxy',
    build: (settings: OperationsSettings) => (
      <WorkerSettingsSection
        defaultValues={{
          WorkerUrl: settings.WorkerUrl,
          WorkerValidKey: settings.WorkerValidKey,
          WorkerAllowHttpImageRequestEnabled:
            settings.WorkerAllowHttpImageRequestEnabled,
        }}
      />
    ),
  },
  {
    id: 'logs',
    titleKey: 'Log Maintenance',
    build: (settings: OperationsSettings) => (
      <LogSettingsSection
        defaultValues={{
          LogConsumeEnabled: Boolean(settings.LogConsumeEnabled),
          'log_setting.user_export_enabled':
            settings['log_setting.user_export_enabled'] ?? true,
          'log_setting.max_range_days':
            settings['log_setting.max_range_days'] ?? 365,
          'context_setting.enabled':
            settings['context_setting.enabled'] ?? false,
          'context_setting.max_items':
            settings['context_setting.max_items'] ?? 200,
          'context_setting.max_bytes':
            settings['context_setting.max_bytes'] ?? 8192,
          'context_setting.mode':
            settings['context_setting.mode'] === 'all'
              ? 'all'
              : 'selective',
          'context_setting.target_users':
            settings['context_setting.target_users'] ?? '',
          'context_setting.target_tokens':
            settings['context_setting.target_tokens'] ?? '',
          'context_setting.record_on_risk':
            settings['context_setting.record_on_risk'] ?? false,
          'context_setting.strip_inline_media':
            settings['context_setting.strip_inline_media'] ?? true,
          'context_setting.encrypt_at_rest':
            settings['context_setting.encrypt_at_rest'] ?? true,
          'context_setting.detect_secret_leaks':
            settings['context_setting.detect_secret_leaks'] ?? true,
          'context_setting.compliance_keywords':
            settings['context_setting.compliance_keywords'] ?? '',
          'context_setting.storage_mode':
            settings['context_setting.storage_mode'] === 's3' ||
            settings['context_setting.storage_mode'] === 'local'
              ? settings['context_setting.storage_mode']
              : 'db',
          'context_setting.local_dir':
            settings['context_setting.local_dir'] ?? './data/context_records',
          'context_setting.s3_endpoint':
            settings['context_setting.s3_endpoint'] ?? '',
          'context_setting.s3_region':
            settings['context_setting.s3_region'] ?? 'auto',
          'context_setting.s3_bucket':
            settings['context_setting.s3_bucket'] ?? '',
          'context_setting.s3_key_prefix':
            settings['context_setting.s3_key_prefix'] ?? 'contexts',
          'context_setting.s3_access_key_id':
            settings['context_setting.s3_access_key_id'] ?? '',
          'context_setting.s3_secret_access_key_configured':
            settings['context_setting.s3_secret_access_key_configured'] ??
            false,
          'context_setting.s3_force_path_style':
            settings['context_setting.s3_force_path_style'] ?? true,
          'context_setting.s3_compression':
            settings['context_setting.s3_compression'] === 'none' ||
            settings['context_setting.s3_compression'] === 'gzip'
              ? settings['context_setting.s3_compression']
              : 'zstd',
          'context_setting.s3_inline_max_bytes':
            settings['context_setting.s3_inline_max_bytes'] ?? 0,
          'context_setting.s3_fallback_to_db':
            settings['context_setting.s3_fallback_to_db'] ?? true,
          'context_setting.s3_compact_storage':
            settings['context_setting.s3_compact_storage'] ?? true,
        }}
      />
    ),
  },
  {
    id: 'performance',
    titleKey: 'Performance',
    build: (settings: OperationsSettings) => (
      <PerformanceSection
        defaultValues={{
          'performance_setting.disk_cache_enabled':
            settings['performance_setting.disk_cache_enabled'] ?? false,
          'performance_setting.disk_cache_threshold_mb':
            settings['performance_setting.disk_cache_threshold_mb'] ?? 10,
          'performance_setting.disk_cache_max_size_mb':
            settings['performance_setting.disk_cache_max_size_mb'] ?? 1024,
          'performance_setting.disk_cache_path':
            settings['performance_setting.disk_cache_path'] ?? '',
          'performance_setting.monitor_enabled':
            settings['performance_setting.monitor_enabled'] ?? false,
          'performance_setting.monitor_cpu_threshold':
            settings['performance_setting.monitor_cpu_threshold'] ?? 90,
          'performance_setting.monitor_memory_threshold':
            settings['performance_setting.monitor_memory_threshold'] ?? 90,
          'performance_setting.monitor_disk_threshold':
            settings['performance_setting.monitor_disk_threshold'] ?? 95,
        }}
      />
    ),
  },
  {
    id: 'pool',
    titleKey: 'Account Pool',
    build: (settings: OperationsSettings) => (
      <PoolSettingsSection
        defaultValues={{
          'pool_setting.snapshot_enabled':
            settings['pool_setting.snapshot_enabled'],
          'pool_setting.snapshot_interval_seconds':
            settings['pool_setting.snapshot_interval_seconds'],
          'pool_setting.snapshot_ttl_seconds':
            settings['pool_setting.snapshot_ttl_seconds'],
          'pool_setting.circuit_breaker_enabled':
            settings['pool_setting.circuit_breaker_enabled'],
          'pool_setting.circuit_breaker_threshold':
            settings['pool_setting.circuit_breaker_threshold'],
          'pool_setting.circuit_breaker_window_seconds':
            settings['pool_setting.circuit_breaker_window_seconds'],
          'pool_setting.circuit_breaker_open_seconds':
            settings['pool_setting.circuit_breaker_open_seconds'],
          'pool_setting.reconcile_enabled':
            settings['pool_setting.reconcile_enabled'],
          'pool_setting.reconcile_interval_minutes':
            settings['pool_setting.reconcile_interval_minutes'],
          'pool_setting.reconcile_lookback_minutes':
            settings['pool_setting.reconcile_lookback_minutes'],
          'pool_setting.alert_enabled': settings['pool_setting.alert_enabled'],
          'pool_setting.alert_min_available_accounts':
            settings['pool_setting.alert_min_available_accounts'],
          'pool_setting.alert_cooldown_seconds':
            settings['pool_setting.alert_cooldown_seconds'],
          'pool_setting.bridge_min_balance':
            settings['pool_setting.bridge_min_balance'],
          'pool_setting.bridge_target_balance':
            settings['pool_setting.bridge_target_balance'],
        }}
      />
    ),
  },
  {
    id: 'update-checker',
    titleKey: 'System maintenance',
    build: (
      _settings: OperationsSettings,
      currentVersion?: string | null,
      startTime?: number | null
    ) => (
      <UpdateCheckerSection
        currentVersion={currentVersion}
        startTime={startTime}
      />
    ),
  },
] as const

export type OperationsSectionId = (typeof OPERATIONS_SECTIONS)[number]['id']

const operationsRegistry = createSectionRegistry<
  OperationsSectionId,
  OperationsSettings,
  [string | null | undefined, number | null | undefined]
>({
  sections: OPERATIONS_SECTIONS,
  defaultSection: 'behavior',
  basePath: '/system-settings/operations',
  urlStyle: 'path',
})

export const OPERATIONS_SECTION_IDS = operationsRegistry.sectionIds
export const OPERATIONS_DEFAULT_SECTION = operationsRegistry.defaultSection
export const getOperationsSectionNavItems =
  operationsRegistry.getSectionNavItems
export const getOperationsSectionContent = operationsRegistry.getSectionContent
export const getOperationsSectionMeta = operationsRegistry.getSectionMeta
