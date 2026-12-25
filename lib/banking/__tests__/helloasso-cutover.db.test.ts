/**
 * The cutover date of a HelloAsso connection (lib/banking/helloasso-cutover.service.ts),
 * against PostgreSQL: a date is accepted only when every payment is counted
 * exactly once. Payouts received before the cutover stay booked as they are
 * (75411, ANC 2018-06, art. 320-2), payments paid out from it on are booked
 * one by one, each operation once (PCG art. 1031-2). HelloAsso is a fake HTTP
 * server. Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_cutover')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
})

vi.mock('@/lib/session', async () => ({ getCurrentUser: async () => (await import('./fixtures/helloasso')).ADMIN }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { bankCredit, entryOf, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
let prisma: Prisma
let connectRoute: Handler
let verifyRoute: Handler
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let disconnectConnection: typeof import('@/lib/banking/connections.service').disconnectConnection
let ensureDefaultDonationRules: typeof import('@/lib/transactions/default-donation-rules').ensureDefaultDonationRules
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')
const PAYOUT_LABEL = 'VIREMENT DE HELLOASSOPAY HELLOASSO'

async function post(handler: Handler, path: string, body: unknown) {
  const request = new NextRequest(`https://kledg.example.com${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await handler(request, { params: Promise.resolve({}) })
  return { status: response.status, body: await response.json() }
}

const connection = (cutoverDate: string, accounts?: Record<string, string>) => ({
  companyId: association.company,
  provider: 'HELLOASSO',
  type: 'BANKING',
  credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
  features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
  config: { organizationSlug: HELLOASSO_SLUG, cutoverDate, accounts },
})

const connect = (cutoverDate: string, accounts?: Record<string, string>) =>
  post(connectRoute, '/api/integrations', connection(cutoverDate, accounts))

const verify = (cutoverDate: string) => post(verifyRoute, '/api/integrations/verify', connection(cutoverDate))

const credit = (date: string, amount = 30) => bankCredit(prisma, association.bankAccount, date, PAYOUT_LABEL, amount)

/** A 30 € donation HelloAsso paid out on `cashOutDate` (noon in Paris), as payout `idCashOut` when given. */
const paidOut = (id: number, cashOutDate: string, idCashOut?: number) =>
  helloAssoPayment(id, `${cashOutDate.slice(0, 8)}05T12:00:00+01:00`, [{ id: id * 10, type: 'Donation', shareAmount: 3000 }], {
    cashOutDate: `${cashOutDate}T12:00:00+01:00`,
    idCashOut,
  })

const nothingCreated = async () => ({
  integrations: await prisma.integration.count({ where: { companyId: association.company } }),
  connections: await prisma.bankConnection.count({ where: { companyId: association.company, provider: 'HELLOASSO' } }),
  rules: await prisma.transactionRule.count({ where: { companyId: association.company, conditions: { some: { conditionType: 'operationType' } } } }),
  ledgerAccounts: await prisma.account.count({ where: { companyId: association.company, code: '467100' } }),
})
const NOTHING = { integrations: 0, connections: 0, rules: 0, ledgerAccounts: 0 }

/** Lines and balance of the accounts, drafts included, as [number of lines, debit minus credit]. */
async function ledger(code: string) {
  const lines = await prisma.entryLine.findMany({ where: { account: { companyId: association.company, code } }, select: { debit: true, credit: true } })
  return [lines.length, lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)]
}

/** A refusal of the cutover date: the dialog shows its reason next to the date field. */
const dateRefused = (status: number, error: string) => ({ status, body: { error, field: 'cutoverDate' } })

const laterCutover = (day: string) =>
  `Un virement HelloAsso du ${day} est déjà comptabilisé\u00a0: choisissez une date de bascule après le ${day}.`

const notReceived = (payoutDay: string, cutoverDay: string) =>
  `Le versement HelloAsso du ${payoutDay} n'a pas de virement reçu en banque avant le ${cutoverDay}\u00a0: choisissez le ${payoutDay} comme date de bascule, ou un jour postérieur à la réception du virement.`

