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

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
let prisma: Prisma
let syncIntegration: typeof import('@/lib/integrations/sync').syncIntegration
let credentials: typeof import('@/lib/banking/credentials')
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
})
