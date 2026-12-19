/**
 * Routes of the contributions volontaires en nature (ANC 2018-06 art.
 * 211-3) against PostgreSQL, with only the session mocked: an accountant
 * values a contribution (201, a draft entry of 1 800,00 €), a read-only
 * member reads the list but cannot create (entries:create vs entries:read),
 * a company is refused (409), bad input answers 400, a closed year 409.
 * The authorization matrix covers every role.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('volunteer_contribution_routes')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), enforceRateLimit: vi.fn(async () => {}) }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>

let prisma: typeof import('@/lib/prisma').prisma
let route: Record<string, Handler>

const USERS = {
  accountant: { id: 'u-acc', email: 'acc@test.local', name: 'Comptable', role: 'user' },
  viewer: { id: 'u-view', email: 'view@test.local', name: 'Lecture', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre société', role: 'user' },
}

async function call(as: keyof typeof USERS, method: 'GET' | 'POST', path: string, body?: unknown) {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
  return route[method](request, { params: Promise.resolve({}) })
}

describe.skipIf(!available)('volunteer contributions routes (PostgreSQL)', () => {
  let assoId: string
  let assoYearId: string
  let closedYearId: string
  let companyId: string

  const hours = () => ({ companyId: assoId, fiscalYearId: assoYearId, kind: 'benevolat', hours: '120', rate: '15,00', source: 'SMIC horaire brut 2026' })

  beforeAll(async () => {
    await prepareTestDatabase('volunteer_contribution_routes')
    ;({ prisma } = await import('@/lib/prisma'))
    route = await import('@/app/api/volunteer-contributions/route')
  })

  beforeEach(async () => {
    await prepareTestDatabase('volunteer_contribution_routes')
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso-vc', siren: '980000011', legalType: 'ASSOCIATION' } })).id
    companyId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas-vc', siren: '980000012', legalType: 'SAS' } })).id
    closedYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z'), isClosed: true, closedAt: new Date('2026-02-01T00:00:00Z') } })).id
    assoYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })).id
    await prisma.fiscalYear.create({ data: { companyId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })
    await seedMembership(prisma, USERS.accountant.id, assoId, 'accountant')
    await seedMembership(prisma, USERS.viewer.id, assoId, 'viewer')
    await seedMembership(prisma, USERS.outsider.id, companyId, 'companyAdmin')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('creates a draft entry of 1 800,00 € with 201 and lists it with 200', async () => {
    const created = await call('accountant', 'POST', '/api/volunteer-contributions', hours())
    expect(created.status).toBe(201)
    const body = await created.json()
    expect(body).toMatchObject({ amountCents: 180_000, useAccount: '864', creditAccount: '875', label: 'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)' })

    const listed = await call('accountant', 'GET', `/api/volunteer-contributions?companyId=${assoId}`)
    expect(listed.status).toBe(200)
    const overview = await listed.json()
    expect(overview.report.entries).toMatchObject([{ entryId: body.entryId, amountCents: 180_000, status: 'draft', useAccount: '864' }])
    expect(overview.report.draftCount).toBe(1)
  })

  it('lets a read-only member read the list (entries:read) but not create (entries:create)', async () => {
    const read = await call('viewer', 'GET', `/api/volunteer-contributions?companyId=${assoId}`)
    expect(read.status).toBe(200)
    const write = await call('viewer', 'POST', '/api/volunteer-contributions', hours())
    expect(write.status).toBe(403)
    expect(await prisma.accountingEntry.count({ where: { companyId: assoId } })).toBe(0)
  })

  it('answers 400 with a French message when the rate is missing', async () => {
    const res = await call('accountant', 'POST', '/api/volunteer-contributions', { ...hours(), rate: undefined })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Taux horaire')
  })

  it('answers 400 for an unknown kind and for a use account outside 860, 861, 862 and 864', async () => {
    const kind = await call('accountant', 'POST', '/api/volunteer-contributions', { ...hours(), kind: 'mecenat' })
    expect(kind.status).toBe(400)
    const account = await call('accountant', 'POST', '/api/volunteer-contributions', { companyId: assoId, fiscalYearId: assoYearId, kind: 'dons', amount: '10', description: 'Don', useAccount: '863' })
    expect(account.status).toBe(400)
  })

  it('refuses a closed fiscal year with 409', async () => {
    const res = await call('accountant', 'POST', '/api/volunteer-contributions', { ...hours(), fiscalYearId: closedYearId })
    expect(res.status).toBe(409)
  })

  it('refuses a company with 409 and answers the list of a company with the reason and no report', async () => {
    const write = await call('outsider', 'POST', '/api/volunteer-contributions', { ...hours(), companyId, fiscalYearId: undefined })
    expect(write.status).toBe(409)
    expect((await write.json()).error).toContain('non gérées')
    const read = await call('outsider', 'GET', `/api/volunteer-contributions?companyId=${companyId}`)
    expect(read.status).toBe(200)
    const body = await read.json()
    expect(body.report).toBeNull()
    expect(body.unsupportedReason).toContain('non gérées')
  })

  it('answers a member of another company as if the company did not exist', async () => {
    const res = await call('outsider', 'GET', `/api/volunteer-contributions?companyId=${assoId}`)
    expect(res.status).toBe(404)
  })
})
