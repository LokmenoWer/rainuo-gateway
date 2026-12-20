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
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as useStatusModule from '@/hooks/use-status'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { useAuthStore } from '@/stores/auth-store'

describe('useTopNavLinks', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState(useAuthStore.getInitialState(), true)
  })

  it('points Docs internally to /docs when status.docs_link is unset', () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: { docs_link: '' },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { result } = renderHook(() => useTopNavLinks())
    const docsLink = result.current.find((item) => item.title === 'Docs')

    expect(docsLink).toEqual({ title: 'Docs', href: '/docs' })
  })

  it('uses configured external docs_link when provided', () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: { docs_link: 'https://docs.example.com/guide' },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { result } = renderHook(() => useTopNavLinks())
    const docsLink = result.current.find((item) => item.title === 'Docs')

    expect(docsLink).toEqual({
      title: 'Docs',
      href: 'https://docs.example.com/guide',
      external: true,
    })
  })

  it('uses configured internal docs_link without external flag when starting with slash', () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: { docs_link: '/docs#models' },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { result } = renderHook(() => useTopNavLinks())
    const docsLink = result.current.find((item) => item.title === 'Docs')

    expect(docsLink).toEqual({
      title: 'Docs',
      href: '/docs#models',
      external: false,
    })
  })

  it('omits Docs when HeaderNavModules disables docs', () => {
    vi.spyOn(useStatusModule, 'useStatus').mockReturnValue({
      status: {
        HeaderNavModules: JSON.stringify({ docs: false }),
        docs_link: '',
      },
      loading: false,
      error: null,
      refresh: vi.fn(),
    } as unknown as ReturnType<typeof useStatusModule.useStatus>)

    const { result } = renderHook(() => useTopNavLinks())
    expect(result.current.find((item) => item.title === 'Docs')).toBeUndefined()
  })
})
