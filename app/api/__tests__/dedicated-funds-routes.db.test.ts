/**
 * Routes of the dedicated funds (ANC 2018-06 art. 132-1) against
 * PostgreSQL, with only the session mocked: an accountant creates the axis
 * (idempotent, 201 then 200), a read-only member reads the funds but cannot
 * create the axis, a company is refused, another company's fiscal year
 * answers as missing. The authorization matrix covers every role.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('dedicated_funds_routes')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), enforceRateLimit: vi.fn(async () => {}) }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>

let prisma: typeof import('@/lib/prisma').prisma
const routes = {} as { funds: Record<string, Handler>; axis: Record<string, Handler> }

const USERS = {
  accountant: { id: 'u-acc', email: 'acc@test.local', name: 'Comptable', role: 'user' },
  viewer: { id: 'u-view', email: 'view@test.local', name: 'Lecture', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre société', role: 'user' },
}

async function call(as: keyof typeof USERS, route: 'funds' | 'axis', method: string, path: string, body?: unknown) {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
  return routes[route][method](request, { params: Promise.resolve({}) })
}

describe.skipIf(!available)('dedicated funds routes (PostgreSQL)', () => {
  let assoId: string
  let assoYearId: string
  let companyId: string
  let companyYearId: string

  beforeAll(async () => {
    await prepareTestDatabase('dedicated_funds_routes')
    ;({ prisma } = await import('@/lib/prisma'))
    routes.funds = await import('@/app/api/dedicated-funds/route')
    routes.axis = await import('@/app/api/dedicated-funds/axis/route')
  })

  beforeEach(async () => {
    await prepareTestDatabase('dedicated_funds_routes')
    const year = { year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') }
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso-routes', siren: '980000001', legalType: 'ASSOCIATION' } })).id
    companyId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas-routes', siren: '980000002', legalType: 'SAS' } })).id
    assoYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, ...year } })).id
    companyYearId = (await prisma.fiscalYear.create({ data: { companyId, ...year } })).id
    await seedMembership(prisma, USERS.accountant.id, assoId, 'accountant')
    await seedMembership(prisma, USERS.viewer.id, assoId, 'viewer')
    await seedMembership(prisma, USERS.outsider.id, companyId, 'companyAdmin')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('creates the axis with 201 then returns the same one with 200', async () => {
    const first = await call('accountant', 'axis', 'POST', '/api/dedicated-funds/axis', { companyId: assoId })
    expect(first.status).toBe(201)
    const created = await first.json()
    expect(created.axis.name).toBe('Fonds dédiés')
    expect(created.created).toBe(true)
    const second = await call('accountant', 'axis', 'POST', '/api/dedicated-funds/axis', { companyId: assoId })
    expect(second.status).toBe(200)
    expect((await second.json()).axis.id).toBe(created.axis.id)
  })

  it('refuses a company with a 409 in French', async () => {
    const res = await call('outsider', 'axis', 'POST', '/api/dedicated-funds/axis', { companyId })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Seule une association peut avoir un axe Fonds dédiés.')
  })

  it('does not let a read-only member create the axis', async () => {
    const res = await call('viewer', 'axis', 'POST', '/api/dedicated-funds/axis', { companyId: assoId })
    expect(res.status).toBe(403)
    expect(await prisma.analyticAxis.count({ where: { companyId: assoId } })).toBe(0)
  })

  it('lets a read-only member read the funds of the active year', async () => {
    await call('accountant', 'axis', 'POST', '/api/dedicated-funds/axis', { companyId: assoId })
    const res = await call('viewer', 'funds', 'GET', `/api/dedicated-funds?companyId=${assoId}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.unsupportedReason).toBeNull()
    expect(body.report.fiscalYear.id).toBe(assoYearId)
    expect(body.report.axis.name).toBe('Fonds dédiés')
  })

  it('answers a company with the reason and no report, and a foreign fiscal year with 404', async () => {
    const res = await call('outsider', 'funds', 'GET', `/api/dedicated-funds?companyId=${companyId}`)
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.unsupportedReason).toContain('propres aux associations')
    expect(body.report).toBeNull()
    const foreign = await call('accountant', 'funds', 'GET', `/api/dedicated-funds?companyId=${assoId}&fiscalYearId=${companyYearId}`)
    expect(foreign.status).toBe(404)
  })

  it('answers a member of another company as if the company did not exist', async () => {
    const res = await call('outsider', 'funds', 'GET', `/api/dedicated-funds?companyId=${assoId}`)
    expect(res.status).toBe(404)
  })
})
