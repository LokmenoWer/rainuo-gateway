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
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { Subscriptions } from '@/features/subscriptions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/subscriptions/')({
  validateSearch: z.object({
    tab: z.literal('user-subscriptions').optional().catch(undefined),
    route_group_id: z.string().trim().min(1).optional().catch(undefined),
  }),
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: SubscriptionsRoute,
})

function SubscriptionsRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()

  return (
    <Subscriptions
      activeTab={
        search.route_group_id ? 'user-subscriptions' : (search.tab ?? 'plans')
      }
      routeGroupId={search.route_group_id}
      onTabChange={(tab) =>
        void navigate({ search: tab === 'user-subscriptions' ? { tab } : {} })
      }
    />
  )
}
