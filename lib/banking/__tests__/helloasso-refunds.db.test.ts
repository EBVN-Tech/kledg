/**
 * Payments refunded on HelloAsso (lib/banking/helloasso-refunds.service.ts),
 * against PostgreSQL. A refund cancels the validated donation by a reversing
 * entry, a draft dated the day of the refund (correction of a validated entry,
 * PCG art. 1031-3). HelloAsso is a fake HTTP server. Skipped when the test
 * database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('helloasso_refunds')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
})

vi.mock('@/lib/session', async () => ({ getCurrentUser: async () => (await import('./fixtures/helloasso')).ADMIN }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { addFiscalYear, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>
let prisma: Prisma
let connectRoute: Handler
let reconcileRoute: Handler
let applyRule: typeof import('@/lib/transactions/rule-executor').applyRule
let processTransactions: typeof import('@/lib/services/transactions/transaction-processing-service').processTransactions
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let bookHelloAssoRefunds: typeof import('@/lib/banking/helloasso-refunds.service').bookHelloAssoRefunds
let validateEntries: typeof import('@/lib/accounting/services/entry-lifecycle.service').validateEntries
let createEntry: typeof import('@/lib/accounting/services/entry-lifecycle.service').createEntry
let reverseEntry: typeof import('@/lib/accounting/services/entry-lifecycle.service').reverseEntry
let unreconcileTransaction: typeof import('@/lib/reconciliation/service').unreconcileTransaction
let association: SeededAssociation

const NOW = new Date('2026-06-30T08:00:00Z')
const REFUND_REFUSAL =
  "Ce remboursement HelloAsso annule l'écriture du paiement\u00a0: «\u00a0Synchroniser la banque\u00a0» le comptabilise une fois cette écriture validée. S'il est partiel ou si le paiement n'est pas dans Kledg, saisissez ses lignes dans le rapprochement."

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

/** A donation of 30 € paid on 5 June, not paid out. */
const donation = (id: number, overrides: Record<string, unknown> = {}) =>
  helloAssoPayment(id, '2026-06-05T12:00:00+02:00', [{ id: id * 10, type: 'Donation', shareAmount: 3000 }], overrides)

/** The same donation, refunded on `day`. */
const refunded = (id: number, day = '2026-06-20', amount = 3000) =>
  donation(id, {
    state: 'Refunded',
    refundOperations: [{ id: id + 5000, amount, amountTip: 0, status: 'Processed', meta: { createdAt: `${day}T10:00:00+02:00` } }],
  })

let payments: unknown[] = []

/** HelloAsso now holds these payments, and the company is refreshed. */
async function refreshWith(...next: unknown[]) {
  payments = next
  return refreshCompany(association.company)
}

async function lineOf(externalTransactionId: string) {
  return prisma.bankTransaction.findFirstOrThrow({
    where: { externalTransactionId, bankAccount: { bankConnection: { companyId: association.company } } },
    select: { id: true, reconciled: true, reconciledWith: true },
  })
}

const refundLine = (paymentId: number) => lineOf(`refund:${paymentId + 5000}:${paymentId * 10}`)

/** The entry a line was reconciled with, lines as [code, debit, credit]. */
async function entryFor(externalTransactionId: string) {
  const { reconciledWith } = await lineOf(externalTransactionId)
  if (!reconciledWith) return null
  const entry = await prisma.accountingEntry.findUniqueOrThrow({
    where: { id: reconciledWith },
    include: { fiscalYear: true, lines: { include: { account: true }, orderBy: { debit: 'desc' } } },
  })
  return {
    id: entry.id,
    status: entry.status,
    date: entry.date.toISOString().slice(0, 10),
    year: entry.fiscalYear.year,
    reversalOfId: entry.reversalOfId,
    lines: entry.lines.map((line) => [line.account.code, Number(line.debit), Number(line.credit)]),
    accountYears: entry.lines.map((line) => line.account.fiscalYearId === entry.fiscalYearId),
  }
}

const donationEntry = (paymentId: number) => entryFor(`${paymentId}:${paymentId * 10}`)
const refundEntry = (paymentId: number) => entryFor(`refund:${paymentId + 5000}:${paymentId * 10}`)

async function validate(...entryIds: string[]) {
  const result = await validateEntries(association.company, entryIds)
  expect(result.errors).toEqual([])
}

