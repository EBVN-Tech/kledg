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
let reconcileRoute: Handler
let reconcileContextRoute: Handler
let processTransactions: typeof import('@/lib/services/transactions/transaction-processing-service').processTransactions
let bookHelloAssoPayouts: typeof import('@/lib/banking/helloasso-payouts.service').bookHelloAssoPayouts
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let disconnectConnection: typeof import('@/lib/banking/connections.service').disconnectConnection
let ensureDefaultDonationRules: typeof import('@/lib/transactions/default-donation-rules').ensureDefaultDonationRules
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')
const PAYOUT_LABEL = 'VIREMENT DE HELLOASSOPAY HELLOASSO'
const refusalOf = (ruleName: string) =>
  `La règle « ${ruleName} » ne s'applique pas à ce versement HelloAsso\u00a0: depuis la date de bascule, il solde le compte HelloAsso (467), ses paiements sont comptabilisés un par un. «\u00a0Synchroniser la banque\u00a0» le comptabilise, une fois les paiements HelloAsso lus.`
const REFUSAL = refusalOf('Versements HelloAsso')
/** A rule of the treasurer, without donation source, that would count the donations of a payout a second time. */
const PLAIN_RULE = 'Virements HelloAsso en dons'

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

const ruleNamed = (name: string) => prisma.transactionRule.findFirstOrThrow({ where: { companyId: association.company, name }, select: { id: true } })

async function applyByHand(transactionId: string, ruleName: string) {
  const rule = await ruleNamed(ruleName)
  return post(applyRuleRoute, `/api/transactions/${transactionId}/apply-rule`, { ruleId: rule.id }, { id: transactionId })
}

/** What the reconciliation dialog posts for a credit of 320 € on 15/06/2026, prefilled by `ruleId`. */
async function reconcileFromDialog(transactionId: string, counterpartCode: string, ruleId?: string) {
  const companyId = association.company
  const account = await prisma.account.findFirstOrThrow({ where: { companyId, fiscalYearId: association.years[2026], code: counterpartCode }, select: { id: true } })
  const journal = await prisma.journal.findFirstOrThrow({ where: { companyId, code: 'BQ' }, select: { id: true } })
  const body = { journalId: journal.id, date: '2026-06-15', lines: [{ accountId: account.id, credit: '320.00' }], ...(ruleId && { ruleId }) }
  return post(reconcileRoute, `/api/transactions/${transactionId}/reconcile`, body, { id: transactionId })
}

/** What the reconciliation dialog suggests for a transaction. */
async function suggestionFor(transactionId: string) {
  const request = new NextRequest(`https://kledg.example.com/api/transactions/${transactionId}/reconcile`)
  const response = await reconcileContextRoute(request, { params: Promise.resolve({ id: transactionId }) })
  expect(response.status).toBe(200)
  return (await response.json()).suggestion
}

/** PLAIN_RULE as the only rule: automatic, on every label naming HelloAsso, credit 75411. */
async function keepOnlyPlainRule() {
  await prisma.transactionRule.deleteMany({ where: { companyId: association.company } })
  await prisma.transactionRule.create({
    data: {
      companyId: association.company,
      name: PLAIN_RULE,
      autoCreate: true,
      journalCode: 'BQ',
      conditions: { create: [{ conditionType: 'label', operator: 'contains', value: 'helloasso' }] },
      entryLines: { create: [{ accountCode: '75411', lineType: 'auto', amountType: 'full', order: 0 }] },
    },
  })
}

/** « Appliquer les règles » and the MCP tool run_rules. */
const applyRules = () => processTransactions({ companyId: association.company, autoApply: true })

const bookedByPlainRule = (amount: number) => ({
  status: 'draft',
  donationSource: null,
  lines: [
    ['512000', amount, 0],
    ['75411', 0, amount],
  ],
})

const isReconciled = async (transactionId: string) =>
  (await prisma.bankTransaction.findUniqueOrThrow({ where: { id: transactionId }, select: { reconciled: true } })).reconciled

