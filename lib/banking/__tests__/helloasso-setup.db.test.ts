/**
 * Connecting HelloAsso (POST /api/integrations, lib/banking/helloasso-setup.service.ts),
 * against PostgreSQL: the HelloAsso account 467100 (PCG 467 "Divers comptes
 * débiteurs et produits à recevoir") in every open fiscal year, the automatic
 * rules of the types of payment (donations on 75411, ANC 2018-06, art. 320-2)
 * and the drafts the refresh books with them. HelloAsso is a fake HTTP server.
 * Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_setup')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
})

vi.mock('@/lib/session', async () => ({ getCurrentUser: async () => (await import('./fixtures/helloasso')).ADMIN }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, queryAsOwner, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { addFiscalYear, entryOf, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
let prisma: Prisma
let connectRoute: typeof import('@/app/api/integrations/route').POST
let ensureConnection: typeof import('@/lib/integrations/ensure-connection.service').ensureConnection
let connectionsRoute: typeof import('@/app/api/banking/connections/route').GET
let disconnectConnection: typeof import('@/lib/banking/connections.service').disconnectConnection
let setUpHelloAssoBooks: typeof import('@/lib/banking/helloasso-setup.service').setUpHelloAssoBooks
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let syncIntegration: typeof import('@/lib/integrations/sync').syncIntegration
let reconcileTransactions: typeof import('@/lib/transactions/bulk-transactions.service').reconcileTransactions
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')

async function connect(accounts?: Record<string, string>, cutoverDate = '2026-03-01') {
  const response = await connectRoute(
    new NextRequest('https://kledg.example.com/api/integrations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        companyId: association.company,
        provider: 'HELLOASSO',
        type: 'BANKING',
        credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
        features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
        config: { organizationSlug: HELLOASSO_SLUG, cutoverDate, accounts },
      }),
    }),
    { params: Promise.resolve({}) },
  )
  return { status: response.status, body: await response.json() }
}

const accounts467 = (year: number) =>
  prisma.account.findMany({
    where: { companyId: association.company, fiscalYearId: association.years[year], code: { startsWith: '467' } },
    select: { code: true, label: true },
    orderBy: { code: 'asc' },
  })

const rules = () =>
  prisma.transactionRule.findMany({
    where: { companyId: association.company },
    select: {
      name: true,
      priority: true,
      autoCreate: true,
      journalCode: true,
      donationSource: true,
      conditions: { select: { conditionType: true, operator: true, value: true }, orderBy: { conditionType: 'asc' } },
      entryLines: { select: { accountCode: true } },
    },
    orderBy: { name: 'asc' },
  })

const helloAssoLine = (externalTransactionId: string) =>
  prisma.bankTransaction.findFirstOrThrow({ where: { externalTransactionId }, select: { id: true, reconciled: true } })

describe.skipIf(!available)('HelloAsso setup', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_setup')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ POST: connectRoute } = await import('@/app/api/integrations/route'))
    ;({ setUpHelloAssoBooks } = await import('@/lib/banking/helloasso-setup.service'))
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    ;({ syncIntegration } = await import('@/lib/integrations/sync'))
    ;({ reconcileTransactions } = await import('@/lib/transactions/bulk-transactions.service'))
    ;({ disconnectConnection } = await import('@/lib/banking/connections.service'))
    ;({ GET: connectionsRoute } = await import('@/app/api/banking/connections/route'))
    ;({ ensureConnection } = await import('@/lib/integrations/ensure-connection.service'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_setup')
    association = await seedAssociation(prisma)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('connects an association, creates 467100 « HelloAsso » in each open fiscal year and maps the HelloAsso account to it', async () => {
    stubHelloAsso(() => [])
    await addFiscalYear(prisma, association, 2027)

    const { status, body } = await connect()

    expect(status).toBe(200)
    expect(body.helloasso).toMatchObject({ ledgerAccountCode: '467100' })
    const integration = await prisma.integration.findFirstOrThrow({ where: { companyId: association.company }, select: { provider: true, config: true } })
    expect(integration).toEqual({ provider: 'HELLOASSO', config: { organizationSlug: HELLOASSO_SLUG, cutoverDate: '2026-03-01', accounts: {} } })
    expect(await accounts467(2025)).toEqual([{ code: '467', label: 'Compte 467' }])
    for (const year of [2026, 2027]) {
      expect(await accounts467(year)).toEqual([
        { code: '467', label: 'Compte 467' },
        { code: '467100', label: 'HelloAsso' },
      ])
    }
    await refreshCompany(association.company)
    const account = await prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { provider: 'HELLOASSO' } }, select: { ledgerAccountCode: true } })
    expect(account.ledgerAccountCode).toBe('467100')
  })

  it('takes the next free code when 467100 has another label, and creates nothing twice', async () => {
    stubHelloAsso(() => [])
    await addFiscalYear(prisma, association, 2027)
    await prisma.account.create({ data: { companyId: association.company, fiscalYearId: association.years[2027], code: '467100', label: 'Débiteurs divers' } })

    await connect({ membership: '756' })
    const again = await prisma.$transaction((tx) => setUpHelloAssoBooks(tx, association.company, { membership: '756' }))

    expect(again).toEqual({ ledgerAccountCode: '467101', rules: { added: [], kept: [] } })
    expect((await accounts467(2026)).map((a) => a.code)).toEqual(['467', '467101'])
    expect((await accounts467(2027)).map((a) => a.code)).toEqual(['467', '467100', '467101'])
    expect((await rules()).map((r) => r.name)).toEqual(['Adhésions HelloAsso', 'Dons HelloAsso'])
  })

  it('keeps a line marked reconciled without entry so after the next sync and refresh, and books nothing for it', async () => {
    stubHelloAsso(() => [30, 31].map((id) => helloAssoPayment(id, '2026-06-05T12:00:00+02:00', [{ id: id * 10, type: 'Donation', shareAmount: 3000 }])))
    await connect()
    const integration = await prisma.integration.findFirstOrThrow({ where: { companyId: association.company }, select: { id: true } })
    const sync = () => syncIntegration(integration.id, process.env.ENCRYPTION_KEY!)
    expect((await sync()).errors).toEqual([])
    const marked = await helloAssoLine('30:300')
    expect((await reconcileTransactions(association.company, [marked.id])).errors).toEqual([])

    expect((await sync()).errors).toEqual([])
    await refreshCompany(association.company)

    expect(
      await prisma.bankTransaction.findUniqueOrThrow({ where: { id: marked.id }, select: { reconciled: true, reconciledWith: true } }),
    ).toEqual({ reconciled: true, reconciledWith: null })
    expect(await entryOf(prisma, marked.id)).toBeNull()
    // The other donation is booked by the same refresh
    expect((await entryOf(prisma, (await helloAssoLine('31:310')).id))?.status).toBe('draft')
    expect(await prisma.accountingEntry.count({ where: { companyId: association.company } })).toBe(1)
  })

  it('books a 30 € donation as a draft, debit 467100 and credit 75411, source helloasso', async () => {
    stubHelloAsso(() => [helloAssoPayment(901, '2026-06-10T12:00:00+02:00', [{ id: 11, type: 'Donation', shareAmount: 3000 }])])
    await connect()

    await refreshCompany(association.company)

    const line = await helloAssoLine('901:11')
    expect(await entryOf(prisma, line.id)).toEqual({
      status: 'draft',
      donationSource: 'helloasso',
      lines: [
        ['467100', 30, 0],
        ['75411', 0, 30],
      ],
    })
  })

  it('books each type with an account by its own rule without donation source, and leaves a type without account to the treasurer', async () => {
    stubHelloAsso(() => [
      helloAssoPayment(901, '2026-06-10T12:00:00+02:00', [
        { id: 12, type: 'Membership', shareAmount: 2000 },
        { id: 13, type: 'Product', shareAmount: 1500 },
      ]),
    ])
    await connect({ membership: '756', event: '706' })

    expect((await rules()).filter((r) => r.name !== 'Dons HelloAsso')).toEqual(
      [
        ['Adhésions HelloAsso', 'helloasso.membership', '756'],
        ['Billetterie HelloAsso', 'helloasso.event', '706'],
      ].map(([name, operationType, accountCode]) => ({
        name,
        priority: 20,
        autoCreate: true,
        journalCode: 'BQ',
        donationSource: null,
        conditions: [
          { conditionType: 'operationType', operator: 'equals', value: operationType },
          { conditionType: 'side', operator: 'equals', value: 'credit' },
        ],
        entryLines: [{ accountCode }],
      })),
    )

    await refreshCompany(association.company)

    expect(await entryOf(prisma, (await helloAssoLine('901:12')).id)).toEqual({
      status: 'draft',
      donationSource: null,
      lines: [
        ['467100', 20, 0],
        ['756', 0, 20],
      ],
    })
    expect((await helloAssoLine('901:13')).reconciled).toBe(false)
  })

  it('refuses an account that an open fiscal year does not have', async () => {
    stubHelloAsso(() => [])

    const { status, body } = await connect({ membership: '7561' })

    expect(status).toBe(400)
    expect(body.error).toContain('7561')
    expect(await prisma.integration.count({ where: { companyId: association.company } })).toBe(0)
  })

  describe('reconnecting after a disconnection', () => {
    async function connectThenDisconnect(payments: unknown[], accounts?: Record<string, string>) {
      stubHelloAsso(() => payments)
      await connect(accounts)
      await refreshCompany(association.company)
      const connection = await prisma.bankConnection.findFirstOrThrow({ where: { companyId: association.company, provider: 'HELLOASSO' } })
      await disconnectConnection(connection.id, association.company)
    }

    const donation = helloAssoPayment(901, '2026-06-10T12:00:00+02:00', [{ id: 11, type: 'Donation', shareAmount: 3000 }])

    it('refuses another cutover date once HelloAsso lines are stored', async () => {
      await connectThenDisconnect([donation])

      const { status, body } = await connect(undefined, '2026-04-01')

      expect(status).toBe(409)
      expect(body.error).toBe(
        'La date de bascule HelloAsso de cette association est le 01/03/2026 et ne change plus\u00a0: des opérations HelloAsso sont déjà enregistrées.',
      )
      expect(await prisma.integration.count({ where: { companyId: association.company } })).toBe(0)
    })

    it('keeps accepting the same cutover date, even once its fiscal year is closed', async () => {
      await connectThenDisconnect([donation])
      await addFiscalYear(prisma, association, 2027)
      await prisma.fiscalYear.update({ where: { id: association.years[2026] }, data: { isClosed: true } })

      expect((await connect()).status).toBe(200)
    })

    it('has read nothing yet: the first sync of the renewed connection goes back before the cutover again', async () => {
      await connectThenDisconnect([donation])

      await connect()

      const account = await prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { provider: 'HELLOASSO' } }, select: { lastSyncedAt: true } })
      expect(account.lastSyncedAt).toBeNull()
    })

    it('accepts another cutover date while no HelloAsso line is stored', async () => {
      await connectThenDisconnect([])

      expect((await connect(undefined, '2026-04-01')).status).toBe(200)
    })

    const membership = helloAssoPayment(902, '2026-06-10T12:00:00+02:00', [{ id: 12, type: 'Membership', shareAmount: 2000 }])
    const ruleAccounts = async () => Object.fromEntries((await rules()).map((r) => [r.name, r.entryLines.map((line) => line.accountCode)]))

    it('applies another account chosen for memberships to the existing rule, and keeps the entries and the other rules', async () => {
      await connectThenDisconnect([membership], { membership: '756', event: '706' })

      const { status, body } = await connect({ membership: '758' })

      expect(status).toBe(200)
      expect(body.helloasso.rules).toEqual({ added: [], kept: [] })
      expect(await ruleAccounts()).toEqual({ 'Adhésions HelloAsso': ['758'], 'Billetterie HelloAsso': ['706'], 'Dons HelloAsso': ['75411'] })
      expect((await rules()).find((r) => r.name === 'Adhésions HelloAsso')).toMatchObject({
        priority: 20,
        autoCreate: true,
        journalCode: 'BQ',
        conditions: [
          { conditionType: 'operationType', value: 'helloasso.membership' },
          { conditionType: 'side', value: 'credit' },
        ],
      })
      expect((await entryOf(prisma, (await helloAssoLine('902:12')).id))?.lines).toEqual([
        ['467100', 20, 0],
        ['756', 0, 20],
      ])
    })

    it('leaves a rule the treasurer gave several lines as it is, and returns its name in rules.kept', async () => {
      await connectThenDisconnect([], { membership: '756' })
      const rule = await prisma.transactionRule.findFirstOrThrow({ where: { companyId: association.company, name: 'Adhésions HelloAsso' } })
      await prisma.transactionRuleEntryLine.create({ data: { ruleId: rule.id, accountCode: '706', lineType: 'auto', amountType: 'full', order: 1 } })

      const { body } = await connect({ membership: '758' })

      expect(body.helloasso.rules).toEqual({ added: [], kept: ['Adhésions HelloAsso'] })
      expect((await ruleAccounts())['Adhésions HelloAsso'].sort()).toEqual(['706', '756'])
    })

    it('leaves a rule with its name but without its type condition unchanged, and returns it in rules.kept', async () => {
      await connectThenDisconnect([], { membership: '756' })
      const rule = await prisma.transactionRule.findFirstOrThrow({ where: { companyId: association.company, name: 'Adhésions HelloAsso' } })
      await prisma.transactionRuleCondition.deleteMany({ where: { ruleId: rule.id, conditionType: 'operationType' } })

      const { body } = await connect({ membership: '758' })

      expect(body.helloasso.rules).toEqual({ added: [], kept: ['Adhésions HelloAsso'] })
      expect((await ruleAccounts())['Adhésions HelloAsso']).toEqual(['756'])
      expect((await rules()).filter((r) => r.name === 'Adhésions HelloAsso')).toHaveLength(1)
    })
  })

  describe('connecting in full or not at all', () => {
    afterEach(async () => {
      await acceptRulesAgain()
    })

    /** A real failure in the middle of a connection: PostgreSQL refuses the insert of the event rule. */
    const refuseEventRule = () =>
      queryAsOwner(
        'helloasso_setup',
        `CREATE OR REPLACE FUNCTION refuse_event_rule() RETURNS trigger LANGUAGE plpgsql
           AS $$ BEGIN RAISE EXCEPTION 'rule refused by the test'; END $$;
         CREATE TRIGGER refuse_event_rule BEFORE INSERT ON transaction_rules
           FOR EACH ROW WHEN (NEW.name = 'Billetterie HelloAsso') EXECUTE FUNCTION refuse_event_rule();`,
      )
    const acceptRulesAgain = () => queryAsOwner('helloasso_setup', 'DROP TRIGGER IF EXISTS refuse_event_rule ON transaction_rules')

    const ALL_ACCOUNTS = { membership: '756', event: '706' }
    const ruleNames = async () => (await rules()).map((r) => r.name)
    const integrationCount = () => prisma.integration.count({ where: { companyId: association.company } })
    const helloAssoConnections = () =>
      prisma.bankConnection.findMany({
        where: { companyId: association.company, provider: 'HELLOASSO' },
        select: { id: true, integrationId: true },
      })

    async function listedHelloAssoConnections() {
      const response = await connectionsRoute(
        new NextRequest(`https://kledg.example.com/api/banking/connections?companyId=${association.company}`),
        { params: Promise.resolve({}) },
      )
      const { connections } = (await response.json()) as {
        connections: Array<{ id: string; provider: string; status: string; integration: { id: string } | null }>
      }
      return connections.filter((c) => c.provider === 'HELLOASSO')
    }

    it('answers an error and leaves no connection, account or rule when a rule cannot be created', async () => {
      stubHelloAsso(() => [])
      await refuseEventRule()

      const { status, body } = await connect(ALL_ACCOUNTS)

      expect(status).toBe(500)
      expect(body.error).toEqual(expect.any(String))
      expect(await integrationCount()).toBe(0)
      expect(await helloAssoConnections()).toEqual([])
      expect(await accounts467(2026)).toEqual([{ code: '467', label: 'Compte 467' }])
      expect(await rules()).toEqual([])
    })

    it('connects HelloAsso with its account and rules when the same request is sent again', async () => {
      stubHelloAsso(() => [])
      await refuseEventRule()
      await connect(ALL_ACCOUNTS)
      await acceptRulesAgain()

      const { status, body } = await connect(ALL_ACCOUNTS)

      expect(status).toBe(200)
      expect(body.helloasso.ledgerAccountCode).toBe('467100')
      expect(await accounts467(2026)).toContainEqual({ code: '467100', label: 'HelloAsso' })
      expect(await ruleNames()).toEqual(['Adhésions HelloAsso', 'Billetterie HelloAsso', 'Dons HelloAsso'])
    })

    it('leaves the first rule and lastSyncedAt unchanged when a reconnection fails on the second rule', async () => {
      stubHelloAsso(() => [])
      await connect({ membership: '756' })
      await refreshCompany(association.company)
      const [connection] = await helloAssoConnections()
      await disconnectConnection(connection.id, association.company)
      const lastSyncedAt = async () =>
        (await prisma.bankAccount.findFirstOrThrow({ where: { bankConnectionId: connection.id }, select: { lastSyncedAt: true } })).lastSyncedAt
      expect(await lastSyncedAt()).toEqual(NOW)
      await refuseEventRule()

      // The membership rule gets its new account first, then the event rule fails
      const { status } = await connect({ membership: '758', event: '706' })

      expect(status).toBe(500)
      const membership = (await rules()).find((r) => r.name === 'Adhésions HelloAsso')
      expect(membership?.entryLines).toEqual([{ accountCode: '756' }])
      expect(await lastSyncedAt()).toEqual(NOW)
      expect(await integrationCount()).toBe(0)
      expect(await helloAssoConnections()).toEqual([{ id: connection.id, integrationId: null }])
    })

    it('connects once and answers 409 to the other of two connections sent at the same time', async () => {
      stubHelloAsso(() => [])

      const answers = await Promise.all([connect(ALL_ACCOUNTS), connect(ALL_ACCOUNTS)])

      expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
      expect(await integrationCount()).toBe(1)
      expect(await ruleNames()).toEqual(['Adhésions HelloAsso', 'Billetterie HelloAsso', 'Dons HelloAsso'])
    })

    it('answers the integration, the ledger account and the rules of a successful connection', async () => {
      stubHelloAsso(() => [])

      const { body } = await connect(ALL_ACCOUNTS)

      expect(Object.keys(body).sort()).toEqual(['helloasso', 'integration'])
      expect(Object.keys(body.integration).sort()).toEqual(
        ['companyId', 'createdAt', 'id', 'lastSyncAt', 'name', 'provider', 'status', 'type', 'updatedAt'],
      )
      expect(body.helloasso).toEqual({
        ledgerAccountCode: '467100',
        rules: { added: ['Dons HelloAsso', 'Adhésions HelloAsso', 'Billetterie HelloAsso'], kept: [] },
      })
    })

    it.each<['QONTO' | 'PONTO' | 'STRIPE', Record<string, string>]>([
      ['QONTO', { login: 'acme-1234', secretKey: 'secret-key-0001' }],
      ['PONTO', { clientId: 'the-client-id', clientSecret: 'the-client-secret' }],
      ['STRIPE', { secretKey: 'rk_test_0000000000000000' }],
    ])('creates a %s connection as before, without a bank connection before its first sync', async (provider, credentials) => {
      const response = await connectRoute(
        new NextRequest('https://kledg.example.com/api/integrations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ companyId: association.company, provider, type: 'BANKING', credentials }),
        }),
        { params: Promise.resolve({}) },
      )

      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.integration).toMatchObject({ provider, status: 'active' })
      expect(body.helloasso).toBeUndefined()
      expect(await prisma.bankConnection.count({ where: { companyId: association.company, provider } })).toBe(0)
    })

    it('lists the connection with its integration before any sync, and the first sync adds no second one', async () => {
      stubHelloAsso(() => [])

      const { body } = await connect()

      const [listed, ...others] = await listedHelloAssoConnections()
      expect(others).toEqual([])
      expect(listed?.integration?.id).toBe(body.integration.id)

      await refreshCompany(association.company)

      expect(await helloAssoConnections()).toEqual([{ id: listed.id, integrationId: body.integration.id }])
      expect(await prisma.bankAccount.count({ where: { bankConnectionId: listed.id } })).toBe(1)
    })

    it('keeps one connection per provider, with its login, linked to the integration it is ensured for', async () => {
      const integration = (name: string) =>
        prisma.integration.create({
          data: { companyId: association.company, provider: 'QONTO', type: 'BANKING', name, credentials: { login: 'acme-1234' } },
        })
      const first = await ensureConnection(await integration('first'))
      const renewed = await integration('renewed')

      const second = await ensureConnection(renewed)

      expect(second.id).toBe(first.id)
      expect(
        await prisma.bankConnection.findMany({
          where: { companyId: association.company, provider: 'QONTO' },
          select: { integrationId: true, login: true },
        }),
      ).toEqual([{ integrationId: renewed.id, login: 'acme-1234' }])
    })

    it('lists the connection as active, linked to the new integration, on a reconnection before any sync', async () => {
      stubHelloAsso(() => [])
      await connect()
      await refreshCompany(association.company)
      const [connection] = await helloAssoConnections()
      await disconnectConnection(connection.id, association.company)

      const { body } = await connect()

      expect((await listedHelloAssoConnections()).map((c) => [c.id, c.status, c.integration?.id])).toEqual([
        [connection.id, 'active', body.integration.id],
      ])
    })
  })
})
