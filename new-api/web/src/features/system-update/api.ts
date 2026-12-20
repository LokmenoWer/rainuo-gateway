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
import { api } from '@/lib/api'

import { selectLatestRelease, type SystemRelease } from './releases'

export type UpdateCheckErrorCode =
  | 'network'
  | 'rate-limit'
  | 'timeout'
  | 'payload'

export class UpdateCheckError extends Error {
  constructor(public readonly code: UpdateCheckErrorCode) {
    super(code)
    this.name = 'UpdateCheckError'
  }
}

type StatusReleasesResponse = {
  success?: boolean
  data?: {
    releases?: unknown
  }
  error_code?: string
}

function isUpdateCheckErrorCode(code: unknown): code is UpdateCheckErrorCode {
  return (
    code === 'network' ||
    code === 'rate-limit' ||
    code === 'timeout' ||
    code === 'payload'
  )
}

let forceRefreshNextCheck = false

export function markNextSystemUpdateRefresh(): void {
  forceRefreshNextCheck = true
}

export async function fetchLatestSystemRelease(
  signal: AbortSignal
): Promise<SystemRelease | null> {
  const forceRefresh = forceRefreshNextCheck
  forceRefreshNextCheck = false

  const overallController = new AbortController()
  const cancelOverall = () => overallController.abort()
  signal.addEventListener('abort', cancelOverall, { once: true })
  if (signal.aborted) overallController.abort()
  const overallTimeout = setTimeout(cancelOverall, 10_000)

  const primaryController = new AbortController()
  const cancelPrimary = () => primaryController.abort()
  overallController.signal.addEventListener('abort', cancelPrimary, {
    once: true,
  })
  if (overallController.signal.aborted) primaryController.abort()
  const primaryTimeout = setTimeout(cancelPrimary, 5_000)

  try {
    let primaryError: UpdateCheckError
    try {
      const response = await fetch(
        'https://api.github.com/repos/QuantumNous/new-api/releases?per_page=100',
        {
          credentials: 'omit',
          headers: { Accept: 'application/vnd.github+json' },
          signal: primaryController.signal,
        }
      )
      if (response.status === 403 || response.status === 429) {
        throw new UpdateCheckError('rate-limit')
      }
      if (!response.ok) throw new UpdateCheckError('network')

      try {
        return selectLatestRelease(await response.json())
      } catch (error) {
        if (primaryController.signal.aborted) throw error
        throw new UpdateCheckError('payload')
      }
    } catch (error) {
      if (signal.aborted) throw error
      if (overallController.signal.aborted) {
        throw new UpdateCheckError('timeout')
      }
      if (primaryController.signal.aborted) {
        primaryError = new UpdateCheckError('timeout')
      } else if (error instanceof UpdateCheckError) {
        if (error.code === 'payload') throw error
        primaryError = error
      } else {
        primaryError = new UpdateCheckError('network')
      }
    } finally {
      clearTimeout(primaryTimeout)
    }

    if (
      (primaryError.code === 'network' ||
        primaryError.code === 'rate-limit' ||
        primaryError.code === 'timeout') &&
      !signal.aborted &&
      !overallController.signal.aborted
    ) {
      try {
        const response = await api.get<StatusReleasesResponse>(
          '/api/status/releases',
          {
            params: forceRefresh ? { refresh: '1' } : undefined,
            signal: overallController.signal,
            skipErrorHandler: true,
            skipBusinessError: true,
            disableDuplicate: true,
          }
        )
        const payload = response?.data
        if (
          payload?.success === true &&
          Array.isArray(payload.data?.releases)
        ) {
          try {
            return selectLatestRelease(payload.data.releases)
          } catch {
            throw new UpdateCheckError('payload')
          }
        }
        if (
          payload?.success === false &&
          isUpdateCheckErrorCode(payload.error_code)
        ) {
          throw new UpdateCheckError(payload.error_code)
        }
        throw primaryError
      } catch (error) {
        if (signal.aborted) throw error
        if (overallController.signal.aborted) {
          throw new UpdateCheckError('timeout')
        }
        if (error instanceof UpdateCheckError) throw error
        throw primaryError
      }
    }

    throw primaryError
  } finally {
    clearTimeout(primaryTimeout)
    clearTimeout(overallTimeout)
    overallController.signal.removeEventListener('abort', cancelPrimary)
    signal.removeEventListener('abort', cancelOverall)
  }
}