/** A donation read, booked by its rule and validated by the treasurer. */
async function bookedDonations(...ids: number[]) {
  await refreshWith(...ids.map((id) => donation(id)))
  const entries = await Promise.all(ids.map((id) => donationEntry(id)))
  await validate(...entries.map((entry) => entry!.id))
  return entries.map((entry) => entry!.id)
}

const reversal = (originalId: string, year = 2026, date = '2026-06-20') => ({
  id: expect.any(String),
  status: 'draft',
  date,
  year,
  reversalOfId: originalId,
  lines: [
    ['75411', 30, 0],
    ['467100', 0, 30],
  ],
  accountYears: [true, true],
})

const entryCount = () => prisma.accountingEntry.count({ where: { companyId: association.company } })

describe.skipIf(!available)('HelloAsso refunds', () => {
  beforeAll(async () => {
    await prepareTestDatabase('helloasso_refunds')
    ;({ prisma } = await import('@/lib/prisma'))
    connectRoute = (await import('@/app/api/integrations/route')).POST as Handler
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    ;({ bookHelloAssoRefunds } = await import('@/lib/banking/helloasso-refunds.service'))
    ;({ createEntry, validateEntries, reverseEntry } = await import('@/lib/accounting/services/entry-lifecycle.service'))
    ;({ unreconcileTransaction } = await import('@/lib/reconciliation/service'))
    reconcileRoute = (await import('@/app/api/transactions/[id]/reconcile/route')).POST as Handler
    ;({ applyRule } = await import('@/lib/transactions/rule-executor'))
    ;({ processTransactions } = await import('@/lib/services/transactions/transaction-processing-service'))
  }, 60_000)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await prepareTestDatabase('helloasso_refunds')
    association = await seedAssociation(prisma)
    payments = []
    stubHelloAsso(() => payments)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('books the refund of a validated 30 € donation as a draft reversing entry dated the day of the refund', async () => {
    await connect()
    const [original] = await bookedDonations(801)

    const result = await refreshWith(refunded(801))

    expect(await refundEntry(801)).toEqual(reversal(original))
    expect(result.rulesExecution).toMatchObject({ success: true, transactionsProcessed: 1, transactionsFailed: 0 })
  })

  it('reads the refund of a payment made 11 months ago and paid out, adds no other line and books its reversal', async () => {
    await addFiscalYear(prisma, association, 2027)
    await connect()
    const paidOut = [801, 802].map((id) => donation(id, { cashOutDate: '2026-06-10T10:00:00+02:00' }))
    await refreshWith(...paidOut)
    const original = (await donationEntry(801))!.id
    await validate(original)
    // The run of the day before
    vi.setSystemTime(new Date('2027-05-04T08:00:00Z'))
    await refreshWith(...paidOut)
    vi.setSystemTime(new Date('2027-05-05T08:00:00Z'))

    await refreshWith(refunded(801, '2027-05-05'), paidOut[1])

    const lines = await prisma.bankTransaction.findMany({
      where: { bankAccount: { bankConnection: { companyId: association.company, provider: 'HELLOASSO' } } },
      select: { externalTransactionId: true },
      orderBy: { externalTransactionId: 'asc' },
    })
    expect(lines.map((line) => line.externalTransactionId)).toEqual(['801:8010', '802:8020', 'refund:5801:8010'])
    expect(await refundEntry(801)).toEqual(reversal(original, 2027, '2027-05-05'))
  })

  it('shows the refund of a donation paid out before the cutover, and books nothing for it', async () => {
    await connect()

    // Cutover on 1 March: the donation was paid out and booked before it
    await refreshWith({ ...refunded(801), date: '2026-02-10T12:00:00+01:00', cashOutDate: '2026-02-20T10:00:00+01:00' })

    const lines = await prisma.bankTransaction.findMany({
      where: { bankAccount: { bankConnection: { companyId: association.company, provider: 'HELLOASSO' } } },
      select: { externalTransactionId: true, reconciled: true },
    })
    expect(lines).toEqual([{ externalTransactionId: 'refund:5801:8010', reconciled: false }])
    expect(await entryCount()).toBe(0)
  })

  it('adds neither a line nor an entry at a second refresh', async () => {
    await connect()
    await bookedDonations(801)
    await refreshWith(refunded(801))

    const again = await refreshWith(refunded(801))

    const lines = await prisma.bankTransaction.count({ where: { externalTransactionId: { startsWith: 'refund:' } } })
    expect([lines, await entryCount()]).toEqual([1, 2])
    expect(again.rulesExecution.transactionsProcessed).toBe(0)
  })

  it('leaves the refund unreconciled while the donation is a draft, away from the rules, and books it after validation', async () => {
    await connect()
    await prisma.transactionRule.create({
      data: {
        companyId: association.company,
        name: 'Remboursements en charges',
        autoCreate: true,
        journalCode: 'BQ',
        conditions: { create: [{ conditionType: 'label', operator: 'contains', value: 'remboursement' }] },
        entryLines: { create: [{ accountCode: '758', lineType: 'auto', amountType: 'full', order: 0 }] },
      },
    })

    const early = await refreshWith(refunded(801))

    expect(await refundLine(801)).toMatchObject({ reconciled: false, reconciledWith: null })
    expect(early.rulesExecution).toMatchObject({ transactionsProcessed: 1, transactionsFailed: 0, failures: [] })

    const original = (await donationEntry(801))!.id
    await validate(original)
    await refreshWith(refunded(801))

    expect(await refundEntry(801)).toEqual(reversal(original))
  })

  it('never books a partial refund, even under an automatic rule that matches it', async () => {
    await connect()
    await bookedDonations(801)
    await prisma.transactionRule.create({
      data: {
        companyId: association.company,
        name: 'Remboursements en charges',
        autoCreate: true,
        journalCode: 'BQ',
        conditions: { create: [{ conditionType: 'label', operator: 'contains', value: 'remboursement' }] },
        entryLines: { create: [{ accountCode: '758', lineType: 'auto', amountType: 'full', order: 0 }] },
      },
    })

    await refreshWith(refunded(801, '2026-06-20', 1000))

    expect(await lineOf('refund:5801')).toMatchObject({ reconciled: false, reconciledWith: null })
    expect(await entryCount()).toBe(1)
  })

  it('books neither a full nor a partial refund by a rule that matches it, automatic or applied by hand', async () => {
    await connect()
    await refreshWith(refunded(801), refunded(802, '2026-06-20', 1000))
    const rule = await prisma.transactionRule.create({
      data: {
        companyId: association.company,
        name: 'Remboursements en charges',
        autoCreate: true,
        journalCode: 'BQ',
        conditions: { create: [{ conditionType: 'label', operator: 'contains', value: 'remboursement' }] },
        entryLines: { create: [{ accountCode: '758', lineType: 'auto', amountType: 'full', order: 0 }] },
      },
    })
    const ids = [(await refundLine(801)).id, (await lineOf('refund:5802')).id]

    const run = await processTransactions({ companyId: association.company, transactionIds: ids, autoApply: true })

    expect(run).toMatchObject({ matched: 2, applied: 0, skipped: 2, errors: [] })
    for (const id of ids) {
      expect(await applyRule(rule.id, id, association.company)).toEqual({ success: false, status: 409, error: REFUND_REFUSAL })
    }
    expect(await prisma.accountingEntry.count({ where: { sourceBankTransactionId: { in: ids } } })).toBe(0)
  })

  it('lets the treasurer reconcile a refund line with lines typed by hand', async () => {
    await connect()
    await refreshWith(refunded(801, '2026-06-20', 1000))
    const id = (await lineOf('refund:5801')).id
    const journal = await prisma.journal.findFirstOrThrow({ where: { companyId: association.company, code: 'BQ' } })
    const account = await prisma.account.findFirstOrThrow({ where: { fiscalYearId: association.years[2026], code: '75411' } })

    const request = new NextRequest(`https://kledg.example.com/api/transactions/${id}/reconcile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ journalId: journal.id, date: '2026-06-20', lines: [{ accountId: account.id, debit: '10.00', credit: '0' }] }),
    })
    const response = await reconcileRoute(request, { params: Promise.resolve({ id }) })

    expect(response.status).toBe(201)
    expect((await entryFor('refund:5801'))!.lines).toEqual([
      ['75411', 10, 0],
      ['467100', 0, 10],
    ])
  })

  it('leaves a refund whose donation is unknown or already reversed, and books the others', async () => {
    await connect()
    await refreshWith(refunded(801), refunded(802), refunded(803))
    const [reversed, kept] = [(await donationEntry(802))!.id, (await donationEntry(803))!.id]
    await validate(reversed, kept)
    await reverseEntry(association.company, reversed)
    // Nothing is known of the first donation any more: its refund has no original line
    await prisma.bankTransaction.delete({ where: { id: (await lineOf('801:8010')).id } })

    const outcome = await bookHelloAssoRefunds(association.company)

    expect(outcome).toEqual({ booked: 1, failures: [] })
    expect((await refundEntry(803))!.reversalOfId).toBe(kept)
    expect(await refundLine(801)).toMatchObject({ reconciled: false })
    expect(await refundLine(802)).toMatchObject({ reconciled: false })
  })

  it('leaves a refund unreconciled when the donation line was linked to an entry of another amount', async () => {
    await connect()
    await refreshWith(donation(801))
    const own = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: (await donationEntry(801))!.id }, include: { lines: true } })
    // The treasurer linked the line to an entry of 100 € that gathers several donations instead
    const grouped = await createEntry({
      companyId: own.companyId,
      journalId: own.journalId,
      date: own.date,
      description: 'Dons regroupés',
      lines: own.lines.map((line) => ({ accountId: line.accountId, debit: Number(line.debit) > 0 ? 100 : 0, credit: Number(line.credit) > 0 ? 100 : 0 })),
    })
    await validate(grouped.id)
    await prisma.bankTransaction.update({ where: { id: (await lineOf('801:8010')).id }, data: { reconciledWith: grouped.id } })

    await refreshWith(refunded(801))

    expect(await refundLine(801)).toMatchObject({ reconciled: false, reconciledWith: null })
  })

  it('reverses a donation of a closed year in the open year of the refund day, on the accounts of the same code', async () => {
    await addFiscalYear(prisma, association, 2027)
    await connect()
    const [original] = await bookedDonations(801)
    await prisma.fiscalYear.update({ where: { id: association.years[2026] }, data: { isClosed: true } })
    vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))

    await refreshWith(refunded(801, '2027-01-10'))

    expect(await refundEntry(801)).toEqual(reversal(original, 2027, '2027-01-10'))
  })

  it('reports the accounts missing from the year of the refund, and leaves the line', async () => {
    await addFiscalYear(prisma, association, 2027)
    await connect()
    await bookedDonations(801)
    await prisma.account.deleteMany({ where: { fiscalYearId: association.years[2027], code: '75411' } })
    vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))

    const result = await refreshWith(refunded(801, '2027-01-10'))

    const line = await refundLine(801)
    expect(line.reconciled).toBe(false)
    expect(result.rulesExecution.failures).toEqual([
      { transactionId: line.id, error: "Comptes absents de l'exercice 2027\u00a0: 75411. Créez-les, puis relancez «\u00a0Synchroniser la banque\u00a0»." },
    ])
  })

  it('gives the reversal the analytic tags of the donation, negated', async () => {
    await connect()
    const [original] = await bookedDonations(801)
    const companyId = association.company
    const axis = await prisma.analyticAxis.create({ data: { companyId, name: 'Projet' } })
    const tag = await prisma.analyticTag.create({ data: { companyId, axisId: axis.id, name: 'Jardin' } })
    const income = await prisma.entryLine.findFirstOrThrow({ where: { accountingEntryId: original, account: { code: '75411' } } })
    await prisma.entryLineAllocation.create({ data: { companyId, entryLineId: income.id, axisId: axis.id, tagId: tag.id, amount: -30 } })

    await refreshWith(refunded(801))

    const allocations = await prisma.entryLineAllocation.findMany({
      where: { entryLine: { accountingEntryId: (await refundEntry(801))!.id } },
      select: { tagId: true, amount: true },
    })
    expect(allocations.map((a) => [a.tagId, Number(a.amount)])).toEqual([[tag.id, 30]])
  })

  it('deletes the draft of the refund when its reconciliation is undone, and leaves the donation entry unchanged', async () => {
    await connect()
    const [original] = await bookedDonations(801)
    await refreshWith(refunded(801))
    const before = await donationEntry(801)
    const draft = (await refundEntry(801))!.id

    const result = await unreconcileTransaction(association.company, (await refundLine(801)).id)

    expect(result).toMatchObject({ deletedEntryId: draft, unlinkedEntryId: null })
    expect(await donationEntry(801)).toEqual(before)
    expect(before).toMatchObject({ id: original, status: 'validated' })
    expect(await entryCount()).toBe(1)
  })
})
