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
import { useStatus } from '@/hooks/use-status'

import { SettingsPage } from '../components/settings-page'
import type { OperationsSettings } from '../types'
import {
  OPERATIONS_DEFAULT_SECTION,
  getOperationsSectionContent,
  getOperationsSectionMeta,
} from './section-registry.tsx'

const defaultOperationsSettings: OperationsSettings = {
  DefaultCollapseSidebar: false,
  DemoSiteEnabled: false,
  SelfUseModeEnabled: false,
  QuotaRemindEnabled: true,
  QuotaRemindThreshold: '',
  EmailProvider: 'smtp',
  ResendApiKey: '',
  ResendKeyConfigured: false,
  ResendFrom: '',
  SMTPServer: '',
  SMTPPort: '',
  SMTPAccount: '',
  SMTPFrom: '',
  SMTPToken: '',
  SMTPSSLEnabled: false,
  SMTPStartTLSEnabled: false,
  SMTPInsecureSkipVerify: false,
  SMTPForceAuthLogin: false,
  WorkerUrl: '',
  WorkerValidKey: '',
  WorkerAllowHttpImageRequestEnabled: false,
  LogConsumeEnabled: false,
  'log_setting.user_export_enabled': true,
  'log_setting.max_range_days': 365,
  'context_setting.enabled': false,
  'context_setting.max_items': 200,
  'context_setting.max_bytes': 8192,
  'context_setting.mode': 'selective',
  'context_setting.target_users': '',
  'context_setting.target_tokens': '',
  'context_setting.record_on_risk': false,
  'context_setting.strip_inline_media': true,
  'context_setting.encrypt_at_rest': true,
  'context_setting.detect_secret_leaks': true,
  'context_setting.compliance_keywords': '',
  'context_setting.storage_mode': 'db',
  'context_setting.local_dir': './data/context_records',
  'context_setting.s3_endpoint': '',
  'context_setting.s3_region': 'auto',
  'context_setting.s3_bucket': '',
  'context_setting.s3_key_prefix': 'contexts',
  'context_setting.s3_access_key_id': '',
  'context_setting.s3_secret_access_key_configured': false,
  'context_setting.s3_force_path_style': true,
  'context_setting.s3_compression': 'zstd',
  'context_setting.s3_inline_max_bytes': 0,
  'context_setting.s3_fallback_to_db': true,
  'context_setting.s3_compact_storage': true,
  'performance_setting.disk_cache_enabled': false,
  'performance_setting.disk_cache_threshold_mb': 10,
  'performance_setting.disk_cache_max_size_mb': 1024,
  'performance_setting.disk_cache_path': '',
  'performance_setting.monitor_enabled': false,
  'performance_setting.monitor_cpu_threshold': 90,
  'performance_setting.monitor_memory_threshold': 90,
  'performance_setting.monitor_disk_threshold': 95,
  'perf_metrics_setting.enabled': true,
  'perf_metrics_setting.flush_interval': 5,
  'perf_metrics_setting.bucket_time': 'hour',
  'perf_metrics_setting.retention_days': 0,
  'pool_setting.snapshot_enabled': true,
  'pool_setting.snapshot_interval_seconds': 15,
  'pool_setting.snapshot_ttl_seconds': 60,
  'pool_setting.circuit_breaker_enabled': true,
  'pool_setting.circuit_breaker_threshold': 3,
  'pool_setting.circuit_breaker_window_seconds': 30,
  'pool_setting.circuit_breaker_open_seconds': 30,
  'pool_setting.reconcile_enabled': true,
  'pool_setting.reconcile_interval_minutes': 5,
  'pool_setting.reconcile_lookback_minutes': 60,
  'pool_setting.alert_enabled': true,
  'pool_setting.alert_min_available_accounts': 1,
  'pool_setting.alert_cooldown_seconds': 600,
  'pool_setting.bridge_min_balance': 100_000_000,
  'pool_setting.bridge_target_balance': 1_000_000_000,
}

export function OperationsSettings() {
  const { status } = useStatus()

  return (
    <SettingsPage
      routePath='/_authenticated/system-settings/operations/$section'
      defaultSettings={defaultOperationsSettings}
      defaultSection={OPERATIONS_DEFAULT_SECTION}
      getSectionContent={getOperationsSectionContent}
      getSectionMeta={getOperationsSectionMeta}
      extraArgs={[
        status?.version as string | undefined,
        status?.start_time as number | null | undefined,
      ]}
      loadingMessage='Loading maintenance settings...'
    />
  )
}
