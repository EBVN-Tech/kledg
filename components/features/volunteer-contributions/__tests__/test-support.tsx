import { beforeEach, afterEach, vi } from 'vitest'
import { render } from '@testing-library/react'

import { CompanyAccessProvider } from '@/components/features/companies/company-access'
import { grantedPermissions, type GrantedPermissions } from '@/lib/rbac/granted-permissions'
import type { VolunteerContributionRow, VolunteerContributionsOverview } from '@/lib/volunteer-contributions/list-volunteer-contributions.service'
import { VolunteerContributionsPage } from '../volunteer-contributions-page'

export const plain = (text: string | null) => (text ?? '').replace(/[\s  ]+/g, ' ').trim()

export const YEARS = [
  { id: 'fy26', year: 2026 },
  { id: 'fy25', year: 2025 },
]

export const BENEVOLAT: VolunteerContributionRow = {
  entryId: 'e1',
  entryNumber: 'BR-1',
  date: '2026-12-31',
  label: 'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)',
  useAccount: '864',
  useLabel: 'Personnel bénévole',
  amountCents: 180_000,
  status: 'draft',
}
export const DON: VolunteerContributionRow = {
  entryId: 'e2',
  entryNumber: '2026-00007',
  date: '2026-05-10',
  label: 'Dons en nature\u00a0: Ordinateurs reçus',
  useAccount: '860',
  useLabel: 'Secours en nature',
  amountCents: 30_000,
  status: 'validated',
}

export function overview(over: Partial<NonNullable<VolunteerContributionsOverview['report']>> = {}, years = YEARS): VolunteerContributionsOverview {
  return {
    unsupportedReason: null,
    fiscalYears: years,
    report: {
      fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: false },
      entries: [BENEVOLAT, DON],
      draftCount: 1,
      totals: { destinationCents: 30_000, categoryCents: 30_000 },
      ...over,
    },
  }
}

export const EMPTY = overview({ entries: [], draftCount: 0, totals: { destinationCents: 0, categoryCents: 0 } })

export type Calls = Array<{ url: string; method: string; body: unknown }>
export const state = { calls: [] as Calls, routes: [] as Array<(url: string, method: string, body: unknown) => Response | Promise<Response> | undefined> }

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function serve(handler: (url: string, method: string, body: unknown) => Response | Promise<Response> | undefined) {
  state.routes.unshift(handler)
}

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

export function renderPage(read: VolunteerContributionsOverview, permissions: GrantedPermissions = grantedPermissions(['companyAdmin'], false)) {
  serve((url, method) => (url.startsWith('/api/volunteer-contributions?') && method === 'GET' ? json(read) : undefined))
  return renderOnly(permissions)
}

/** Renders the page against whatever `serve` registered. */
export function renderOnly(permissions: GrantedPermissions = grantedPermissions(['companyAdmin'], false)) {
  return render(
    <CompanyAccessProvider value={{ granted: permissions, roleLabel: 'Lecture seule' }}>
      <VolunteerContributionsPage companyId="co1" />
    </CompanyAccessProvider>,
  )
}
