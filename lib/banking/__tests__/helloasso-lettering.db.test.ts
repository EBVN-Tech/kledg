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

import { prepareTestDatabase, queryAsOwner, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { addFiscalYear, bankCredit, exportRow, helloAssoPayment, HELLOASSO_SLUG, seedAssociation, stubHelloAsso, type SeededAssociation } from './fixtures/helloasso'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request) => Promise<Response>
let prisma: Prisma
let connectRoute: Handler
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
let createEntry: typeof import('@/lib/accounting/services/entry-lifecycle.service').createEntry
let validateEntries: typeof import('@/lib/accounting/services/entry-lifecycle.service').validateEntries
let letterLines: typeof import('@/lib/lettering/lettering.service').letterLines
let unletterCode: typeof import('@/lib/lettering/lettering.service').unletterCode
let payoutsRoute: Handler
let reconcileRoute: (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
let registerBankingReadTools: typeof import('@/lib/mcp/banking-tools').registerBankingReadTools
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

/** A full refund of a donation of `euros`, made on `day`. */
const refund = (id: number, euros: number, day = '2026-06-08') => ({
  state: 'Refunded',
  refundOperations: [{ id: id + 5000, amount: euros * 100, amountTip: 0, status: 'Processed', meta: { createdAt: `${day}T10:00:00+02:00` } }],
})

/** A donation of `euros`, refunded in part by each operation as [id, euros, day]. */
const partiallyRefunded = (...operations: Array<[number, number, string]>) => ({
  refundOperations: operations.map(([id, euros, day]) => ({ id, amount: euros * 100, amountTip: 0, status: 'Processed', meta: { createdAt: `${day}T10:00:00+02:00` } })),
})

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

/** The lines of 467100 as [debit, credit, lettering code], smallest first, then by code. */
async function claimLines() {
  const lines = await prisma.entryLine.findMany({
    where: { account: { code: '467100' }, accountingEntry: { companyId: association.company } },
    select: { debit: true, credit: true, letteringCode: true },
  })
  return lines
    .map((line) => [Number(line.debit), Number(line.credit), line.letteringCode] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] ?? '').localeCompare(b[2] ?? ''))
}

/** What GET /api/banking/helloasso/payouts answers, without the ids. */
async function listed() {
  const response = await payoutsRoute(new NextRequest(`https://kledg.example.com/api/banking/helloasso/payouts?companyId=${association.company}`))
  expect(response.status).toBe(200)
  const { payouts } = (await response.json()) as { payouts: Array<Record<string, unknown>> }
  return payouts.map(({ id, ...payout }) => (expect(id).toEqual(expect.any(String)), payout))
}

/** What the MCP tool list_helloasso_payouts answers, without the ids. Its access check: closing-read-tools.test.ts. */
async function listedByMcp() {
  type Tool = (args: { companyId: string }) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>
  const tools = new Map<string, Tool>()
  registerBankingReadTools(
    { registerTool: (name: string, _config: unknown, handler: Tool) => tools.set(name, handler) } as never,
    { require: async () => {} } as never,
  )
  const result = await tools.get('list_helloasso_payouts')!({ companyId: association.company })
  expect(result.isError, result.content[0].text).toBeFalsy()
  const { payouts } = JSON.parse(result.content[0].text) as { payouts: Array<Record<string, unknown>> }
  return payouts.map(({ id, ...payout }) => (expect(id).toEqual(expect.any(String)), payout))
}

/** A stored payout of a HelloAsso account mapped to no ledger account, in books without a 467100 account. */
async function storedPayoutWithoutLedgerAccount() {
  const connection = await prisma.bankConnection.create({ data: { companyId: association.company, provider: 'HELLOASSO' } })
  const account = await prisma.bankAccount.create({ data: { bankConnectionId: connection.id, externalAccountId: HELLOASSO_SLUG, name: 'HelloAsso' } })
  await prisma.helloAssoPayout.create({
    data: { bankAccountId: account.id, externalId: '9001', paidOn: new Date('2026-06-10T00:00:00Z'), amount: 320, lines: [{ paymentId: 801, credit: 320, debit: 0 }] },
  })
}

/** The number of rows of every table, by name. */
async function rowCounts() {
  const tables = await queryAsOwner<{ name: string; rows: string }>(
    'helloasso_lettering',
    `SELECT tablename AS name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', tablename), false, true, '')))[1]::text AS rows
     FROM pg_tables WHERE schemaname = 'public'`,
  )
  return Object.fromEntries(tables.map((table) => [table.name, Number(table.rows)]))
}