/** A donation paid on HelloAsso, and the day HelloAsso paid it out when it has. */
const donationPayment = (id: number, day: string, paidOutOn?: string) =>
  helloAssoPayment(
    id,
    `${day}T12:00:00+01:00`,
    [{ id: id * 10, type: 'Donation', shareAmount: 3000 }],
    paidOutOn ? { cashOutDate: `${paidOutOn}T10:00:00+01:00` } : {},
  )

/** The entry booked for the HelloAsso line of a donation payment, with the fiscal year it went to. */
async function donationEntry(paymentId: number) {
  const line = await prisma.bankTransaction.findFirstOrThrow({
    where: { externalTransactionId: `${paymentId}:${paymentId * 10}`, bankAccount: { bankConnection: { companyId: association.company } } },
    select: { id: true },
  })
  const entry = await entryOf(prisma, line.id)
  if (!entry) return null
  const { fiscalYear } = await prisma.accountingEntry.findFirstOrThrow({
    where: { sourceBankTransactionId: line.id },
    select: { fiscalYear: { select: { year: true } } },
  })
  return { year: fiscalYear.year, ...entry }
}

const donationBooked = (year: number) => ({
  year,
  status: 'draft',
  donationSource: 'helloasso',
  lines: [
    ['467100', 30, 0],
    ['75411', 0, 30],
  ],
})

/** Debit minus credit of 467100 in a fiscal year, drafts included, in euros. */
async function helloAssoBalance(year: number) {
  const lines = await prisma.entryLine.findMany({
    where: { account: { fiscalYearId: association.years[year], code: '467100' } },
    select: { debit: true, credit: true },
  })
  return lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)
}

