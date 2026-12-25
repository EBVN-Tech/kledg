/**
 * A HelloAsso connection through the bank sync, against PostgreSQL: the
 * payments of the association are the lines of a HelloAsso account, stored
 * once however often they are read, and the client secret is encrypted at
 * rest. HelloAsso itself is a fake HTTP server (global fetch).
 * Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_sync')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
})

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import type { ListTransactionsQuery } from '@/lib/transactions/list-transactions.service'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
let prisma: Prisma
let syncIntegration: typeof import('@/lib/integrations/sync').syncIntegration
let credentials: typeof import('@/lib/banking/credentials')
let listTransactions: typeof import('@/lib/transactions/list-transactions.service').listTransactions
let readMaskedCredentials: typeof import('@/lib/integrations/read-masked-credentials.service').readMaskedCredentials

const NOW = new Date('2026-06-30T08:00:00Z')
const SLUG = 'les-amis-du-quartier'
const SECRET = 'helloasso-client-secret-0123456789'
const ids = {} as { company: string; integration: string }

const donationAndMembership = {
  id: 901,
  state: 'Authorized',
  date: '2026-06-10T12:00:00+02:00',
  amount: 5000,
  amountTip: 450,
  items: [
    { id: 11, type: 'Donation', shareAmount: 3000 },
    { id: 12, type: 'Membership', shareAmount: 2000 },
  ],
  payer: { firstName: 'Léa', lastName: 'Martin', email: 'lea.martin@example.org' },
  order: { id: 77 },
}

/** Token and payments of HelloAsso: `pages` in turn, then an empty one; the bodies of the token requests are kept. */
function stubHelloAsso(pages: unknown[][]) {
  const tokenRequests: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    if (url.pathname === '/oauth2/token') {
      tokenRequests.push(new URLSearchParams(String(init.body)))
      return Response.json({ access_token: 'token', expires_in: 1800 })
    }
    const index = Number(url.searchParams.get('continuationToken') ?? 0)
    return Response.json({ data: pages[index] ?? [], pagination: { continuationToken: String(index + 1) } })
  })
  return tokenRequests
}

async function seed() {
  const company = await prisma.company.create({ data: { name: 'Les Amis du quartier', slug: SLUG, siren: '111111111' } })
  const integration = await prisma.integration.create({
    data: {
      companyId: company.id,
      provider: 'HELLOASSO',
      type: 'BANKING',
      name: 'HelloAsso',
      status: 'active',
      credentials: credentials.sealCredentials('HELLOASSO', { clientId: 'the-client-id', clientSecret: SECRET }, process.env.ENCRYPTION_KEY!, company.id) as object,
      credentialsEncrypted: true,
      config: { organizationSlug: SLUG, cutoverDate: '2026-01-01' },
      featureConfigs: { create: [{ feature: 'BANKING_ACCOUNTS' }, { feature: 'BANKING_TRANSACTIONS' }] },
    },
  })
  Object.assign(ids, { company: company.id, integration: integration.id })
}

const sync = () => syncIntegration(ids.integration, process.env.ENCRYPTION_KEY!, undefined, { now: NOW })

const storedLines = () =>
  prisma.bankTransaction.findMany({
    where: { bankAccount: { bankConnection: { companyId: ids.company } } },
    select: { externalTransactionId: true, amount: true, side: true, label: true, operationType: true, providerData: true },
    orderBy: { externalTransactionId: 'asc' },
  })

