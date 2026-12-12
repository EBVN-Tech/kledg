/**
 * The association's words in the sidebar (KL-7): the group `societe` reads
 * "Association" for an association and "Société" for any other company, in
 * the menu and in its editor. The group id never changes, so stored sidebar
 * preferences keep working.
 */

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ params: { companyId: 'alpha' } as Record<string, string>, pathname: '/alpha' }))
vi.mock('next/navigation', () => ({ useParams: () => nav.params, usePathname: () => nav.pathname, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/auth-client', () => ({ authClient: { useSession: () => ({ data: null }) } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SidebarProvider } from '@/components/ui/sidebar'
import type { DisplayMode } from '@/lib/appearance/display-mode'
import { AppSidebar } from '../app-sidebar'

const fetchMock = vi.fn()

beforeEach(() => {
  nav.params = { companyId: 'alpha' }
  nav.pathname = '/alpha'
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async () => Response.json([]))
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
  vi.clearAllMocks()
})

const company = (legalType: string | null | undefined) => [{ id: 'c-alpha', slug: 'alpha', name: 'Alpha', legalType }]
const sidebar = (companies: ReturnType<typeof company>, mode: DisplayMode = 'expert', hiddenGroups: string[] = []) =>
  render(
    <SidebarProvider>
      <AppSidebar companies={companies} mode={mode} sidebarPreferences={{ alpha: { hiddenItems: [], hiddenGroups } }} />
    </SidebarProvider>,
  )

/** The titles of the menu groups (the switcher also names the legal form "Association"). */
const groupTitles = () => Array.from(document.querySelectorAll('[data-slot="sidebar-group-label"]'), (node) => node.textContent)

describe('association vocabulary in the sidebar', () => {
  it.each<DisplayMode>(['expert', 'standard'])('titles the company group "Association" for an association in %s mode', (mode) => {
    sidebar(company('ASSOCIATION'), mode)
    expect(groupTitles()).toContain('Association')
    expect(groupTitles()).not.toContain('Société')
    expect(screen.queryByText('Société')).toBeNull()
    expect(screen.getByRole('link', { name: 'Informations' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Membres' })).toBeInTheDocument()
  })

  it.each([['SAS'], [null], [undefined]])('keeps "Société" for the legal type %s', (legalType) => {
    sidebar(company(legalType))
    expect(groupTitles()).toContain('Société')
    expect(groupTitles()).not.toContain('Association')
  })

  it('keeps "Société" when the company is not in the list', () => {
    sidebar([])
    expect(groupTitles()).toContain('Société')
  })

  it('still hides the group stored under the id "societe" for an association', () => {
    sidebar(company('ASSOCIATION'), 'standard', ['societe'])
    expect(groupTitles()).not.toContain('Association')
    expect(screen.queryByRole('link', { name: 'Membres' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Comptes bancaires' })).toBeInTheDocument()
  })

  it('names the editor group and its switch after the association', async () => {
    const user = userEvent.setup()
    sidebar(company('ASSOCIATION'), 'standard')
    await user.click(screen.getByRole('button', { name: 'Personnaliser le menu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Personnaliser le menu' })
    expect(within(dialog).getByRole('region', { name: 'Association' })).toBeInTheDocument()
    expect(within(dialog).getByRole('switch', { name: 'Afficher le groupe Association' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('switch', { name: 'Afficher le groupe Société' })).toBeNull()
  })

  it('keeps the company words in the editor of a company', async () => {
    const user = userEvent.setup()
    sidebar(company('SARL'), 'standard')
    await user.click(screen.getByRole('button', { name: 'Personnaliser le menu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Personnaliser le menu' })
    expect(within(dialog).getByRole('switch', { name: 'Afficher le groupe Société' })).toBeInTheDocument()
  })
})
