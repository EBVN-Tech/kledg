/**
 * POST /api/dedicated-funds/entries against PostgreSQL, with only the session
 * mocked: an accountant prepares the draft entry of a report (201), asking
 * again answers the same entry (200), a read-only member is refused (entries:create),
 * a company is refused, a refused amount is a 400 in French. The authorization
 * matrix covers every role.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('dedicated_funds_entries_route')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), enforceRateLimit: vi.fn(async () => {}) }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'
import type { FundsBooks } from '@/lib/dedicated-funds/__tests__/helpers/funds-books'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>

let prisma: typeof import('@/lib/prisma').prisma
let seed: typeof import('@/lib/dedicated-funds/__tests__/helpers/funds-books').seedFundsBooks
let route: Record<string, Handler>

const USERS = {
  accountant: { id: 'u-acc', email: 'acc@test.local', name: 'Comptable', role: 'user' },
  viewer: { id: 'u-view', email: 'view@test.local', name: 'Lecture', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre société', role: 'user' },
}

async function post(as: keyof typeof USERS, body: unknown) {
  state.user = USERS[as]
  const request = new NextRequest('http://localhost/api/dedicated-funds/entries', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
  return route.POST(request, { params: Promise.resolve({}) })
}

describe.skipIf(!available)('dedicated funds entries route (PostgreSQL)', () => {
  let b: FundsBooks

  const body = (over: Record<string, unknown> = {}) => ({ companyId: b.companyId, fiscalYearId: b.fy2026, tagId: b.tags.camp, kind: 'report', amountCents: 500_000, ...over })
  const fundEntries = () => prisma.accountingEntry.count({ where: { companyId: b.companyId, lines: { some: { account: { code: '6894' } } } } })

  beforeAll(async () => {
    await prepareTestDatabase('dedicated_funds_entries_route')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ seedFundsBooks: seed } = await import('@/lib/dedicated-funds/__tests__/helpers/funds-books'))
    route = await import('@/app/api/dedicated-funds/entries/route')
  })

  beforeEach(async () => {
    await prepareTestDatabase('dedicated_funds_entries_route')
    b = await seed(prisma, { siren: '963000001', slug: 'entries-route' })
    await b.post(b.fy2026, '2026-03-01', '512000', '741000', '10000.00', { tag: { code: '741000', tagId: b.tags.camp } })
    await b.post(b.fy2026, '2026-06-01', '6064', '512000', '5000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    await seedMembership(prisma, USERS.accountant.id, b.companyId, 'accountant')
    await seedMembership(prisma, USERS.viewer.id, b.companyId, 'viewer')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('lets an accountant prepare the draft: 201, then 200 with the same entry', async () => {
    const first = await post('accountant', body())
    expect(first.status).toBe(201)
    const created = await first.json()
    expect(created).toMatchObject({ created: true, status: 'draft', kind: 'report', amountCents: 500_000 })
    const second = await post('accountant', body())
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ entryId: created.entryId, created: false })
    expect(await fundEntries()).toBe(1)
  })

  it('does not let a read-only member prepare an entry', async () => {
    const res = await post('viewer', body())
    expect(res.status).toBe(403)
    expect(await fundEntries()).toBe(0)
  })

  it('refuses a company with a 409 in French', async () => {
    const sas = await seed(prisma, { siren: '963000002', slug: 'entries-route-sas' })
    await prisma.company.update({ where: { id: sas.companyId }, data: { legalType: 'SAS' } })
    await seedMembership(prisma, USERS.outsider.id, sas.companyId, 'companyAdmin')
    const res = await post('outsider', { companyId: sas.companyId, fiscalYearId: sas.fy2026, tagId: sas.tags.camp, kind: 'report', amountCents: 100 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Seule une association peut avoir un axe Fonds dédiés.')
  })

  it('answers 400 with the message of the refused amount', async () => {
    const res = await post('accountant', body({ amountCents: 1_000_001 }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Le report ne peut pas dépasser les ressources étiquetées de l'exercice (10 000,00 €).")
  })

  it('answers 400 for a body that is not a report or a utilisation', async () => {
    const res = await post('accountant', body({ kind: 'transfer' }))
    expect(res.status).toBe(400)
    expect(await fundEntries()).toBe(0)
  })

  it('answers a member of another company as if the company did not exist', async () => {
    const res = await post('outsider', body())
    expect(res.status).toBe(404)
  })
})
