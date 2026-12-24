/**
 * HelloAsso payouts received at the bank (lib/banking/helloasso-payouts.service.ts),
 * against PostgreSQL. From the cutover date, a payout settles what HelloAsso
 * owes the association (PCG 467): debit bank, credit 467100. Its donations are
 * already booked one by one on 75411 (ANC 2018-06, art. 320-2), so no donation
 * rule books it again. Before the cutover, nothing changes. HelloAsso is a fake
 * HTTP server. Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_payouts')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
})

vi.mock('@/lib/session', async () => ({ getCurrentUser: async () => (await import('./fixtures/helloasso')).ADMIN }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { addFiscalYear, bankCredit, entryOf, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
let prisma: Prisma
let connectRoute: Handler
let applyRuleRoute: Handler
let bookHelloAssoPayouts: typeof import('@/lib/banking/helloasso-payouts.service').bookHelloAssoPayouts
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let disconnectConnection: typeof import('@/lib/banking/connections.service').disconnectConnection
let ensureDefaultDonationRules: typeof import('@/lib/transactions/default-donation-rules').ensureDefaultDonationRules
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')
const PAYOUT_LABEL = 'VIREMENT DE HELLOASSOPAY HELLOASSO'
const REFUSAL =
  'La règle « Versements HelloAsso » est une règle de don\u00a0: depuis la date de bascule, un versement HelloAsso solde le compte HelloAsso (467), ses dons sont déjà comptabilisés un par un.'

async function post(handler: Handler, path: string, body: unknown, params: Record<string, string> = {}) {
  const request = new NextRequest(`https://kledg.example.com${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await handler(request, { params: Promise.resolve(params) })
  return { status: response.status, body: await response.json() }
}

const connect = (cutoverDate = '2026-03-01') =>
  post(connectRoute, '/api/integrations', {
    companyId: association.company,
    provider: 'HELLOASSO',
    type: 'BANKING',
    credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
    features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
    config: { organizationSlug: HELLOASSO_SLUG, cutoverDate },
  })

const credit = (date: string, label = PAYOUT_LABEL, amount = 320) => bankCredit(prisma, association.bankAccount, date, label, amount)

async function applyByHand(transactionId: string, ruleName: string) {
  const rule = await prisma.transactionRule.findFirstOrThrow({ where: { companyId: association.company, name: ruleName }, select: { id: true } })
  return post(applyRuleRoute, `/api/transactions/${transactionId}/apply-rule`, { ruleId: rule.id }, { id: transactionId })
}

const settled = (amount: number) => ({
  status: 'draft',
  donationSource: null,
  lines: [
    ['512000', amount, 0],
    ['467100', 0, amount],
  ],
})

const bookedAsDonation = {
  status: 'draft',
  donationSource: 'helloasso',
  lines: [
    ['512000', 320, 0],
    ['75411', 0, 320],
  ],
}

describe.skipIf(!available)('HelloAsso payouts', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_payouts')
    ;({ prisma } = await import('@/lib/prisma'))
    connectRoute = (await import('@/app/api/integrations/route')).POST as Handler
    applyRuleRoute = (await import('@/app/api/transactions/[id]/apply-rule/route')).POST as Handler
    ;({ bookHelloAssoPayouts } = await import('@/lib/banking/helloasso-payouts.service'))
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    ;({ disconnectConnection } = await import('@/lib/banking/connections.service'))
    ;({ ensureDefaultDonationRules } = await import('@/lib/transactions/default-donation-rules'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_payouts')
    association = await seedAssociation(prisma)
    await ensureDefaultDonationRules(association.company)
    stubHelloAsso(() => [])
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('books a HelloAsso credit dated on or after the cutover as a draft, debit bank and credit 467100, whatever its amount', async () => {
    await connect()
    const onCutover = await credit('2026-03-01', PAYOUT_LABEL, 320)
    const later = await credit('2026-06-15', 'Versement HelloAsso', 47.5)

    const result = await refreshCompany(association.company)

    expect(await entryOf(prisma, onCutover.id)).toEqual(settled(320))
    expect(await entryOf(prisma, later.id)).toEqual(settled(47.5))
    expect(result.rulesExecution).toMatchObject({ transactionsProcessed: 2, transactionsFailed: 0 })
  })

  it('books a payout once, however often it runs, and leaves a pending credit alone', async () => {
    await connect()
    const payout = await credit('2026-06-15')
    const pending = await credit('2026-06-16', `${PAYOUT_LABEL} EN ATTENTE`)
    await prisma.bankTransaction.update({ where: { id: pending.id }, data: { status: 'pending' } })

    expect(await bookHelloAssoPayouts(association.company)).toEqual({ booked: 1, failures: [] })
    expect(await bookHelloAssoPayouts(association.company)).toEqual({ booked: 0, failures: [] })

    expect(await entryOf(prisma, payout.id)).toEqual(settled(320))
    expect(await entryOf(prisma, pending.id)).toBeNull()
  })

  it('settles the payout on 467100 even when HelloAsso stops answering after the connection', async () => {
    await connect()
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }))
    const payout = await credit('2026-06-15')

    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(320))
  })

  it('still books a credit dated before the cutover by the donation rule, and leaves existing entries unchanged', async () => {
    const alreadyBooked = await credit('2026-02-10', `${PAYOUT_LABEL} FEVRIER`)
    await refreshCompany(association.company)
    await connect()
    const beforeCutover = await credit('2026-02-28')

    await refreshCompany(association.company)

    expect(await entryOf(prisma, beforeCutover.id)).toEqual(bookedAsDonation)
    expect(await entryOf(prisma, alreadyBooked.id)).toEqual(bookedAsDonation)
    expect(await prisma.accountingEntry.count({ where: { companyId: association.company } })).toBe(2)
  })

  it('refuses a donation rule applied by hand to a payout from the cutover, also after HelloAsso is disconnected', async () => {
    await connect()
    await refreshCompany(association.company)
    const payout = await credit('2026-06-15')

    expect(await applyByHand(payout.id, 'Versements HelloAsso')).toEqual({ status: 409, body: { error: REFUSAL } })
    expect((await applyByHand(payout.id, 'Dons par virement')).status).toBe(409)

    const connection = await prisma.bankConnection.findFirstOrThrow({ where: { companyId: association.company, provider: 'HELLOASSO' } })
    await disconnectConnection(connection.id, association.company)

    expect(await applyByHand(payout.id, 'Versements HelloAsso')).toEqual({ status: 409, body: { error: REFUSAL } })
    expect(await entryOf(prisma, payout.id)).toBeNull()

    await refreshCompany(association.company)
    expect(await entryOf(prisma, payout.id)).toEqual(settled(320))
  })

  it('still applies a donation rule by hand to a payout before the cutover and to another transfer after it', async () => {
    await connect()
    const before = await credit('2026-02-28')
    const transfer = await credit('2026-06-15', 'VIREMENT DE M DUPONT', 320)

    expect((await applyByHand(before.id, 'Versements HelloAsso')).status).toBe(200)
    expect((await applyByHand(transfer.id, 'Dons par virement')).status).toBe(200)
  })

  it('leaves a payout of a closed fiscal year alone, without reporting it at every refresh', async () => {
    await connect()
    const payout = await credit('2026-06-15')
    await addFiscalYear(prisma, association, 2027)
    await prisma.fiscalYear.update({ where: { id: association.years[2026] }, data: { isClosed: true } })

    const result = await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toBeNull()
    expect(result.rulesExecution).toMatchObject({ success: true, transactionsProcessed: 0, transactionsFailed: 0 })
  })

  // A donation read before the cutover and paid out before it would be booked on 75411 one by one, then again by its payout
  it('refuses a cutover date later than today, so a donation is never booked twice', async () => {
    const donation = helloAssoPayment(901, '2026-06-20T12:00:00+02:00', [{ id: 11, type: 'Donation', shareAmount: 3000 }])
    const payments = [donation]
    stubHelloAsso(() => payments)

    expect(await connect('2026-07-15')).toEqual({
      status: 400,
      body: { error: "La date de bascule ne peut pas être après aujourd'hui\u00a0: choisissez aujourd'hui ou une date passée." },
    })
    expect((await connect('2026-06-30')).status).toBe(200)
    await refreshCompany(association.company)

    // HelloAsso pays the donation out and the bank receives it
    vi.setSystemTime(new Date('2026-07-03T08:00:00Z'))
    payments[0] = { ...donation, cashOutDate: '2026-07-02T10:00:00+02:00' } as typeof donation
    const payout = await credit('2026-07-02', PAYOUT_LABEL, 30)
    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await prisma.entryLine.count({ where: { account: { companyId: association.company, code: '75411' } } })).toBe(1)
  })

  it('accepts today as the cutover date, the day in Paris', async () => {
    // 00:30 on the 1st of July in Paris
    vi.setSystemTime(new Date('2026-06-30T22:30:00Z'))

    expect((await connect('2026-07-01')).status).toBe(200)
  })

  it('reports a payout it cannot book, without booking it as a donation', async () => {
    await connect()
    await prisma.journal.deleteMany({ where: { companyId: association.company } })
    const payout = await credit('2026-06-15')

    const result = await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toBeNull()
    expect(result.rulesExecution).toMatchObject({
      transactionsProcessed: 0,
      transactionsFailed: 1,
      transactionsSkipped: 0,
      failures: [{ transactionId: payout.id, error: 'Journal BQ introuvable.' }],
    })
  })
})