describe.skipIf(!available)('HelloAsso sync', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_sync')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ syncIntegration } = await import('@/lib/integrations/sync'))
    ;({ listTransactions } = await import('@/lib/transactions/list-transactions.service'))
    credentials = await import('@/lib/banking/credentials')
    ;({ readMaskedCredentials } = await import('@/lib/integrations/read-masked-credentials.service'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_sync')
    await seed()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('stores the client secret encrypted, sends it to HelloAsso and only shows it masked', async () => {
    const tokenRequests = stubHelloAsso([[donationAndMembership]])

    const row = await prisma.integration.findUniqueOrThrow({ where: { id: ids.integration } })
    expect(JSON.stringify(row.credentials)).not.toContain(SECRET)
    expect(row.credentials).toMatchObject({ clientId: 'the-client-id' })

    expect((await sync()).errors).toEqual([])
    expect(tokenRequests[0].get('client_secret')).toBe(SECRET)
    expect((await readMaskedCredentials(ids.company, ids.integration)).credentials).toEqual({
      login: 'the-client-id',
      secretKeyMasked: '••••6789',
      hasSecretKey: true,
    })
  })

  it('lists, offers and filters the operation types of the synced lines', async () => {
    stubHelloAsso([[donationAndMembership]])
    expect((await sync()).errors).toEqual([])
    // Another provider's code in the column has no French label: it stays out of the list and of the filter
    const manual = await prisma.bankConnection.create({ data: { companyId: ids.company, provider: 'MANUAL' } })
    const other = await prisma.bankAccount.create({ data: { bankConnectionId: manual.id, externalAccountId: 'manual:1', name: 'Caisse' } })
    await prisma.bankTransaction.create({
      data: { bankAccountId: other.id, externalTransactionId: 's-1', date: NOW, label: 'Paiement', amount: 10, side: 'credit', operationType: 'stripe.charge' },
    })
    const list = (query: Partial<ListTransactionsQuery> = {}) => listTransactions({ companyId: ids.company, ...query })

    const all = await list({ includeCategories: true })
    expect(Object.fromEntries(all.transactions.map((t) => [t.externalTransactionId, t.operationType]))).toEqual({
      '901:11': 'helloasso.donation',
      '901:12': 'helloasso.membership',
      's-1': null,
    })
    expect(all.categories?.operationTypes).toEqual(['helloasso.donation', 'helloasso.membership'])

    const donations = await list({ operationType: 'helloasso.donation' })
    expect(donations.transactions.map((t) => t.externalTransactionId)).toEqual(['901:11'])
  })

  it('stores each line once when synced twice, on one HelloAsso account', async () => {
    stubHelloAsso([[donationAndMembership]])

    expect((await sync()).errors).toEqual([])
    expect((await sync()).errors).toEqual([])

    expect((await storedLines()).map((l) => [l.externalTransactionId, Number(l.amount), l.side, l.operationType, l.label])).toEqual([
      ['901:11', 30, 'credit', 'helloasso.donation', 'Don\u00a0: Léa Martin'],
      ['901:12', 20, 'credit', 'helloasso.membership', 'Adhésion\u00a0: Léa Martin'],
    ])
    expect(JSON.stringify(await storedLines())).not.toContain('lea.martin@example.org')
    const accounts = await prisma.bankAccount.findMany({
      where: { bankConnection: { companyId: ids.company, provider: 'HELLOASSO' } },
      select: { externalAccountId: true, iban: true, currency: true, balance: true, providerData: true },
    })
    expect(accounts.map((a) => ({ ...a, balance: Number(a.balance) }))).toEqual([
      { externalAccountId: SLUG, iban: null, currency: 'EUR', balance: 50, providerData: { cutoverDate: '2026-01-01' } },
    ])
  })

  it('stores nothing and says why in French when a page has not the expected fields', async () => {
    stubHelloAsso([[donationAndMembership], [{ id: 902, state: 'Authorized' }]])

    const result = await sync()

    expect(result.success).toBe(false)
    expect(result.errors[0]).toContain('Réponse inattendue de HelloAsso')
    expect(await storedLines()).toEqual([])
  })

  describe('period read', () => {
    // 100 days before NOW, paid out after the cutover
    const oldPayment = {
      ...donationAndMembership,
      id: 905,
      date: '2026-03-22T12:00:00+01:00',
      cashOutDate: '2026-04-05T12:00:00+02:00',
      items: [{ id: 51, type: 'Donation', shareAmount: 3000 }],
    }
    const TWELVE_MONTHS_BEFORE_CUTOVER = '2025-01-01'

    /** HelloAsso filtering on the payment date; `down` makes it answer 503. Records the first day each read asks for. */
    function stubPeriod(...payments: Array<{ date: string }>) {
      const api = { down: false, from: [] as string[], payments: payments.length > 0 ? payments : [oldPayment] }
      vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
        const url = new URL(String(input))
        if (url.pathname === '/oauth2/token') return Response.json({ access_token: 'token', expires_in: 1800 })
        if (api.down) return new Response('down', { status: 503 })
        const first = !url.searchParams.has('continuationToken')
        const from = url.searchParams.get('from')!
        if (first) api.from.push(from.slice(0, 10))
        const data = first ? api.payments.filter((payment) => Date.parse(payment.date) >= Date.parse(from)) : []
        return Response.json({ data, pagination: { continuationToken: 'next' } })
      })
      return api
    }

    /** A sync run on `day`. */
    const syncOn = (day: string) => {
      const now = new Date(`${day}T08:00:00Z`)
      vi.setSystemTime(now)
      return syncIntegration(ids.integration, process.env.ENCRYPTION_KEY!, undefined, { now })
    }

    /** The first day the last read of operations asked for. */
    const operationsReadFrom = async (api: { from: string[] }) => {
      api.from.length = 0
      await syncIntegration(ids.integration, process.env.ENCRYPTION_KEY!, ['BANKING_TRANSACTIONS' as never], { now: NOW })
      return api.from.at(-1)
    }

    const account = () =>
      prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { companyId: ids.company } }, select: { id: true, lastSyncedAt: true } })

    it('reads from 12 months before the cutover at the first sync, and stores a payment made 100 days before it', async () => {
      const api = stubPeriod()

      expect((await sync()).errors).toEqual([])

      expect(api.from.at(-1)).toBe(TWELVE_MONTHS_BEFORE_CUTOVER)
      expect((await storedLines()).map((l) => l.externalTransactionId)).toEqual(['905:51'])
    })

    it('reads the same period again after a failed first sync, then the usual one', async () => {
      const api = stubPeriod()
      await syncIntegration(ids.integration, process.env.ENCRYPTION_KEY!, ['BANKING_ACCOUNTS' as never], { now: NOW })
      api.down = true
      expect((await sync()).success).toBe(false)
      api.down = false

      expect(await operationsReadFrom(api)).toBe(TWELVE_MONTHS_BEFORE_CUTOVER)
      // The usual read: 12 months before NOW
      expect(await operationsReadFrom(api)).toBe('2025-06-30')
    })

    it('reads from 12 months before the last successful read, which a failed sync does not move', async () => {
      const api = stubPeriod()
      expect((await syncOn('2026-06-30')).errors).toEqual([])
      api.down = true
      expect((await syncOn('2026-09-01')).success).toBe(false)
      api.down = false
      api.from.length = 0

      expect((await syncOn('2027-10-01')).errors).toEqual([])

      expect(api.from.at(-1)).toBe('2025-06-30')
    })

    it('stores the refund made during a pause of the sync, of a payment dated more than 12 months before the next one', async () => {
      const payment = { ...donationAndMembership, id: 906, date: '2025-07-10T12:00:00+02:00', items: [{ id: 61, type: 'Donation', shareAmount: 3000 }] }
      const api = stubPeriod(payment)
      expect((await syncOn('2026-06-01')).errors).toEqual([])
      api.payments = [
        {
          ...payment,
          state: 'Refunded',
          refundOperations: [{ id: 7001, amount: 3000, status: 'Processed', meta: { createdAt: '2026-06-20T10:00:00+02:00' } }],
        } as typeof payment,
      ]

      expect((await syncOn('2026-07-15')).errors).toEqual([])

      expect((await storedLines()).map((l) => [l.externalTransactionId, Number(l.amount), l.side, l.operationType])).toEqual([
        ['906:61', 30, 'credit', 'helloasso.donation'],
        ['refund:7001:61', 30, 'debit', 'helloasso.refund'],
      ])
    })
  })
})
