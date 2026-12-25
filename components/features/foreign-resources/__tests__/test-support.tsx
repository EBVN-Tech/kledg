import { afterEach, beforeEach, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { CompanyAccessProvider } from '@/components/features/companies/company-access'
import { grantedPermissions, type GrantedPermissions } from '@/lib/rbac/granted-permissions'
import type { ForeignResourcesOverview } from '@/lib/foreign-resources/list-foreign-resources.service'
import { buildStatement, type StatementResource } from '@/lib/foreign-resources/statement'
import { ForeignResourcesPage } from '../foreign-resources-page'

/** Text with every kind of space turned into one plain space. */
export const plain = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()

/** Matches an accessible name or a text whatever its no-break spaces. */
export const named = (expected: string) => (actual: string) => plain(actual) === expected

export const YEARS = [
  { id: 'fy26', year: 2026 },
  { id: 'fy25', year: 2025 },
]
export const FY26 = { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: false }

/** A validated money gift from Switzerland, with its entry. */
export const GIFT: StatementResource = {
  id: 'r1',
  fiscalYearId: 'fy26',
  country: 'CH',
  contributorKind: 'legal_person',
  nature: 'cash_gift',
  channel: 'direct',
  paymentMethod: 'transfer',
  date: '2026-03-10',
  periodEnd: null,
  amountCents: 50_000,
  entry: { id: 'e1', number: '2026-00042', status: 'validated', reversed: false },
}
/** Premises lent from Switzerland: a period, no entry, no payment method. */
export const LENDING: StatementResource = {
  id: 'r2',
  fiscalYearId: 'fy26',
  country: 'CH',
  contributorKind: 'natural_person',
  nature: 'kind_real_estate',
  channel: 'indirect',
  paymentMethod: null,
  date: '2026-04-01',
  periodEnd: '2026-06-30',
  amountCents: 120_000,
  entry: null,
}
export const DRAFT_GIFT: StatementResource = { ...GIFT, id: 'r3', country: 'US', date: '2026-11-12', amountCents: 20_000, entry: { id: 'e3', number: 'BR-3', status: 'draft', reversed: false } }
export const REVERSED_GIFT: StatementResource = { ...GIFT, id: 'r4', country: 'US', date: '2026-10-03', amountCents: 10_000, entry: { id: 'e4', number: '2026-00050', status: 'validated', reversed: true } }

type Report = NonNullable<ForeignResourcesOverview['report']>

export function overview(resources: StatementResource[] = [GIFT, LENDING], over: Partial<Report> = {}): ForeignResourcesOverview {
  return {
    unsupportedReason: null,
    fiscalYears: YEARS,
    report: { fiscalYear: FY26, entryLeftCents: null, ...buildStatement(resources), ...over },
  }
}

export type Calls = Array<{ url: string; method: string; body: unknown }>
type Route = (url: string, method: string, body: unknown) => Response | Promise<Response> | undefined
export const state = { calls: [] as Calls, routes: [] as Route[] }

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function serve(handler: Route) {
  state.routes.unshift(handler)
}

/** Every GET of the list answers `read()`. */
export function serveList(read: () => ForeignResourcesOverview) {
  serve((url, method) => (url.startsWith('/api/foreign-resources?') && method === 'GET' ? json(read()) : undefined))
}

export const writes = () => state.calls.filter((c) => c.method !== 'GET')

export function installFetch() {
  beforeEach(() => {
    state.calls = []
    state.routes = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
        state.calls.push({ url, method, body })
        for (const route of state.routes) {
          const answer = route(url, method, body)
          if (answer) return answer
        }
        return json({ error: 'Route inattendue' }, 500)
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())
}

export const ADMIN = () => grantedPermissions(['companyAdmin'], false)
export const VIEWER = () => grantedPermissions(['viewer'], false)

export function renderWithAccess(children: React.ReactNode, permissions: GrantedPermissions = ADMIN()) {
  return render(<CompanyAccessProvider value={{ granted: permissions, roleLabel: 'Lecture seule' }}>{children}</CompanyAccessProvider>)
}

export function renderPage(read: ForeignResourcesOverview = overview(), permissions: GrantedPermissions = ADMIN()) {
  serveList(() => read)
  return renderWithAccess(<ForeignResourcesPage companyId="co1" />, permissions)
}

/** The dialog itself: the list of the autocomplete is a dialog too. */
export const dialog = () => document.querySelector('[data-slot="dialog-content"]') as HTMLElement
export const radio = (name: string) => within(dialog()).getByRole('radio', { name: named(name) })

/** Picks an option of a Select of the dialog. */
export async function choose(label: string, option: string) {
  const user = userEvent.setup()
  await user.click(within(dialog()).getByRole('combobox', { name: named(label) }))
  await user.click(await screen.findByRole('option', { name: named(option) }))
}

/** Picks a State in the autocomplete of the dialog. */
export async function chooseState(name: string) {
  const user = userEvent.setup()
  await user.click(within(dialog()).getByRole('combobox', { name: 'État du contributeur' }))
  await user.click(await screen.findByRole('option', { name }))
}