/** The treasurer types the entry of each partial refund line still to reconcile: debit 75411, then validates it. */
async function bookPartialRefunds() {
  const journal = await prisma.journal.findFirstOrThrow({ where: { companyId: association.company, code: 'BQ' } })
  const donations = await prisma.account.findFirstOrThrow({ where: { fiscalYearId: association.years[2026], code: '75411' } })
  const refunds = await prisma.bankTransaction.findMany({
    where: { operationType: 'helloasso.partial_refund', reconciled: false, bankAccount: { bankConnection: { companyId: association.company } } },
    select: { id: true, date: true, amount: true },
  })
  for (const { id, date, amount } of refunds) {
    const request = new NextRequest(`https://kledg.example.com/api/transactions/${id}/reconcile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        journalId: journal.id,
        date: date.toISOString().slice(0, 10),
        lines: [{ accountId: donations.id, debit: Math.abs(Number(amount)).toFixed(2), credit: '0' }],
      }),
    })
    expect((await reconcileRoute(request, { params: Promise.resolve({ id }) })).status).toBe(201)
  }
  await validateDrafts()
}

/**
 * The 30 € donation 801, refunded 10 € before its payout of 20 €, lettered by
 * Kledg; then refunded 5 € more, which the next payout keeps back.
 */
async function letteredThenRefundedAgain() {
  const first: [number, number, string] = [7001, 10, '2026-06-08']
  exports = { 9001: [exportRow(801, 30), exportRow(801, null, 10)] }
  await transfer(20)
  await booked([donation(801, 30, 9001, '2026-06-10', partiallyRefunded(first))])
  await bookPartialRefunds()
  await refresh()
  expect(await letteredGroups()).toEqual([[-20, -10, 30]])

  exports = { ...exports, 9002: [exportRow(802, 200), exportRow(801, null, 5)] }
  await transfer(195, '2026-06-24')
  payments = [donation(801, 30, 9001, '2026-06-10', partiallyRefunded(first, [7002, 5, '2026-06-18'])), donation(802, 200, 9002, '2026-06-22')]
  await refresh()
  await bookPartialRefunds()
  await refresh()
  await validateDrafts()
}

/** The treasurer types the 2027 opening entry (à-nouveaux) of `euros` on 467100, validates it, and gets its 467100 line. */
async function openingLine(euros: number) {
  const companyId = association.company
  const journal = await prisma.journal.upsert({
    where: { companyId_code: { companyId, code: 'AN' } },
    create: { companyId, code: 'AN', label: 'À-nouveaux' },
    update: {},
  })
  const accounts = await prisma.account.findMany({ where: { fiscalYearId: association.years[2027], code: { in: ['467100', '512000'] } } })
  const accountId = (code: string) => accounts.find((account) => account.code === code)!.id
  const entry = await createEntry({
    companyId,
    journalId: journal.id,
    date: '2027-01-01',
    description: 'À-nouveaux',
    lines: [
      { accountId: accountId('467100'), debit: euros, credit: 0 },
      { accountId: accountId('512000'), debit: 0, credit: euros },
    ],
  })
  expect((await validateEntries(companyId, [entry.id])).errors).toEqual([])
  return prisma.entryLine.findFirstOrThrow({ where: { accountingEntryId: entry.id, accountId: accountId('467100') } })
}

/** The treasurer letters by hand an opening entry of `euros` with the 467100 lines of these lines of the HelloAsso account. */
async function letterWithOpening(euros: number, ...externalTransactionIds: string[]) {
  const opening = await openingLine(euros)
  const { lineIds } = await claimLinesOf(...externalTransactionIds)
  await letterLines(association.company, { accountId: opening.accountId, lineIds: [opening.id, ...lineIds] })
}

/** The externalTransactionId of the transfer received on `day`. */
const transferId = (day: string) => `${day}:${PAYOUT_LABEL}`

/** It is 15 January 2027: both years are open. */
async function inJanuary2027() {
  vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))
  await addFiscalYear(prisma, association, 2027)
}

/** A donation of `euros` of 20 December 2026, paid out on 30 December. */
const donationOf2026 = (id: number, euros: number, payoutId: number) =>
  donation(id, euros, payoutId, '2026-12-30', { date: '2026-12-20T12:00:00+01:00' })

/** A donation of `euros` of 2 January 2027, paid out on 5 January. */
const donationOf2027 = (id: number, euros: number, payoutId: number) =>
  donation(id, euros, payoutId, '2027-01-05', { date: '2027-01-02T12:00:00+01:00' })

/** The 320 € payout of 30 December 2026, its transfer received in 2027, every entry validated. */
async function paidIn2026ReceivedIn2027(...transferDays: string[]) {
  await inJanuary2027()
  exports = { 9001: [exportRow(801, 320)] }
  for (const day of transferDays) await transfer(320, day)
  await booked([donationOf2026(801, 320, 9001)])
  await refresh()
}

/** The 320 € payout of 5 January 2027: 200 € of 2026, 120 € of 2027, received on 7 January, every entry validated. */
async function paidOutOfBothYears() {
  await inJanuary2027()
  exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
  await transfer(320, '2027-01-07')
  await booked([donation(801, 200, 9001, '2027-01-05', { date: '2026-12-20T12:00:00+01:00' }), donationOf2027(802, 120, 9001)])
  await refresh()
}

/** A payout of 10 June as listed. */
const payout = (status: string, expected: number, booked: number, received: number | null, externalId = '9001', paidOn = '2026-06-10') => ({
  externalId,
  paidOn,
  status,
  expected,
  booked,
  received,
})

/** The amounts (debit minus credit) carrying each lettering code of 467100, by code. */
async function letteredGroups() {
  const groups: Record<string, number[]> = {}
  for (const [debit, credit, code] of await claimLines()) if (code) (groups[code] ??= []).push(debit - credit)
  return Object.values(groups)
    .map((amounts) => amounts.sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0])
}

/** The ids of the unlettered lines of 467100, and their account. */
async function openLines() {
  const lines = await prisma.entryLine.findMany({
    where: { account: { code: '467100' }, accountingEntry: { companyId: association.company }, letteringCode: null },
    select: { id: true, accountId: true },
  })
  return { accountId: lines[0].accountId, lineIds: lines.map((line) => line.id) }
}

/** The 467100 lines of the entries of these lines of the HelloAsso account, and their account. */
async function claimLinesOf(...externalTransactionIds: string[]) {
  const transactions = await prisma.bankTransaction.findMany({
    where: { externalTransactionId: { in: externalTransactionIds }, bankAccount: { bankConnection: { companyId: association.company } } },
    select: { reconciledWith: true },
  })
  const lines = await prisma.entryLine.findMany({
    where: { account: { code: '467100' }, accountingEntryId: { in: transactions.map((t) => t.reconciledWith!) } },
    select: { id: true, accountId: true },
  })
  expect(lines).toHaveLength(externalTransactionIds.length)
  return { accountId: lines[0].accountId, lineIds: lines.map((line) => line.id) }
}

/**
 * The 30 € donation 801, paid out on 10 June, then refunded: the treasurer
 * letters it with its reversal before any transfer is on the bank account.
 * `others` are read with it.
 */
async function letteredWithItsReversal(...others: unknown[]) {
  await booked([donation(801, 30, 9001, '2026-06-10', refund(801, 30, '2026-06-18')), ...others])
  await refresh()
  await validateDrafts()
  await letterLines(association.company, await claimLinesOf('801:8010', 'refund:5801:8010'))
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
    ;({ createEntry, validateEntries } = await import('@/lib/accounting/services/entry-lifecycle.service'))
    ;({ letterLines, unletterCode } = await import('@/lib/lettering/lettering.service'))
    payoutsRoute = (await import('@/app/api/banking/helloasso/payouts/route')).GET as Handler
    reconcileRoute = (await import('@/app/api/transactions/[id]/reconcile/route')).POST
    ;({ registerBankingReadTools } = await import('@/lib/mcp/banking-tools'))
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

  it('letters the payments, the reversal and the bank line of a payout HelloAsso kept a refund back from', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120), exportRow(803, 30), exportRow(803, null, 30)] }
    await transfer(320)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001), donation(803, 30, 9001, '2026-06-10', refund(803, 30))])
    // The reversal of the refunded donation is a draft of this refresh
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await letteredGroups()).toEqual([[-320, -30, 30, 120, 200]])
  })

  it('letters a payment refunded before any payout with its reversal alone', async () => {
    await booked([donation(801, 30, undefined, undefined, refund(801, 30)), donation(802, 120)])
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await claimLines()).toEqual([
      [0, 30, 'AA'],
      [30, 0, 'AA'],
      [120, 0, null],
    ])
  })

  it('letters a payout listing a payment already lettered with its reversal, without that payment', async () => {
    const refunded = donation(803, 30, undefined, undefined, refund(803, 30))
    await booked([refunded])
    await refresh()
    await validateDrafts()
    await refresh()
    expect(await letteredGroups()).toEqual([[-30, 30]])

    // HelloAsso then lists it in the next payout, credited and debited
    exports = { 9001: [exportRow(801, 320), exportRow(803, 30), exportRow(803, null, 30)] }
    await transfer(320)
    payments = [donation(801, 320, 9001), { ...refunded, idCashOut: 9001, cashOutDate: '2026-06-10T10:00:00+02:00' }]
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await letteredGroups()).toEqual([
      [-320, 320],
      [-30, 30],
    ])
    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
  })

  it('letters nothing while one entry of the group is a draft, and letters it at the refresh after validation', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(320)
    await connect()
    payments = [donation(801, 200, 9001), donation(802, 120, 9001)]
    await refresh()
    const draft = await prisma.accountingEntry.findFirstOrThrow({
      where: { companyId: association.company, lines: { some: { debit: 120, account: { code: '467100' } } } },
    })
    await validateDrafts([draft.id])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('waiting_validation', 320, 320, 320)])

    await validateDrafts()
    await refresh()

    expect(await letteredGroups()).toEqual([[-320, 120, 200]])
    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
  })

  it('letters nothing and returns to_check when a payment of the export is missing', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(999, 120)] }
    await transfer(320)
    await booked([donation(801, 200, 9001)])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 200, 320)])
  })

  it('letters nothing and returns to_check when a payment is booked for another amount', async () => {
    exports = { 9001: [exportRow(801, 210), exportRow(802, 110)] }
    await transfer(320)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001)])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 320, 320)])
  })

  it('letters nothing and returns to_check when the bank received another amount', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(300)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001)])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 320, 300)])
  })

  it('returns waiting_transfer while no credit reached the bank in the 10 days', async () => {
    exports = { 9001: [exportRow(801, 320)] }
    // The day before the payout, and the eleventh day after it
    await transfer(320, '2026-06-09')
    await transfer(320, '2026-06-21')
    await booked([donation(801, 320, 9001)])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('waiting_transfer', 320, 320, null)])
  })

  it('never chooses between two bank credits that could both be the payout', async () => {
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320, '2026-06-12')
    await transfer(320, '2026-06-20')
    await booked([donation(801, 320, 9001)])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 320, null)])
  })

  it('never gives one bank credit to one of two payouts that could both take it', async () => {
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320)
    await booked([donation(801, 320, 9001), donation(802, 320, 9002, '2026-06-11')])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([
      payout('to_check', 320, 320, null, '9002', '2026-06-11'),
      payout('to_check', 320, 320, null),
    ])
  })

  it('letters two payouts of one amount whose windows overlap, when each credit can only be read one way', async () => {
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2026-06-12')
    await transfer(320, '2026-06-19')
    await booked([donation(801, 320, 9001), donation(802, 320, 9002, '2026-06-17')])
    // The later payout has one possible credit; the earlier one has two until it is taken
    await refresh()

    await refresh()

    expect(await letteredGroups()).toEqual([
      [-320, 320],
      [-320, 320],
    ])
  })

  it('does not take a payment lettered with its reversal for a lettered payout: its transfer is still open', async () => {
    exports = { 9001: [exportRow(801, 30)] }
    await letteredWithItsReversal()
    await transfer(30)
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await listed()).toEqual([payout('to_check', 30, 30, 30)])
    expect(await claimLines()).toEqual([
      [0, 30, null],
      [0, 30, 'AA'],
      [30, 0, 'AA'],
    ])
  })

  it('never gives the transfer of a payout whose payment is lettered with its reversal to another payout', async () => {
    exports = { 9001: [exportRow(801, 30)], 9002: [exportRow(802, 30)] }
    await letteredWithItsReversal(donation(802, 30, 9002, '2026-06-11'))
    await transfer(30)
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await listed()).toEqual([payout('to_check', 30, 30, null, '9002', '2026-06-11'), payout('to_check', 30, 30, null)])
    expect(await claimLines()).toEqual([
      [0, 30, null],
      [0, 30, 'AA'],
      [30, 0, null],
      [30, 0, 'AA'],
    ])
  })

  it('returns as lettered a payout lettered by hand with a transfer received after the 10 days', async () => {
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320, '2026-06-25')
    await booked([donation(801, 320, 9001)])
    await letterLines(association.company, await openLines())

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
  })

  it('returns cross_year and letters nothing when the transfer is of the year after the payments', async () => {
    vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))
    await addFiscalYear(prisma, association, 2027)
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320, '2027-01-05')
    await booked([donation(801, 320, undefined, undefined, { date: '2026-12-20T12:00:00+01:00', idCashOut: 9001, cashOutDate: '2026-12-30T10:00:00+01:00' })])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('cross_year', 320, 320, 320, '9001', '2026-12-30')])
  })

  it('letters no group over two fiscal years and returns it as cross_year', async () => {
    vi.setSystemTime(new Date('2027-01-15T08:00:00Z'))
    await addFiscalYear(prisma, association, 2027)
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(320, '2027-01-07')
    const paidOut = { idCashOut: 9001, cashOutDate: '2027-01-05T10:00:00+01:00' }
    await booked([
      donation(801, 200, undefined, undefined, { ...paidOut, date: '2026-12-20T12:00:00+01:00' }),
      donation(802, 120, undefined, undefined, { ...paidOut, date: '2027-01-02T12:00:00+01:00' }),
    ])

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('cross_year', 320, 320, 320, '9001', '2027-01-05')])
  })

  it('creates no second payout and no second code at a second refresh, and never redoes a lettering removed by hand', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(320)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001)])
    await refresh()

    await refresh()

    expect(await letteredGroups()).toEqual([[-320, 120, 200]])
    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
    const line = await prisma.entryLine.findFirstOrThrow({ where: { letteringCode: 'AA', accountingEntry: { companyId: association.company } } })
    await unletterCode(association.company, { accountId: line.accountId, code: 'AA' })

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 320, 320)])
  })

  it('leaves a payout the treasurer already lettered by hand as it is and returns it as lettered', async () => {
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)] }
    await transfer(320)
    await booked([donation(801, 200, 9001), donation(802, 120, 9001)])
    await letterLines(association.company, await openLines(), { now: new Date('2026-06-15T08:00:00Z') })

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
    const lines = await prisma.entryLine.findMany({
      where: { account: { code: '467100' }, accountingEntry: { companyId: association.company } },
      select: { letteringCode: true, letteringDate: true },
    })
    expect(lines.map((line) => [line.letteringCode, line.letteringDate?.toISOString().slice(0, 10)])).toEqual(Array(3).fill(['AA', '2026-06-15']))
  })

  it('letters a payment with the payout that paid it, and its later reversal with the payout that kept it back', async () => {
    exports = { 9001: [exportRow(801, 30)] }
    await transfer(30)
    await booked([donation(801, 30, 9001)])
    await refresh()
    expect(await letteredGroups()).toEqual([[-30, 30]])

    exports = { ...exports, 9002: [exportRow(802, 200), exportRow(801, null, 30)] }
    await transfer(170, '2026-06-24')
    payments = [donation(801, 30, 9001, '2026-06-10', refund(801, 30, '2026-06-18')), donation(802, 200, 9002, '2026-06-22')]
    await refresh()
    await validateDrafts()
    await refresh()
    await validateDrafts()

    await refresh()

    expect(await letteredGroups()).toEqual([
      [-170, -30, 200],
      [-30, 30],
    ])
    expect(await listed()).toEqual([payout('lettered', 170, 170, 170, '9002', '2026-06-22'), payout('lettered', 30, 30, 30)])
  })

  it('still letters the stored payouts when HelloAsso cannot be read', async () => {
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320)
    await booked([donation(801, 320, 9001)])
    vi.stubGlobal('fetch', async () => Response.json({ error: 'server_error' }, { status: 500 }))

    const result = await refresh()

    expect(result.rulesExecution.success).toBe(true)
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('stores a payout whose export could not be read at a later refresh, and none paid before the cutover', async () => {
    await transfer(320)
    await booked([donation(801, 320, 9001), donation(802, 40, 8000, '2026-02-20', { date: '2026-02-10T12:00:00+01:00' })])
    expect(await listed()).toEqual([])
    exports = { 9001: [exportRow(801, 320)], 8000: [exportRow(802, 40)] }

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320)])
  })

  it('returns to_check a group left open in a fiscal year closed since', async () => {
    await addFiscalYear(prisma, association, 2027)
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320)
    await booked([donation(801, 320, 9001)])
    await prisma.fiscalYear.update({ where: { id: association.years[2026] }, data: { isClosed: true } })

    await refresh()

    expect(await letteredGroups()).toEqual([])
    expect(await listed()).toEqual([payout('to_check', 320, 320, 320)])
  })

  it.each([
    ['GET /api/banking/helloasso/payouts', listed],
    ['list_helloasso_payouts', listedByMcp],
  ])('answers to_check and writes no row when the HelloAsso account has no ledger account: %s', async (_name, read) => {
    await storedPayoutWithoutLedgerAccount()
    const before = await rowCounts()

    const payouts = await read()

    expect(payouts).toEqual([payout('to_check', 320, 0, null)])
    expect(await rowCounts()).toEqual(before)
  })

  it('keeps a lettered payout lettered once a second partial refund of its payment is booked', async () => {
    await letteredThenRefundedAgain()

    await refresh()

    // The second payout keeps the second refund back: left to letter by hand
    expect(await listed()).toEqual([payout('to_check', 195, 185, 195, '9002', '2026-06-22'), payout('lettered', 20, 15, 20)])
    expect(await letteredGroups()).toEqual([[-20, -10, 30]])
  })

  it('returns such a payout to_check once its code is removed by hand, and never letters it again', async () => {
    await letteredThenRefundedAgain()
    const line = await prisma.entryLine.findFirstOrThrow({ where: { letteringCode: 'AA', accountingEntry: { companyId: association.company } } })
    await unletterCode(association.company, { accountId: line.accountId, code: 'AA' })

    await refresh()

    expect((await listed()).map((listedPayout) => listedPayout.status)).toEqual(['to_check', 'to_check'])
    expect(await letteredGroups()).toEqual([])
  })

  it('returns as lettered a payout of 2026 whose 2027 transfer is lettered by hand with the opening entry', async () => {
    await paidIn2026ReceivedIn2027('2027-01-05')
    expect(await listed()).toEqual([payout('cross_year', 320, 320, 320, '9001', '2026-12-30')])
    await letterWithOpening(320, transferId('2027-01-05'))
    expect(await listed()).toEqual([payout('lettered', 320, 320, 320, '9001', '2026-12-30')])

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320, '9001', '2026-12-30')])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('returns as lettered a payout of both years lettered by hand: opening entry, payment of 2027 and transfer', async () => {
    await paidOutOfBothYears()
    expect(await listed()).toEqual([payout('cross_year', 320, 320, 320, '9001', '2027-01-05')])
    await letterWithOpening(200, '802:8020', transferId('2027-01-07'))
    expect(await listed()).toEqual([payout('lettered', 320, 320, 320, '9001', '2027-01-05')])

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320, '9001', '2027-01-05')])
    expect(await letteredGroups()).toEqual([[-320, 120, 200]])
  })

  it('keeps cross_year a transfer lettered by hand without the payment of its own year', async () => {
    await paidOutOfBothYears()

    await letterWithOpening(320, transferId('2027-01-07'))

    expect(await listed()).toEqual([payout('cross_year', 320, 320, null, '9001', '2027-01-05')])
  })

  it('returns a payout lettered by hand over two years to cross_year once the code is removed', async () => {
    await paidIn2026ReceivedIn2027('2027-01-05')
    await letterWithOpening(320, transferId('2027-01-05'))
    const line = await prisma.entryLine.findFirstOrThrow({ where: { letteringCode: 'AA', accountingEntry: { companyId: association.company } } })
    await unletterCode(association.company, { accountId: line.accountId, code: 'AA' })

    await refresh()

    expect(await listed()).toEqual([payout('cross_year', 320, 320, 320, '9001', '2026-12-30')])
  })

  it('never takes the transfer lettered with another payout for one carried over two years', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2027-01-07')
    await booked([donationOf2026(801, 320, 9001), donationOf2027(802, 320, 9002)])
    await letterLines(association.company, await claimLinesOf('802:8020', transferId('2027-01-07')))

    await refresh()

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2027-01-05'),
      payout('waiting_transfer', 320, 320, null, '9001', '2026-12-30'),
    ])
  })

  it('returns cross_year, not waiting_transfer, for the first of two payouts of 2026 lettered by hand under one code', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 200), exportRow(803, 120)] }
    await transfer(320, '2027-01-04')
    await transfer(320, '2027-01-07')
    await booked([
      donationOf2026(801, 320, 9001),
      donation(802, 200, 9002, '2027-01-05', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2027(803, 120, 9002),
    ])
    // One opening line carries both payouts
    await letterWithOpening(520, '803:8030', transferId('2027-01-04'), transferId('2027-01-07'))

    await refresh()

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2027-01-05'),
      payout('cross_year', 320, 320, null, '9001', '2026-12-30'),
    ])
    expect(await letteredGroups()).toEqual([[-320, -320, 120, 520]])
  })

  it('never returns waiting_transfer for two payouts under one code that each hold a payment of the new year', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)], 9002: [exportRow(803, 200), exportRow(804, 120)] }
    await transfer(320, '2027-01-07')
    await transfer(320, '2027-01-08')
    await booked([
      donation(801, 200, 9001, '2027-01-05', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2027(802, 120, 9001),
      donation(803, 200, 9002, '2027-01-06', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2027(804, 120, 9002),
    ])
    await letterWithOpening(400, '802:8020', '804:8040', transferId('2027-01-07'), transferId('2027-01-08'))

    await refresh()

    expect((await listed()).map(({ externalId, status }) => [externalId, status])).toEqual([
      ['9002', 'to_check'],
      ['9001', 'to_check'],
    ])
    expect(await letteredGroups()).toEqual([[-320, -320, 120, 120, 400]])
  })

  it('returns cross_year when the only transfer in the window shares its code with that of a payout of the new year', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2027-01-04')
    await transfer(320, '2027-01-14')
    await booked([donationOf2026(801, 320, 9001), donation(802, 320, 9002, '2027-01-12', { date: '2027-01-02T12:00:00+01:00' })])
    await letterWithOpening(320, '802:8020', transferId('2027-01-04'), transferId('2027-01-14'))

    await refresh()

    expect((await listed()).map(({ externalId, status }) => [externalId, status])).toEqual([
      ['9002', 'lettered'],
      ['9001', 'cross_year'],
    ])
    expect(await letteredGroups()).toEqual([[-320, -320, 320, 320]])
  })

  it('returns waiting_transfer while the transfer of a payout over two years has not reached the bank', async () => {
    await paidIn2026ReceivedIn2027()

    expect(await listed()).toEqual([payout('waiting_transfer', 320, 320, null, '9001', '2026-12-30')])
    expect(await letteredGroups()).toEqual([])
  })

  it('returns waiting_transfer when the only credit in the window is the hand-lettered transfer of another two-year payout', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 200), exportRow(803, 120)] }
    await transfer(320, '2027-01-07')
    await booked([
      donationOf2026(801, 320, 9001),
      donation(802, 200, 9002, '2027-01-05', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2027(803, 120, 9002),
    ])
    await letterWithOpening(200, '803:8030', transferId('2027-01-07'))

    await refresh()

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2027-01-05'),
      payout('waiting_transfer', 320, 320, null, '9001', '2026-12-30'),
    ])
    expect(await letteredGroups()).toEqual([[-320, 120, 200]])
  })

  it('returns waiting_transfer within one year when the only credit in the window is lettered with another payout', async () => {
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320)
    await booked([donation(801, 320, 9001), donation(802, 320, 9002, '2026-06-11')])
    await letterLines(association.company, await claimLinesOf('802:8020', transferId('2026-06-12')))

    await refresh()

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2026-06-11'),
      payout('waiting_transfer', 320, 320, null),
    ])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('returns to_check when two transfers lettered by hand could both be the one of the payout', async () => {
    await paidIn2026ReceivedIn2027('2027-01-05', '2027-01-06')
    await letterWithOpening(320, transferId('2027-01-05'))

    await letterWithOpening(320, transferId('2027-01-06'))

    expect(await listed()).toEqual([payout('to_check', 320, 320, null, '9001', '2026-12-30')])
  })

  it('never gives one transfer lettered by hand to two payouts of 2026', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2027-01-05')
    await booked([donationOf2026(801, 320, 9001), donationOf2026(802, 320, 9002)])

    await letterWithOpening(320, transferId('2027-01-05'))

    expect((await listed()).map(({ status, received }) => [status, received])).toEqual([
      ['to_check', null],
      ['to_check', null],
    ])
  })

  it('still letters a payout within one year when a credit of the next year is lettered by hand', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)] }
    await transfer(320, '2026-12-30')
    await transfer(320, '2027-01-05')
    await booked([donation(801, 320, 9001, '2026-12-28', { date: '2026-12-20T12:00:00+01:00' })])
    await letterWithOpening(320, transferId('2027-01-05'))

    await refresh()

    expect(await listed()).toEqual([payout('lettered', 320, 320, 320, '9001', '2026-12-28')])
    // One group in each year, each with the first code of its own account
    expect(await claimLines()).toEqual([
      [0, 320, 'AA'],
      [0, 320, 'AA'],
      [320, 0, 'AA'],
      [320, 0, 'AA'],
    ])
  })

  it('counts a payout lettered by hand over two years as settled: the next one takes its own transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2027-01-05')
    await transfer(320, '2027-01-08')
    await booked([donationOf2026(801, 320, 9001), donationOf2027(802, 320, 9002)])
    await letterWithOpening(320, transferId('2027-01-05'))

    await refresh()

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2027-01-05'),
      payout('lettered', 320, 320, 320, '9001', '2026-12-30'),
    ])
  })

  it('returns to_check a payout of two years with a payment missing, whatever is lettered by hand', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 200), exportRow(999, 120)] }
    await transfer(320, '2027-01-05')
    await booked([donationOf2026(801, 200, 9001)])

    await letterWithOpening(320, transferId('2027-01-05'))

    expect(await listed()).toEqual([payout('to_check', 320, 200, null, '9001', '2026-12-30')])
  })

  it('never frees a transfer for another payout while a hand-lettered one is in doubt', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)], 9003: [exportRow(803, 320)] }
    await transfer(320, '2027-01-05')
    await transfer(320, '2027-01-07')
    await booked([donationOf2026(801, 320, 9001), donationOf2026(802, 320, 9002), donationOf2027(803, 320, 9003)])
    await letterWithOpening(320, transferId('2027-01-05'))

    await refresh()

    expect((await listed()).map(({ externalId, status, received }) => [externalId, status, received])).toEqual([
      ['9003', 'to_check', null],
      ['9002', 'to_check', null],
      ['9001', 'to_check', null],
    ])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('keeps an incomplete payout a possible owner of the hand-lettered transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 200), exportRow(999, 120)], 9002: [exportRow(802, 320)], 9003: [exportRow(803, 320)] }
    await transfer(320, '2027-01-05')
    await transfer(320, '2027-01-08')
    await booked([
      donation(801, 200, 9001, '2026-12-28', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2026(802, 320, 9002),
      donationOf2027(803, 320, 9003),
    ])
    await letterWithOpening(320, transferId('2027-01-05'))

    await refresh()

    expect((await listed()).map(({ externalId, status, received }) => [externalId, status, received])).toEqual([
      ['9003', 'to_check', null],
      ['9002', 'to_check', null],
      ['9001', 'to_check', null],
    ])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('keeps a payout with an open credit in its own year a possible owner of the hand-lettered transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)], 9003: [exportRow(803, 320)] }
    for (const day of ['2026-12-28', '2026-12-29', '2027-01-05', '2027-01-08']) await transfer(320, day)
    await booked([
      donation(801, 320, 9001, '2026-12-28', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2026(802, 320, 9002),
      donationOf2027(803, 320, 9003),
    ])
    await letterWithOpening(320, transferId('2027-01-05'))

    await refresh()

    expect((await listed()).map(({ externalId, status, received }) => [externalId, status, received])).toEqual([
      ['9003', 'to_check', null],
      ['9002', 'to_check', null],
      ['9001', 'to_check', null],
    ])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('keeps a payout with no booked payment a possible owner of the hand-lettered transfer', async () => {
    await inJanuary2027()
    // The export of 9001 credits only 999, which Kledg never read; 998 makes the payout known
    exports = { 9001: [exportRow(999, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2027-01-05')
    await booked([donation(998, 10, 9001, '2026-12-28', { date: '2026-12-20T12:00:00+01:00' }), donationOf2026(802, 320, 9002)])

    await letterWithOpening(320, transferId('2027-01-05'))

    expect((await listed()).map(({ externalId, status }) => [externalId, status])).toEqual([
      ['9002', 'to_check'],
      ['9001', 'to_check'],
    ])
  })

  it('leaves a payout already lettered out of the doubt over a hand-lettered transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 320)] }
    await transfer(320, '2026-12-29')
    await transfer(320, '2027-01-05')
    await booked([donation(801, 320, 9001, '2026-12-28', { date: '2026-12-20T12:00:00+01:00' }), donationOf2026(802, 320, 9002)])
    await letterLines(association.company, await claimLinesOf('801:8010', transferId('2026-12-29')))

    await letterWithOpening(320, transferId('2027-01-05'))

    expect(await listed()).toEqual([
      payout('lettered', 320, 320, 320, '9002', '2026-12-30'),
      payout('lettered', 320, 320, 320, '9001', '2026-12-28'),
    ])
  })

  it('keeps a two-year payout missing its new-year payment a possible owner of the hand-lettered transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 200), exportRow(802, 120)], 9002: [exportRow(803, 320)], 9003: [exportRow(804, 320)] }
    await transfer(320, '2027-01-05')
    await transfer(320, '2027-01-07')
    await booked([
      donation(801, 200, 9001, '2027-01-06', { date: '2026-12-20T12:00:00+01:00' }),
      donation(802, 120, 9001, '2027-01-06', { date: '2027-01-02T12:00:00+01:00' }),
      donationOf2026(803, 320, 9002),
      donationOf2027(804, 320, 9003),
    ])
    await letterWithOpening(320, transferId('2027-01-07'))

    await refresh()

    expect((await listed()).map(({ externalId, status, received }) => [externalId, status, received])).toEqual([
      ['9001', 'cross_year', null],
      ['9003', 'to_check', null],
      ['9002', 'to_check', null],
    ])
    expect(await letteredGroups()).toEqual([[-320, 320]])
  })

  it('returns as lettered two payouts each lettered by hand with its own transfer', async () => {
    await inJanuary2027()
    exports = { 9001: [exportRow(801, 320)], 9002: [exportRow(802, 200), exportRow(803, 120)] }
    await transfer(320, '2027-01-05')
    await transfer(320, '2027-01-07')
    await booked([
      donationOf2026(801, 320, 9001),
      donation(802, 200, 9002, '2027-01-05', { date: '2026-12-20T12:00:00+01:00' }),
      donationOf2027(803, 120, 9002),
    ])
    await letterWithOpening(320, transferId('2027-01-05'))

    await letterWithOpening(200, '803:8030', transferId('2027-01-07'))

    expect((await listed()).map(({ externalId, status, received }) => [externalId, status, received])).toEqual([
      ['9002', 'lettered', 320],
      ['9001', 'lettered', 320],
    ])
  })

  it('lists the 100 most recent payouts at most', async () => {
    await connect()
    await refresh()
    const account = await prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { companyId: association.company, provider: 'HELLOASSO' } } })
    const day = (index: number) => new Date(Date.UTC(2026, 2, 1 + index))
    await prisma.helloAssoPayout.createMany({
      data: Array.from({ length: 101 }, (_, index) => ({ bankAccountId: account.id, externalId: String(index), paidOn: day(index), amount: 30, lines: [] })),
    })

    const payouts = await listed()

    expect([payouts.length, payouts[0].externalId, payouts.at(-1)?.externalId]).toEqual([100, '100', '1'])
  })
})