describe.skipIf(!available)('HelloAsso cutover date', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_cutover')
    ;({ prisma } = await import('@/lib/prisma'))
    connectRoute = (await import('@/app/api/integrations/route')).POST as Handler
    verifyRoute = (await import('@/app/api/integrations/verify/route')).POST as Handler
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    ;({ disconnectConnection } = await import('@/lib/banking/connections.service'))
    ;({ ensureDefaultDonationRules } = await import('@/lib/transactions/default-donation-rules'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_cutover')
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

  it('refuses a cutover on or before a HelloAsso credit already reconciled, naming the latest one, and creates nothing', async () => {
    await credit('2026-03-02')
    await credit('2026-04-10')
    await refreshCompany(association.company)

    for (const cutoverDate of ['2026-03-01', '2026-04-10']) {
      expect(await connect(cutoverDate)).toEqual(dateRefused(409, laterCutover('10/04/2026')))
    }
    expect(await nothingCreated()).toEqual(NOTHING)
    expect((await connect('2026-04-11')).status).toBe(200)
  })

  it('refuses a cutover between a payout and its transfer, and says which date to choose', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-28', 7001)])

    expect(await connect('2026-03-01')).toEqual(dateRefused(409, notReceived('28/02/2026', '01/03/2026')))
    expect(await nothingCreated()).toEqual(NOTHING)
  })

  it('accepts only a cutover after a transfer already booked as a donation', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-28', 7001)])
    await credit('2026-03-02')
    await refreshCompany(association.company)

    expect(await connect('2026-02-28')).toEqual(dateRefused(409, laterCutover('02/03/2026')))
    expect(await connect('2026-03-01')).toEqual(dateRefused(409, laterCutover('02/03/2026')))
    expect((await connect('2026-03-03')).status).toBe(200)
  })

  it('accepts the payout day when its transfer is not reconciled, and counts the donations once', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-28', 7001)])
    const transfer = await credit('2026-03-02')

    expect((await connect('2026-02-28')).status).toBe(200)
    await refreshCompany(association.company)

    expect(await entryOf(prisma, transfer.id)).toMatchObject({ donationSource: null })
    expect(await ledger('75411')).toEqual([1, -30])
    expect(await ledger('467100')).toEqual([2, 0])
  })

  it.each([
    ['two payouts of HelloAsso on two days', paidOut(901, '2026-02-20', 7001), paidOut(902, '2026-02-25', 7002)],
    ['two payouts HelloAsso made the same day', paidOut(901, '2026-02-25', 7001), paidOut(902, '2026-02-25', 7002)],
    ['two payout days without a payout id', paidOut(901, '2026-02-20'), paidOut(902, '2026-02-25')],
  ])('asks for one received credit per payout: %s', async (_case, first, second) => {
    stubHelloAsso(() => [first, second])
    await credit('2026-02-26')

    const refused = await connect('2026-03-01')
    expect(refused).toEqual(dateRefused(409, notReceived('25/02/2026', '01/03/2026')))

    await credit('2026-02-27')
    expect((await connect('2026-03-01')).status).toBe(200)
  })

  it('takes the payments of one payout together', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-25', 7001), paidOut(902, '2026-02-25', 7001)])
    await credit('2026-02-26')

    expect((await connect('2026-03-01')).status).toBe(200)
  })

  it('does not let the late transfer of an older payout hide a missing one, and names the missing payout', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-18', 7000), paidOut(902, '2026-02-24', 7001)])
    await credit('2026-02-24')

    expect(await connect('2026-03-01')).toEqual(dateRefused(409, notReceived('24/02/2026', '01/03/2026')))
    expect(await nothingCreated()).toEqual(NOTHING)
  })

  it('accepts an older and a recent payout once each has its transfer', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-18', 7000), paidOut(902, '2026-02-24', 7001)])
    await credit('2026-02-24')
    await credit('2026-02-26')

    expect((await connect('2026-03-01')).status).toBe(200)
  })

  it('does not give an older payout a transfer received more than 10 days after it', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-12', 7000), paidOut(902, '2026-02-24', 7001)])
    await credit('2026-02-26')

    expect((await connect('2026-03-01')).status).toBe(200)
  })

  it('reads the payments of the 12 months before the cutover', async () => {
    const reads = stubHelloAsso(() => [])

    await connect('2026-03-01')

    expect(reads[0]?.searchParams.get('from')).toBe('2025-03-01T00:00:00.000Z')
  })

  it('does not take a credit HelloAsso never completed for the transfer of a payout', async () => {
    stubHelloAsso(() => [paidOut(901, '2026-02-25', 7001)])
    const pending = await credit('2026-02-26')
    await prisma.bankTransaction.update({ where: { id: pending.id }, data: { status: 'declined' } })

    expect((await connect('2026-03-01')).status).toBe(409)
  })

  it('does not take a declined credit marked as checked for a credit already booked', async () => {
    const declined = await credit('2026-04-10')
    await prisma.bankTransaction.update({ where: { id: declined.id }, data: { status: 'declined', reconciled: true } })

    expect((await connect('2026-03-01')).status).toBe(200)
  })

  it('refuses with the French reason when HelloAsso cannot be read, and creates nothing', async () => {
    vi.stubGlobal('fetch', async () => new Response('internal detail', { status: 503 }))
    const reason = 'HelloAsso est indisponible pour le moment. Réessayez dans quelques minutes.'

    expect(await connect('2026-03-01')).toEqual({ status: 502, body: { error: reason } })
    expect(await verify('2026-03-01')).toEqual({ status: 400, body: { valid: false, error: reason } })
    expect(await nothingCreated()).toEqual(NOTHING)
  })

  it('runs none of the date checks when reconnecting with the frozen cutover date', async () => {
    const payments: unknown[] = [helloAssoPayment(901, '2026-06-10T12:00:00+02:00', [{ id: 11, type: 'Donation', shareAmount: 3000 }])]
    stubHelloAsso(() => payments)
    await connect('2026-03-01')
    await refreshCompany(association.company)
    await credit('2026-06-15')
    await refreshCompany(association.company)
    const { id } = await prisma.bankConnection.findFirstOrThrow({ where: { companyId: association.company, provider: 'HELLOASSO' } })
    await disconnectConnection(id, association.company)
    // A payout the bank never received, and a reconciled credit after the cutover: both would refuse a new connection
    payments.push(paidOut(902, '2026-02-25', 7001))

    expect((await verify('2026-03-01')).status).toBe(200)
    expect((await connect('2026-03-01')).status).toBe(200)
  })

  describe('POST /api/integrations/verify', () => {
    const refused = (error: string) => ({ status: 400, body: { valid: false, error, field: 'cutoverDate' } })

    it('gives the same refusals as the creation, and saves nothing', async () => {
      stubHelloAsso(() => [paidOut(901, '2026-02-28', 7001)])

      expect(await verify('2026-03-01')).toEqual(refused(notReceived('28/02/2026', '01/03/2026')))

      await credit('2026-03-02')
      await refreshCompany(association.company)
      expect(await verify('2026-03-01')).toEqual(refused(laterCutover('02/03/2026')))
      expect(await nothingCreated()).toEqual(NOTHING)
    })

    it('accepts a date the creation accepts, and saves nothing', async () => {
      expect(await verify('2026-03-01')).toEqual({ status: 200, body: { valid: true, organization: { bankAccountsCount: 1 } } })
      expect(await nothingCreated()).toEqual(NOTHING)
    })

    async function refusedWithoutCallingHelloAsso(cutoverDate: string, status: number, message: string) {
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      expect(await verify(cutoverDate)).toEqual(refused(message))
      expect(await connect(cutoverDate)).toEqual(dateRefused(status, message))
      expect(fetchSpy).not.toHaveBeenCalled()
    }

    it('refuses a cutover later than today without calling HelloAsso', async () => {
      await refusedWithoutCallingHelloAsso(
        '2026-07-15',
        400,
        "La date de bascule ne peut pas être après aujourd'hui\u00a0: choisissez aujourd'hui ou une date passée.",
      )
    })

    it('refuses a cutover outside an open fiscal year without calling HelloAsso', async () => {
      await refusedWithoutCallingHelloAsso('2025-12-31', 400, 'La date de bascule doit être dans un exercice ouvert.')
    })

    it('refuses a date other than the frozen one without calling HelloAsso', async () => {
      stubHelloAsso(() => [helloAssoPayment(901, '2026-06-10T12:00:00+02:00', [{ id: 11, type: 'Donation', shareAmount: 3000 }])])
      await connect('2026-03-01')
      await refreshCompany(association.company)
      const { id } = await prisma.bankConnection.findFirstOrThrow({ where: { companyId: association.company, provider: 'HELLOASSO' } })
      await disconnectConnection(id, association.company)

      await refusedWithoutCallingHelloAsso(
        '2026-04-01',
        409,
        'La date de bascule HelloAsso de cette association est le 01/03/2026 et ne change plus\u00a0: des opérations HelloAsso sont déjà enregistrées.',
      )
    })

    it('refuses a company that is not an association without calling HelloAsso', async () => {
      await prisma.company.update({ where: { id: association.company }, data: { legalType: 'SAS' } })

      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      const error = 'HelloAsso ne se connecte qu’à une association.'
      // Not a refusal of the date: no `field`, so the dialog shows it on its own
      expect(await verify('2026-03-01')).toEqual({ status: 400, body: { valid: false, error } })
      expect(await connect('2026-03-01')).toEqual({ status: 409, body: { error } })
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })
})