/** Mid-January 2027, with 2026 and 2027 open: HelloAsso is connected and holds these payments. */
async function connectIn2027(payments: unknown[]) {
  vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))
  await addFiscalYear(prisma, association, 2027)
  stubHelloAsso(() => payments)
  expect((await connect()).status).toBe(200)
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
    const reconcile = await import('@/app/api/transactions/[id]/reconcile/route')
    reconcileRoute = reconcile.POST as Handler
    reconcileContextRoute = reconcile.GET as Handler
    ;({ processTransactions } = await import('@/lib/services/transactions/transaction-processing-service'))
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
    await refreshCompany(association.company)
    const payout = await credit('2026-06-15')
    const pending = await credit('2026-06-16', `${PAYOUT_LABEL} EN ATTENTE`)
    await prisma.bankTransaction.update({ where: { id: pending.id }, data: { status: 'pending' } })

    expect(await bookHelloAssoPayouts(association.company)).toEqual({ booked: 1, failures: [], waiting: [] })
    expect(await bookHelloAssoPayouts(association.company)).toEqual({ booked: 0, failures: [], waiting: [] })

    expect(await entryOf(prisma, payout.id)).toEqual(settled(320))
    expect(await entryOf(prisma, pending.id)).toBeNull()
  })

  it('settles the payout on 467100 even when HelloAsso stops answering after a first read', async () => {
    await connect()
    await refreshCompany(association.company)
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

  async function disconnectHelloAsso() {
    const connection = await prisma.bankConnection.findFirstOrThrow({ where: { companyId: association.company, provider: 'HELLOASSO' } })
    await disconnectConnection(connection.id, association.company)
  }

  const helloAssoDown = () => vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }))

  /** Lines and balance of the accounts, as [number of lines, debit minus credit]. */
  async function ledger(code: string) {
    const lines = await prisma.entryLine.findMany({ where: { account: { companyId: association.company, code } }, select: { debit: true, credit: true } })
    return [lines.length, lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)]
  }

  it('leaves a payout unreconciled while HelloAsso has never been read, on neither 467100 nor 75411, without a failure', async () => {
    await connect()
    helloAssoDown()
    const payout = await credit('2026-06-15')

    const result = await refreshCompany(association.company)

    expect(await isReconciled(payout.id)).toBe(false)
    expect(await entryOf(prisma, payout.id)).toBeNull()
    expect(await ledger('467100')).toEqual([0, 0])
    expect(await ledger('75411')).toEqual([0, 0])
    expect(result.rulesExecution).toMatchObject({ success: true, transactionsProcessed: 0, transactionsFailed: 0, failures: [] })
  })

  it('books the payments and settles the waiting payout at the first refresh that reads HelloAsso', async () => {
    await connect()
    helloAssoDown()
    const payout = await credit('2026-06-15', PAYOUT_LABEL, 30)
    await refreshCompany(association.company)
    expect(await isReconciled(payout.id)).toBe(false)

    stubHelloAsso(() => [donationPayment(801, '2026-06-05', '2026-06-12')])
    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await donationEntry(801)).toEqual(donationBooked(2026))
  })

  it('keeps a waiting payout away from an automatic rule without donation source, and counts the donation once', async () => {
    await keepOnlyPlainRule()
    await connect()
    helloAssoDown()
    const payout = await credit('2026-06-15', PAYOUT_LABEL, 30)

    const waiting = await refreshCompany(association.company)

    expect(await isReconciled(payout.id)).toBe(false)
    expect(await ledger('75411')).toEqual([0, 0])
    expect(waiting.rulesExecution).toMatchObject({ success: true, transactionsProcessed: 0, transactionsFailed: 0, failures: [] })

    stubHelloAsso(() => [donationPayment(801, '2026-06-05', '2026-06-12')])
    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await ledger('75411')).toEqual([1, -30])
    expect(await ledger('467100')).toEqual([2, 0])
  })

  it('leaves a payout unreconciled and skipped when the rules are applied before the first read, then books the donation once', async () => {
    await keepOnlyPlainRule()
    await connect()
    const payout = await credit('2026-06-15', PAYOUT_LABEL, 30)

    expect(await applyRules()).toMatchObject({ applied: 0, skipped: 1, errors: [] })
    expect(await isReconciled(payout.id)).toBe(false)
    expect(await ledger('75411')).toEqual([0, 0])

    stubHelloAsso(() => [donationPayment(801, '2026-06-05', '2026-06-12')])
    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await ledger('75411')).toEqual([1, -30])
  })

  it('refuses a rule without donation source applied by hand to a payout, before and after the first read', async () => {
    await keepOnlyPlainRule()
    await connect()
    const early = await credit('2026-06-14', PAYOUT_LABEL, 30)

    expect(await applyByHand(early.id, PLAIN_RULE)).toEqual({ status: 409, body: { error: refusalOf(PLAIN_RULE) } })

    await refreshCompany(association.company)
    const later = await credit('2026-06-15', 'Versement HelloAsso', 30)

    expect(await applyByHand(later.id, PLAIN_RULE)).toEqual({ status: 409, body: { error: refusalOf(PLAIN_RULE) } })
    expect(await isReconciled(later.id)).toBe(false)
    expect(await ledger('75411')).toEqual([0, 0])
  })

  it('suggests neither a rule nor the entry of an earlier payout in the reconciliation dialog, only before the cutover', async () => {
    await connect()
    await refreshCompany(association.company)
    const earlier = await credit('2026-02-10', `${PAYOUT_LABEL} FEVRIER`)
    await prisma.bankTransaction.update({ where: { id: earlier.id }, data: { counterpartyName: 'HelloAsso' } })
    await refreshCompany(association.company)
    expect(await entryOf(prisma, earlier.id)).toEqual(bookedAsDonation)
    const payout = await credit('2026-06-15')
    const beforeCutover = await credit('2026-02-28')
    await prisma.bankTransaction.updateMany({ where: { id: { in: [payout.id, beforeCutover.id] } }, data: { counterpartyName: 'HelloAsso' } })

    // With the donation rules, then with a rule without donation source, then with the history alone
    expect(await suggestionFor(payout.id)).toBeNull()
    expect(await suggestionFor(beforeCutover.id)).toMatchObject({ source: 'rule' })
    await keepOnlyPlainRule()
    expect(await suggestionFor(payout.id)).toBeNull()
    expect(await suggestionFor(beforeCutover.id)).toMatchObject({ source: 'rule' })
    await prisma.transactionRule.deleteMany({ where: { companyId: association.company } })
    expect(await suggestionFor(payout.id)).toBeNull()
    expect(await suggestionFor(beforeCutover.id)).toMatchObject({ source: 'history', fromTransactionId: earlier.id })
  })

  it('still applies a rule without donation source to a payout before the cutover and to another transfer', async () => {
    await keepOnlyPlainRule()
    await connect()
    await refreshCompany(association.company)
    const beforeCutover = await credit('2026-02-28', PAYOUT_LABEL, 30)
    const transfer = await credit('2026-06-15', 'VIREMENT DE M DUPONT', 40)
    await prisma.transactionRule.updateMany({ where: { companyId: association.company }, data: { autoCreate: false } })
    const rule = await ruleNamed(PLAIN_RULE)

    expect(await applyRules()).toMatchObject({ applied: 1, skipped: 0, errors: [] })
    expect((await post(applyRuleRoute, `/api/transactions/${transfer.id}/apply-rule`, { ruleId: rule.id }, { id: transfer.id })).status).toBe(200)

    expect(await entryOf(prisma, beforeCutover.id)).toEqual(bookedByPlainRule(30))
    expect(await entryOf(prisma, transfer.id)).toEqual(bookedByPlainRule(40))
  })

  it('still applies a rule without donation source to a payout of a company that never connected HelloAsso', async () => {
    await keepOnlyPlainRule()
    const payout = await credit('2026-06-15', PAYOUT_LABEL, 30)

    expect(await applyRules()).toMatchObject({ applied: 1, skipped: 0, errors: [] })

    expect(await entryOf(prisma, payout.id)).toEqual(bookedByPlainRule(30))
  })

  it('counts each donation once after a reconnection, when HelloAsso could not be read before the disconnection', async () => {
    await connect()
    helloAssoDown()
    const payout = await credit('2026-06-15', PAYOUT_LABEL, 30)
    await refreshCompany(association.company)
    await disconnectHelloAsso()

    stubHelloAsso(() => [donationPayment(801, '2026-06-05', '2026-06-12')])
    expect((await connect()).status).toBe(200)
    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await ledger('75411')).toEqual([1, -30])
    expect(await ledger('467100')).toEqual([2, 0])
  })

  it('still settles payouts on 467100 after a disconnection with stored HelloAsso lines, even when the last reconnection never read', async () => {
    stubHelloAsso(() => [donationPayment(801, '2026-06-05')])
    await connect()
    await refreshCompany(association.company)
    await disconnectHelloAsso()
    expect((await connect()).status).toBe(200)
    helloAssoDown()
    await refreshCompany(association.company)
    await disconnectHelloAsso()
    const payout = await credit('2026-06-15')

    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(320))
  })

  it.each([
    ['HelloAsso was never reached', () => true],
    // The account is discovered, the read of its payments (12 months before the cutover) fails
    ['only the account was discovered', (url: URL) => url.searchParams.get('from')?.startsWith('2025-03-01')],
  ])('books payouts as donations again after a disconnection without any successful read: %s', async (_case, fails) => {
    await connect()
    stubHelloAsso(() => [])
    const answer = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      return url.pathname !== '/oauth2/token' && fails(url) ? new Response('down', { status: 503 }) : answer(input)
    })
    await refreshCompany(association.company)
    await disconnectHelloAsso()
    const payout = await credit('2026-06-15')

    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(bookedAsDonation)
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
      body: {
        error: "La date de bascule ne peut pas être après aujourd'hui\u00a0: choisissez aujourd'hui ou une date passée.",
        field: 'cutoverDate',
      },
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

  it('refuses a payout reconciled from the dialog with a donation rule, like applying the rule', async () => {
    await connect()
    await refreshCompany(association.company)
    const payout = await credit('2026-06-15')
    const rule = await ruleNamed('Versements HelloAsso')

    expect(await reconcileFromDialog(payout.id, '75411', rule.id)).toEqual({ status: 409, body: { error: REFUSAL } })

    expect(await entryOf(prisma, payout.id)).toBeNull()
    expect(await isReconciled(payout.id)).toBe(false)
  })

  it('still reconciles from the dialog a payout without a donation rule, and another credit with one', async () => {
    await connect()
    const withoutRule = await credit('2026-06-15', `${PAYOUT_LABEL} 1`)
    const plainRule = await credit('2026-06-15', `${PAYOUT_LABEL} 2`)
    const transfer = await credit('2026-06-15', 'VIREMENT DE M DUPONT')
    const beforeCutover = await credit('2026-02-28')
    const plain = await prisma.transactionRule.create({ data: { companyId: association.company, name: 'Sans don', journalCode: 'BQ' } })

    expect((await reconcileFromDialog(withoutRule.id, '467', undefined)).status).toBe(201)
    expect((await reconcileFromDialog(plainRule.id, '467', plain.id)).status).toBe(201)
    expect((await reconcileFromDialog(transfer.id, '75411', (await ruleNamed('Dons par virement')).id)).status).toBe(201)
    expect((await reconcileFromDialog(beforeCutover.id, '75411', (await ruleNamed('Versements HelloAsso')).id)).status).toBe(201)

    expect(await entryOf(prisma, transfer.id)).toMatchObject({ donationSource: 'transfer' })
    expect(await entryOf(prisma, beforeCutover.id)).toMatchObject({ donationSource: 'helloasso' })
  })

  // Each operation belongs to the fiscal year of its date (Code de commerce art. L123-12 and L123-13)
  it('books each HelloAsso donation in the open fiscal year of its date, debit 467100 and credit 75411', async () => {
    await connectIn2027([donationPayment(801, '2026-12-10'), donationPayment(802, '2027-01-05')])

    const result = await refreshCompany(association.company)

    expect(await donationEntry(801)).toEqual(donationBooked(2026))
    expect(await donationEntry(802)).toEqual(donationBooked(2027))
    expect(result.rulesExecution).toMatchObject({ transactionsProcessed: 2, transactionsFailed: 0 })
  })

  it('leaves 467100 of 2026 at zero after one refresh when a donation and its payout are both of December 2026', async () => {
    await connectIn2027([donationPayment(803, '2026-12-10', '2026-12-20')])
    const payout = await credit('2026-12-21', PAYOUT_LABEL, 30)

    await refreshCompany(association.company)

    expect(await entryOf(prisma, payout.id)).toEqual(settled(30))
    expect(await donationEntry(803)).toEqual(donationBooked(2026))
    expect(await helloAssoBalance(2026)).toBe(0)
  })

  it('leaves a HelloAsso line of a closed fiscal year alone, without counting a failure', async () => {
    await connectIn2027([donationPayment(804, '2025-12-20'), donationPayment(805, '2027-01-05')])

    const first = await refreshCompany(association.company)

    expect(await donationEntry(804)).toBeNull()
    expect(await donationEntry(805)).toEqual(donationBooked(2027))
    expect(first.rulesExecution).toMatchObject({ transactionsProcessed: 1, transactionsFailed: 0 })

    // Every fiscal year closed: still no failure for these lines
    await prisma.fiscalYear.updateMany({ where: { companyId: association.company }, data: { isClosed: true } })
    const second = await refreshCompany(association.company)

    expect(await donationEntry(804)).toBeNull()
    expect(second.rulesExecution).toMatchObject({ success: true, transactionsProcessed: 0, transactionsFailed: 0 })
  })

  it('still limits the rules on other bank accounts to the most recent open fiscal year', async () => {
    await connectIn2027([])
    const december = await credit('2026-12-15', 'VIREMENT DE M DUPONT', 40)
    const january = await credit('2027-01-10', 'VIREMENT DE MME DURAND', 50)

    await refreshCompany(association.company)

    expect(await entryOf(prisma, january.id)).toMatchObject({ donationSource: 'transfer' })
    expect(await entryOf(prisma, december.id)).toBeNull()
  })
})
