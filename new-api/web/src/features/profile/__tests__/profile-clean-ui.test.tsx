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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { CheckinCalendarCard } from '../components/checkin-calendar-card'
import { LanguagePreferencesCard } from '../components/language-preferences-card'
import { ProfileHeader } from '../components/profile-header'
import { ProfileSettingsCard } from '../components/profile-settings-card'
import { SidebarModulesCard } from '../components/sidebar-modules-card'
import { NotificationTab } from '../components/tabs/notification-tab'
import type { UserProfile } from '../types'

const baseProfile: UserProfile = {
  id: 1,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  group: 'default',
  quota: 1000000,
  used_quota: 0,
  request_count: 0,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
  setting: JSON.stringify({
    notify_type: 'gotify',
    accept_unset_model_ratio_model: true,
  }),
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('profile clean UI', () => {
  it('links settings and language cards to account-security docs without subtitles', () => {
    render(
      <>
        <ProfileSettingsCard
          profile={baseProfile}
          loading={false}
          onProfileUpdate={vi.fn()}
          quotaRemindEnabled={false}
          quotaRemindThreshold={0}
        />
        <LanguagePreferencesCard
          profile={baseProfile}
          onProfileUpdate={vi.fn()}
        />
      </>
    )

    const links = screen.getAllByRole('link', { name: 'View documentation' })
    expect(links.length).toBeGreaterThanOrEqual(2)
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/docs#account-security')
    }

    expect(screen.queryByText('Settings & Preferences')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Set the language used across the interface')
    ).not.toBeInTheDocument()
  })

  it('places check-in DocsLink outside collapsible button and omits verbose rules box', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          enabled: true,
          stats: {
            total_checkins: 2,
            total_quota: 100000,
            checked_in_today: false,
            records: [],
          },
        },
      },
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={client}>
        <CheckinCalendarCard
          checkinEnabled
          turnstileEnabled={false}
          turnstileSiteKey=''
        />
      </QueryClientProvider>
    )

    const docLink = await screen.findByRole('link', {
      name: 'View documentation',
    })
    expect(docLink).toHaveAttribute('href', '/docs#wallet')
    expect(docLink.closest('button')).toBeNull()

    expect(
      screen.queryByText('Check in daily to receive random quota rewards')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('You can only check in once per day')
    ).not.toBeInTheDocument()
  })

  it('tucks sidebar modules behind section collapsibles and shows docs link', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/status') {
        return { data: { success: true, data: {} } }
      }
      return { data: { success: true, data: baseProfile } }
    })

    const user = userEvent.setup()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <SidebarModulesCard />
      </QueryClientProvider>
    )

    const link = await screen.findByRole('link', { name: 'View documentation' })
    expect(link).toHaveAttribute('href', '/docs#account-security')
    expect(
      screen.queryByText('Customize sidebar display content')
    ).not.toBeInTheDocument()

    const sectionButtons = screen
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-expanded'))
    expect(sectionButtons.length).toBeGreaterThan(0)
    expect(sectionButtons[0]).toHaveAttribute('aria-expanded', 'false')

    await user.click(sectionButtons[0])
    expect(sectionButtons[0]).toHaveAttribute('aria-expanded', 'true')
  })

  it('removes Gotify setup instructions and tucks Accept Unpriced Models under Advanced Options', async () => {
    const user = userEvent.setup()
    render(
      <NotificationTab
        profile={baseProfile}
        onUpdate={vi.fn()}
        quotaRemindEnabled
        quotaRemindThreshold={500000}
      />
    )

    expect(screen.queryByText('Setup Instructions')).not.toBeInTheDocument()
    expect(screen.queryByText('Accept Unpriced Models')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Advanced Options' }))
    expect(await screen.findByText('Accept Unpriced Models')).toBeVisible()

    const docLinks = screen.getAllByRole('link', { name: 'View documentation' })
    expect(docLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of docLinks) {
      expect(link).toHaveAttribute('href', '/docs#account-security')
    }
  })

  it('renders Lyber ProfileHeader dossier with Top Up link and collapsible Details', async () => {
    const user = userEvent.setup()
    render(
      <ProfileHeader
        profile={{
          ...baseProfile,
          email: 'alice@example.com',
          used_quota: 500000,
          request_count: 42,
        }}
        loading={false}
      />
    )

    const topUpLink = screen.getByRole('link', { name: /Top Up/ })
    expect(topUpLink).toHaveAttribute('href', '/wallet')

    expect(screen.queryByText('Email')).not.toBeInTheDocument()
    expect(screen.queryByText('alice@example.com')).not.toBeInTheDocument()

    const detailsBtn = screen.getByRole('button', { name: 'Details' })
    expect(detailsBtn).toHaveAttribute('aria-expanded', 'false')

    await user.click(detailsBtn)
    expect(detailsBtn).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText('Email')).toBeVisible()
    expect(screen.getByText('alice@example.com')).toBeVisible()
    expect(screen.getByText('Historical Consumption')).toBeVisible()
    expect(screen.getByText('Total Requests')).toBeVisible()
  })
})
