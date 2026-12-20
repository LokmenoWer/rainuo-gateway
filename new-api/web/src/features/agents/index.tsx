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
import { useQueryClient } from '@tanstack/react-query'
import { GitBranch, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { AgentsDirectoryTab } from './components/agents-directory-tab'
import { AgentMutateDialog } from './components/agent-mutate-dialog'
import { AllocationsTab } from './components/allocations-tab'
import { ApplicationsTab } from './components/applications-tab'
import { CommissionLedgerTab } from './components/commission-ledger-tab'
import { InviteCodesTab } from './components/invite-codes-tab'
import { OverviewTab } from './components/overview-tab'
import { PayoutsTab } from './components/payouts-tab'
import { UserLineageDrawer } from './components/user-lineage-drawer'
import { parsePositiveIntInput } from './lib'
import type { AgentProfileDTO } from './types'

export type AgentsConsoleTab =
  | 'overview'
  | 'agents'
  | 'applications'
  | 'payouts'
  | 'allocations'
  | 'codes'
  | 'commissions'

const VALID_TABS = new Set<string>([
  'overview',
  'agents',
  'applications',
  'payouts',
  'allocations',
  'codes',
  'commissions',
])

interface AgentsConsoleProps {
  initialTab?: AgentsConsoleTab
  initialLineageUserId?: number
}

export function AgentsConsole({
  initialTab = 'overview',
  initialLineageUserId,
}: AgentsConsoleProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [activeTab, setActiveTab] = useState<AgentsConsoleTab>(initialTab)
  const [mutateDialogOpen, setMutateDialogOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState<AgentProfileDTO | null>(null)
  const [lineageUserId, setLineageUserId] = useState<number | null>(
    initialLineageUserId ?? null
  )
  const [lineageLookupInput, setLineageLookupInput] = useState('')

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (initialLineageUserId !== undefined) {
      setLineageUserId(initialLineageUserId)
    }
  }, [initialLineageUserId])

  const handleOpenCreate = () => {
    setEditingAgent(null)
    setMutateDialogOpen(true)
  }

  const handleOpenEdit = (agent: AgentProfileDTO) => {
    setEditingAgent(agent)
    setMutateDialogOpen(true)
  }

  const handleInspectLineage = (userId: number) => {
    setLineageUserId(userId)
  }

  const handleQuickLineageLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const parsed = parsePositiveIntInput(lineageLookupInput)
    if (!parsed) {
      toast.error(t('Please enter a valid positive User ID'))
      return
    }
    setLineageUserId(parsed)
    setLineageLookupInput('')
  }

  const handleRefreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-agents'] })
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Agent & Referral Management')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <form
            onSubmit={handleQuickLineageLookup}
            className='hidden items-center gap-1.5 sm:flex'
          >
            <Input
              type='number'
              min={1}
              value={lineageLookupInput}
              onChange={(e) => setLineageLookupInput(e.target.value)}
              placeholder={t('Inspect User ID...')}
              aria-label={t('Inspect user lineage by ID')}
              className='h-8 w-36 rounded-[2px] font-mono text-xs'
            />
            <Button
              type='submit'
              variant='outline'
              size='sm'
              className='h-8 rounded-[2px] font-mono text-xs'
            >
              <GitBranch className='size-3.5' aria-hidden='true' />
              {t('Lineage')}
            </Button>
          </form>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 rounded-[2px]'
            onClick={handleRefreshAll}
          >
            <RefreshCw className='size-3.5' aria-hidden='true' />
            {t('Refresh')}
          </Button>
          <Button
            type='button'
            size='sm'
            onClick={handleOpenCreate}
            className='h-8 rounded-[2px] border border-[#0b0b0a]/20 bg-[var(--lyber-accent,#ffd700)] font-mono text-xs font-semibold tracking-[0.06em] text-[#0b0b0a] uppercase hover:bg-[var(--lyber-accent-hover,#ffe766)]'
          >
            <Plus className='size-3.5' aria-hidden='true' />
            {t('Authorize Agent')}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (VALID_TABS.has(value)) {
                setActiveTab(value as AgentsConsoleTab)
              }
            }}
            className='space-y-4'
          >
            <TabsList className='flex h-auto flex-wrap justify-start gap-1'>
              <TabsTrigger value='overview'>
                {t('Overview & Leaderboard')}
              </TabsTrigger>
              <TabsTrigger value='agents'>
                {t('Agent Directory & Tree')}
              </TabsTrigger>
              <TabsTrigger value='applications'>
                {t('Applications & KYB')}
              </TabsTrigger>
              <TabsTrigger value='payouts'>
                {t('Payouts & Invoicing')}
              </TabsTrigger>
              <TabsTrigger value='allocations'>
                {t('Quota Allocations')}
              </TabsTrigger>
              <TabsTrigger value='codes'>{t('Invite Code Audit')}</TabsTrigger>
              <TabsTrigger value='commissions'>
                {t('Commission Ledger')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value='overview'>
              {activeTab === 'overview' ? (
                <OverviewTab
                  onInspectLineage={handleInspectLineage}
                  onNavigateTab={setActiveTab}
                />
              ) : null}
            </TabsContent>

            <TabsContent value='agents'>
              {activeTab === 'agents' ? (
                <AgentsDirectoryTab
                  onCreateAgent={handleOpenCreate}
                  onEditAgent={handleOpenEdit}
                  onInspectLineage={handleInspectLineage}
                />
              ) : null}
            </TabsContent>

            <TabsContent value='applications'>
              {activeTab === 'applications' ? (
                <ApplicationsTab onInspectLineage={handleInspectLineage} />
              ) : null}
            </TabsContent>

            <TabsContent value='payouts'>
              {activeTab === 'payouts' ? (
                <PayoutsTab onInspectLineage={handleInspectLineage} />
              ) : null}
            </TabsContent>

            <TabsContent value='allocations'>
              {activeTab === 'allocations' ? (
                <AllocationsTab onInspectLineage={handleInspectLineage} />
              ) : null}
            </TabsContent>

            <TabsContent value='codes'>
              {activeTab === 'codes' ? (
                <InviteCodesTab onInspectLineage={handleInspectLineage} />
              ) : null}
            </TabsContent>

            <TabsContent value='commissions'>
              {activeTab === 'commissions' ? (
                <CommissionLedgerTab onInspectLineage={handleInspectLineage} />
              ) : null}
            </TabsContent>
          </Tabs>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <AgentMutateDialog
        open={mutateDialogOpen}
        onOpenChange={setMutateDialogOpen}
        agent={editingAgent}
        onSuccess={handleRefreshAll}
      />

      <UserLineageDrawer
        open={lineageUserId !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setLineageUserId(null)
        }}
        userId={lineageUserId}
        onMutated={handleRefreshAll}
      />
    </>
  )
}
