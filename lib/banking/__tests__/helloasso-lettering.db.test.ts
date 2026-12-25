/**
 * HelloAsso payouts matched with the payments they contain and lettered with
 * them on the HelloAsso account (lib/banking/helloasso-lettering.service.ts),
 * against PostgreSQL. A group is lettered in full or not at all, between
 * validated entries of one fiscal year (docs/lettrage-et-tiers.md; FEC
 * EcritureLet and DateLet, LPF art. A47 A-1). HelloAsso is a fake HTTP server.
 * Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_lettering')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
})

vi.mock('@/lib/session', async () => ({ getCurrentUser: async () => (await import('./fixtures/helloasso')).ADMIN }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { bankCredit, exportRow, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request) => Promise<Response>
let prisma: Prisma
let connectRoute: Handler
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let validateEntries: typeof import('@/lib/accounting/services/entry-lifecycle.service').validateEntries
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')
const PAYOUT_LABEL = 'VIREMENT DE HELLOASSOPAY HELLOASSO'

let payments: unknown[] = []
let exports: Record<number, unknown[]> = {}

async function connect() {
  const request = new NextRequest('https://kledg.example.com/api/integrations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      companyId: association.company,
      provider: 'HELLOASSO',
      type: 'BANKING',
      credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
      features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
      config: { organizationSlug: HELLOASSO_SLUG, cutoverDate: '2026-03-01' },
    }),
  })
  expect((await connectRoute(request)).status).toBe(200)
}

/** A donation of `euros` paid on 5 June, part of the payout `payoutId` made on `paidOutOn`. */
const donation = (id: number, euros: number, payoutId?: number, paidOutOn = '2026-06-10', overrides: Record<string, unknown> = {}) =>
  helloAssoPayment(id, '2026-06-05T12:00:00+02:00', [{ id: id * 10, type: 'Donation', shareAmount: euros * 100 }], {
    ...(payoutId && { idCashOut: payoutId, cashOutDate: `${paidOutOn}T10:00:00+02:00` }),
    ...overrides,
  })

const transfer = (euros: number, day = '2026-06-12') => bankCredit(prisma, association.bankAccount, day, PAYOUT_LABEL, euros)

const refresh = () => refreshCompany(association.company)

/** The treasurer validates every draft. */
async function validateDrafts(except: string[] = []) {
  const drafts = await prisma.accountingEntry.findMany({
    where: { companyId: association.company, status: 'draft', id: { notIn: except } },
    select: { id: true },
  })
  const result = await validateEntries(association.company, drafts.map((entry) => entry.id))
  expect(result.errors).toEqual([])
}

/** The lines of 467100 as [debit, credit, lettering code], smallest first. */
async function claimLines() {
  const lines = await prisma.entryLine.findMany({
    where: { account: { code: '467100' }, accountingEntry: { companyId: association.company } },
    select: { debit: true, credit: true, letteringCode: true },
  })
  return lines
    .map((line) => [Number(line.debit), Number(line.credit), line.letteringCode] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

/** Connected; the payments are read and booked, the transfer is booked, every entry validated. */
async function booked(next: unknown[]) {
  await connect()
  payments = next
  await refresh()
  await validateDrafts()
}

describe.skipIf(!available)('HelloAsso payout lettering', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_lettering')
    ;({ prisma } = await import('@/lib/prisma'))
    connectRoute = (await import('@/app/api/integrations/route')).POST as Handler
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    ;({ validateEntries } = await import('@/lib/accounting/services/entry-lifecycle.service'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_lettering')
    association = await seedAssociation(prisma)
    payments = []
    exports = {}
    stubHelloAsso(() => payments, () => exports)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('letters a 320 € payout with the payments its export lists, under one code, at the refresh', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(320)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001)])

    await refresh()

    expect(await claimLines()).toEqual([
      [0, 320, 'AA'],
      [120, 0, 'AA'],
      [200, 0, 'AA'],
    ])
  })
})
