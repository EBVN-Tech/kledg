/**
 * "Recettes à vérifier" of simple mode against PostgreSQL
 * (docs/categories-simples.md#recettes-à-vérifier), through the real routes
 * with only the session mocked, on the PCG chart Kledg seeds:
 * - a credit that pays an open sales invoice is proposed as its payment;
 *   confirming books the bank line and the customer line (411 of the
 *   invoice, customer auxiliary account), and the invoices module records
 *   the payment and letters the invoice (no new accounting rule), a part
 *   payment without lettering, the VAT on receipts moved 44574 to 44571;
 * - with accountant review the entry stays a draft, the payment is pending
 *   (the invoice is not proposed twice) and is recorded when the
 *   accountant validates the entry;
 * - categories of money in: a sale with its collected VAT at the rate
 *   answered, money from a partner after its question (455), the refund of
 *   an expense (charge and VAT reversed), a VAT refund on 44567 only;
 * - another company's invoice or transaction is a 404, a read-only member
 *   gets a 403, an amount above what is left to pay a 400, an expense
 *   category for money in a 400;
 * - "Tout confirmer" confirms the sure invoice payments;
 * - undoing the reconciliation of a draft payment reopens the invoice;
 * - a HelloAsso payout from the cutover on is never booked here: its
 *   payments are booked one by one, the refresh settles it on 467100.
 * Run with KLEDG_RLS=enforce too (docs/rls.md).
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('simple_income')
  process.env.ENCRYPTION_KEY ??= 'a'.repeat(64)
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.RATE_LIMIT_DISABLED = 'true'
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'
import { helloAssoPayment, HELLOASSO_SLUG, stubHelloAsso } from '@/lib/banking/__tests__/fixtures/helloasso'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>
type Module = Record<string, Handler>

let prisma: typeof import('@/lib/prisma').prisma
let receipts: typeof import('@/lib/simple/invoice-receipts.service')
let confirmService: typeof import('@/lib/simple/confirm-expense.service')
let validation: typeof import('@/lib/simple/simple-validation.service')
let lifecycle: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let invoicesSvc: typeof import('@/lib/invoices/manage-invoices.service')
let postingSvc: typeof import('@/lib/invoices/post-invoice.service')
let tiersSvc: typeof import('@/lib/tiers/manage-tiers.service')
let refreshCompany: typeof import('@/lib/tasks/refresh-company').refreshCompany
const routes = {} as Record<string, Module>

const N = ' '

const USERS = {
  owner: { id: 'u-owner', email: 'claire@test.local', name: 'Claire Petit', role: 'user' },
  accountant: { id: 'u-acc', email: 'marc@test.local', name: 'Marc Renaud', role: 'user' },
  viewer: { id: 'u-view', email: 'view@test.local', name: 'Lecture', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre société', role: 'user' },
}
type Who = keyof typeof USERS

async function call(as: Who, route: string, method: string, path: string, options: { body?: unknown; params?: Record<string, string> } = {}) {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost${path}`, {
    method,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body), headers: { 'content-type': 'application/json' } }),
  })
  return routes[route][method](request, { params: Promise.resolve(options.params ?? {}) })
}

interface Company {
  id: string
  fiscalYearId: string
  bankAccountId: string
  customerId: string
}

let seq = 0

async function seedCompany(slug: string, siren: string): Promise<Company> {
  const { seedPCG } = await import('@/prisma/seeds/pcg')
  const company = await prisma.company.create({ data: { name: slug, slug, siren } })
  const fy = await prisma.fiscalYear.create({
    data: { companyId: company.id, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') },
  })
  await seedPCG(company.id, fy.id, false)
  for (const [code, label] of [
    ['BQ', 'Banque'],
    ['VE', 'Ventes'],
    ['OD', 'Opérations diverses'],
  ]) {
    await prisma.journal.create({ data: { companyId: company.id, code, label } })
  }
  const connection = await prisma.bankConnection.create({ data: { companyId: company.id, provider: 'MANUAL' } })
  const bankAccount = await prisma.bankAccount.create({ data: { bankConnectionId: connection.id, externalAccountId: `acc-${slug}`, name: 'Compte courant' } })
  const customer = await tiersSvc.createTiers(company.id, { kind: 'CUSTOMER', name: 'SAS Studio Nord', email: null, siren: '732829320' })
  return { id: company.id, fiscalYearId: fy.id, bankAccountId: bankAccount.id, customerId: customer.id }
}

/** A posted sales invoice of goods (VAT due on delivery, 44571), its entry validated unless asked otherwise. */
async function salesInvoice(company: Company, number: string, unitPriceCents: number, options: { nature?: 'GOODS' | 'SERVICES'; validate?: boolean } = {}) {
  const invoice = await invoicesSvc.createInvoice(company.id, {
    direction: 'SALE',
    tiersId: company.customerId,
    number,
    // Numbers chosen by the test: an invoice already issued, outside Kledg's series
    numbering: 'recorded',
    issueDate: '2026-09-01',
    typeCode: '380',
    lines: [{ label: 'Prestation', quantity: '1', unitPriceCents, vatRateBp: 2000, accountCode: null, nature: options.nature ?? 'GOODS', fixedAsset: false }],
  })
  const posted = await postingSvc.postInvoice(company.id, invoice.id)
  if (options.validate !== false) await lifecycle.validateEntries(company.id, [posted.entryId])
  return { id: invoice.id, entryId: posted.entryId }
}

async function transaction(company: Company, label: string, amount: number, options: { day?: string; side?: 'debit' | 'credit'; counterpartyName?: string } = {}) {
  seq += 1
  return prisma.bankTransaction.create({
    data: {
      bankAccountId: company.bankAccountId,
      externalTransactionId: `income-${seq}`,
      amount,
      date: new Date(`${options.day ?? '2026-09-20'}T00:00:00Z`),
      side: options.side ?? 'credit',
      label,
      counterpartyName: options.counterpartyName ?? null,
    },
  })
}

async function entryOf(entryId: string) {
  return prisma.accountingEntry.findUniqueOrThrow({
    where: { id: entryId },
    include: { lines: { include: { account: { select: { code: true } } } }, simpleModeEntry: true },
  })
}

const cents = (value: { toString(): string }) => Math.round(Number(value.toString()) * 100)
const linesOf = (entry: Awaited<ReturnType<typeof entryOf>>) =>
  entry.lines.map((l) => [l.account.code, cents(l.debit), cents(l.credit), l.auxiliaryAccountNumber]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))

/** Payments recorded on the invoice and the lettering of its customer line. */
async function settlement(invoiceId: string) {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: { payments: { select: { amount: true, vatTransferEntryId: true } }, entry: { select: { lines: { where: { account: { code: { startsWith: '411' } } }, select: { letteringCode: true } } } } },
  })
  return {
    paidCents: invoice.payments.reduce((sum, p) => sum + cents(p.amount), 0),
    lettered: Boolean(invoice.entry?.lines[0]?.letteringCode),
    vatTransferEntryIds: invoice.payments.map((p) => p.vatTransferEntryId).filter(Boolean),
  }
}

describe.skipIf(!available)('simple mode, money in (PostgreSQL)', () => {
  let a: Company
  let b: Company

  beforeAll(async () => {
    await prepareTestDatabase('simple_income')
    ;({ prisma } = await import('@/lib/prisma'))
    receipts = await import('@/lib/simple/invoice-receipts.service')
    confirmService = await import('@/lib/simple/confirm-expense.service')
    validation = await import('@/lib/simple/simple-validation.service')
    lifecycle = await import('@/lib/accounting/services/entry-lifecycle.service')
    invoicesSvc = await import('@/lib/invoices/manage-invoices.service')
    postingSvc = await import('@/lib/invoices/post-invoice.service')
    tiersSvc = await import('@/lib/tiers/manage-tiers.service')
    ;({ refreshCompany } = await import('@/lib/tasks/refresh-company'))
    Object.assign(routes, {
      list: await import('@/app/api/simple/expenses/route'),
      confirm: await import('@/app/api/simple/expenses/[id]/confirm/route'),
      confirmAll: await import('@/app/api/simple/expenses/confirm-all/route'),
      counts: await import('@/app/api/companies/[id]/simple/counts/route'),
      bulkValidate: await import('@/app/api/entries/bulk-validate/route'),
      reconcile: await import('@/app/api/transactions/[id]/reconcile/route'),
      connect: await import('@/app/api/integrations/route'),
    })
  }, 60_000)

  beforeEach(async () => {
    await prepareTestDatabase('simple_income')
    a = await seedCompany('atelier-lumen', '940000501')
    b = await seedCompany('autre-societe', '940000502')
    await seedMembership(prisma, USERS.owner.id, a.id, 'companyAdmin')
    await seedMembership(prisma, USERS.viewer.id, a.id, 'viewer')
    await seedMembership(prisma, USERS.outsider.id, b.id, 'companyAdmin')
  }, 60_000)

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  async function addAccountant() {
    await seedMembership(prisma, USERS.accountant.id, a.id, 'accountant')
    await prisma.user.update({ where: { id: USERS.accountant.id }, data: { name: USERS.accountant.name } })
  }

  const confirm = (as: Who, id: string, body: unknown = {}) => call(as, 'confirm', 'POST', `/api/simple/expenses/${id}/confirm`, { body, params: { id } })
  const list = async (as: Who = 'owner') => (await call(as, 'list', 'GET', `/api/simple/expenses?companyId=atelier-lumen&side=credit`)).json()

  it('lists the money in with the invoice it pays, for a read-only member too, and counts it for the navigation', async () => {
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200, { day: '2026-09-25' })
    const grant = await transaction(a, 'VIR SEPA BPIFRANCE SUBVENTION INNOVATION', 30000, { day: '2026-09-10' })
    await transaction(a, 'PRLV SEPA FREE PRO', 47.99, { side: 'debit' })
    await transaction(b, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)

    const response = await call('viewer', 'list', 'GET', `/api/simple/expenses?companyId=atelier-lumen&side=credit`)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.count).toBe(2)
    expect(body.items.map((i: { id: string }) => i.id)).toEqual([paid.id, grant.id])
    expect(body.items[0]).toMatchObject({
      side: 'credit',
      amountCents: 120_000,
      suggestion: {
        source: 'invoice',
        confidence: 'high',
        categoryId: null,
        bulkConfirmable: true,
        invoice: { invoiceId: invoice.id, number: 'F-2026-012', customerName: 'SAS Studio Nord', remainingCents: 120_000, partial: false },
        reason: `Règle la facture n°${N}F-2026-012 de SAS Studio Nord`,
      },
    })
    expect(body.items[1].suggestion).toMatchObject({ categoryId: 'subvention', confidence: 'high', source: 'payee', invoice: null })
    expect(body.bulkConfirmableIds).toEqual([paid.id, grant.id])

    const counts = await call('viewer', 'counts', 'GET', `/api/companies/${a.id}/simple/counts`, { params: { id: a.id } })
    expect(await counts.json()).toEqual({ expensesToCheck: 1, incomeToCheck: 2 })
    expect((await call('outsider', 'list', 'GET', `/api/simple/expenses?companyId=atelier-lumen&side=credit`)).status).toBe(404)
  })

  it('records the payment on the invoice and letters it, without an accountant: bank and customer lines, no new rule', async () => {
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const response = await confirm('owner', paid.id)
    expect(response.status).toBe(201)
    const result = await response.json()
    expect(result).toMatchObject({
      status: 'validated',
      needsReview: false,
      categoryId: null,
      learnedRule: null,
      invoice: { id: invoice.id, number: 'F-2026-012', customerName: 'SAS Studio Nord', recorded: true, lettered: true, remainingCents: 0, pending: null },
    })
    const entry = await entryOf(result.entryId)
    expect(entry.status).toBe('validated')
    expect(linesOf(entry)).toEqual([
      ['411', 0, 120_000, 'C00001'],
      ['5121', 120_000, 0, null],
    ])
    expect(entry.simpleModeEntry).toMatchObject({ invoiceId: invoice.id, categoryId: null, needsReview: false })
    expect(await settlement(invoice.id)).toEqual({ paidCents: 120_000, lettered: true, vatTransferEntryIds: [] })
    expect(await prisma.transactionRule.count()).toBe(0)

    // Paid: never proposed again
    const again = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200, { day: '2026-09-28' })
    expect((await list()).items.find((i: { id: string }) => i.id === again.id).suggestion.invoice).toBeNull()
    const refused = await confirm('owner', again.id, { invoiceId: invoice.id })
    expect(refused.status).toBe(409)
    expect((await refused.json()).error).toBe('La facture n° F-2026-012 est déjà payée.')
  })

  it('records a part payment without lettering, then letters the invoice with the payment that completes it', async () => {
    const invoice = await salesInvoice(a, 'F-2026-020', 300_000)
    const first = await transaction(a, 'VIR STUDIO NORD ACOMPTE F-2026-020', 1000, { day: '2026-09-10' })
    const listed = (await list()).items[0]
    expect(listed.suggestion).toMatchObject({ confidence: 'medium', invoice: { invoiceId: invoice.id, partial: true }, bulkConfirmable: false })
    const part = await (await confirm('owner', first.id)).json()
    expect(part.invoice).toMatchObject({ recorded: true, lettered: false, remainingCents: 260_000 })
    expect(await settlement(invoice.id)).toMatchObject({ paidCents: 100_000, lettered: false })

    const rest = await transaction(a, 'VIR STUDIO NORD SOLDE F-2026-020', 2600, { day: '2026-09-30' })
    const done = await (await confirm('owner', rest.id, { invoiceId: invoice.id })).json()
    expect(done.invoice).toMatchObject({ recorded: true, lettered: true, remainingCents: 0 })
    expect(await settlement(invoice.id)).toMatchObject({ paidCents: 360_000, lettered: true })
  })

  it('moves the VAT on receipts of a services invoice from 44574 to 44571 with the payment (CGI art. 269, 2, c)', async () => {
    await prisma.account.create({ data: { companyId: a.id, fiscalYearId: a.fiscalYearId, code: '44574', label: 'TVA collectée en attente d’encaissement' } })
    const invoice = await salesInvoice(a, 'F-2026-030', 50_000, { nature: 'SERVICES' })
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD F-2026-030', 600)
    expect((await (await confirm('owner', paid.id)).json()).invoice).toMatchObject({ recorded: true, lettered: true })
    const { vatTransferEntryIds } = await settlement(invoice.id)
    expect(vatTransferEntryIds).toHaveLength(1)
    const transfer = await entryOf(vatTransferEntryIds[0]!)
    expect(linesOf(transfer)).toEqual([
      ['44571', 0, 10_000, null],
      ['44574', 10_000, 0, null],
    ])
    expect(transfer.date.toISOString().slice(0, 10)).toBe('2026-09-20')
  })

  it('with an accountant, leaves the payment a draft, pending on the invoice, recorded when the accountant validates it', async () => {
    await addAccountant()
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const result = await (await confirm('owner', paid.id)).json()
    expect(result).toMatchObject({ status: 'draft', needsReview: true, invoice: { recorded: false, lettered: false, pending: 'Le paiement sera enregistré sur la facture quand votre comptable aura validé l’écriture.' } })
    expect(await settlement(invoice.id)).toMatchObject({ paidCents: 0, lettered: false })

    // The amount waits: the invoice is not proposed for a second identical credit
    expect(await receipts.loadOpenSalesInvoices(a.id)).toEqual([])
    const twice = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200, { day: '2026-09-21' })
    const refused = await confirm('owner', twice.id, { invoiceId: invoice.id })
    expect(refused.status).toBe(409)

    const view = await validation.listSimpleModeEntries(a.id, { status: 'to-validate', limit: 50 })
    expect(view.items).toEqual([expect.objectContaining({ entryId: result.entryId, categoryLabel: 'Paiement de la facture n° F-2026-012', invoice: { id: invoice.id, number: 'F-2026-012', customerName: 'SAS Studio Nord', recorded: false } })])

    const validated = await call('accountant', 'bulkValidate', 'POST', '/api/entries/bulk-validate', { body: { companyId: a.id, entryIds: [result.entryId], status: 'validated' } })
    expect(validated.status).toBe(200)
    expect(await settlement(invoice.id)).toMatchObject({ paidCents: 120_000, lettered: true })
    const after = await validation.listSimpleModeEntries(a.id, { status: 'validated', limit: 50 })
    expect(after.items[0].invoice).toMatchObject({ recorded: true })
    // KLEDG-R3-QUAL-16: at 00:30 on 1 October in Paris the summary covers October, not September
    const midnight = await validation.listSimpleModeEntries(a.id, { status: 'validated', limit: 1 }, new Date('2026-09-30T22:30:00Z'))
    expect(midnight.summary.period).toEqual({ from: '2026-10-01', to: '2026-10-01' })
    // Validating again records nothing twice
    expect(await receipts.recordValidatedInvoicePayments(a.id)).toEqual([])
  })

  it('leaves an assistant payment a draft (MCP), recorded once validated through the entry life cycle', async () => {
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const result = await confirmService.confirmExpense(a.id, paid.id, { invoiceId: invoice.id, learn: false }, { userId: USERS.owner.id, canValidate: true, source: 'mcp' })
    expect(result).toMatchObject({ status: 'draft', invoice: { recorded: false } })
    await lifecycle.updateDraftEntry(result.entryId, { status: 'validated' }, a.id)
    expect(await settlement(invoice.id)).toMatchObject({ paidCents: 120_000, lettered: true })
  })

  it('books categories of money in: a sale with collected VAT at the rate answered, a partner loan, a refund, a VAT refund', async () => {
    // A known customer without an invoice: a sale at 10 %
    const sale = await transaction(a, 'VIR SEPA STUDIO NORD', 1100)
    expect((await list()).items[0].suggestion).toMatchObject({ categoryId: 'ventes-prestations', source: 'customer', answers: { 'sale-vat-rate': 'standard' } })
    const booked = await (await confirm('owner', sale.id, { categoryId: 'ventes-prestations', answers: { 'sale-vat-rate': 'intermediate' } })).json()
    expect(linesOf(await entryOf(booked.entryId))).toEqual([
      ['44571', 0, 10_000, null],
      ['5121', 110_000, 0, null],
      ['706', 0, 100_000, null],
    ])

    // Money from a partner: the question first, then the current account
    const person = await prisma.person.create({ data: { firstName: 'Jean', name: 'Dupont', companyId: a.id } })
    await prisma.shareholder.create({ data: { companyId: a.id, type: 'PHYSICAL', personId: person.id, sharePercentage: '100' } })
    const loan = await transaction(a, 'VIR INSTANTANE M JEAN DUPONT', 5000)
    const item = (await list()).items.find((i: { id: string }) => i.id === loan.id)
    expect(item.suggestion).toMatchObject({ categoryId: 'versement-associe', source: 'owner', bulkConfirmable: false, pendingQuestion: { id: 'owner-money' } })
    const unanswered = await confirm('owner', loan.id)
    expect(unanswered.status).toBe(400)
    expect((await unanswered.json()).error).toBe(`Répondez d'abord à la question${N}: Est-ce de l’argent que vous avez prêté à votre société${N}?`)
    const lent = await (await confirm('owner', loan.id, { answers: { 'owner-money': 'loan' } })).json()
    expect(linesOf(await entryOf(lent.entryId))).toEqual([
      ['455', 0, 500_000, null],
      ['5121', 500_000, 0, null],
    ])

    // A supplier refund reverses the charge and its VAT
    const refund = await transaction(a, 'VIR FREE PRO REMBOURSEMENT', 47.99)
    expect((await list()).items.find((i: { id: string }) => i.id === refund.id).suggestion).toMatchObject({ categoryId: 'remboursement:telephone-internet', confidence: 'medium' })
    const reversed = await (await confirm('owner', refund.id)).json()
    expect(reversed.learnedRule).toBeNull()
    expect(linesOf(await entryOf(reversed.entryId))).toEqual([
      ['44566', 0, 800, null],
      ['5121', 4_799, 0, null],
      ['626', 0, 3_999, null],
    ])

    // A VAT refund books to 44567 only, never to its parent 4456
    const vat = await transaction(a, 'VIR SEPA DGFIP REMBOURSEMENT CREDIT TVA', 1843)
    const noAccount = await confirm('owner', vat.id)
    expect(noAccount.status).toBe(400)
    expect((await noAccount.json()).error).toMatch(new RegExp(`^La catégorie «${N}Remboursement de TVA${N}» n'a pas de compte`))
    await prisma.account.create({ data: { companyId: a.id, fiscalYearId: a.fiscalYearId, code: '44567', label: 'Crédit de TVA à reporter' } })
    const refunded = await (await confirm('owner', vat.id)).json()
    expect(linesOf(await entryOf(refunded.entryId))).toEqual([
      ['44567', 0, 184_300, null],
      ['5121', 184_300, 0, null],
    ])
  })

  it('refuses an expense category for money in, an invoice for money out, and an amount above what is left to pay', async () => {
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const credit = await transaction(a, 'VIR SEPA CLIENT', 1200)
    const expense = await confirm('owner', credit.id, { categoryId: 'telephone-internet' })
    expect(expense.status).toBe(400)
    expect((await expense.json()).error).toBe(`«${N}Téléphone et internet${N}» est une dépense, et cette opération une entrée d’argent${N}: choisissez une recette, ou le remboursement de cette dépense.`)
    const debit = await transaction(a, 'PRLV STUDIO NORD', 1200, { side: 'debit' })
    const out = await confirm('owner', debit.id, { invoiceId: invoice.id })
    expect(out.status).toBe(400)
    const income = await confirm('owner', debit.id, { categoryId: 'ventes-prestations' })
    expect(income.status).toBe(400)
    const tooMuch = await transaction(a, 'VIR SEPA STUDIO NORD', 1500)
    const above = await confirm('owner', tooMuch.id, { invoiceId: invoice.id })
    expect(above.status).toBe(400)
    expect((await above.json()).error).toBe(`Ce paiement de 1 500,00 € dépasse ce qui reste à payer sur la facture n° F-2026-012 (1 200,00 €)${N}: s’il règle plusieurs factures, votre comptable le répartira.`)
    expect(await prisma.accountingEntry.count({ where: { companyId: a.id, journal: { code: 'BQ' } } })).toBe(0)
  })

  it('answers 404 for an invoice or a transaction of another company, 403 for a read-only member', async () => {
    const mine = await salesInvoice(a, 'F-2026-012', 100_000)
    const theirs = await salesInvoice(b, 'F-2026-012', 100_000)
    const credit = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const foreign = await confirm('owner', credit.id, { invoiceId: theirs.id })
    expect(foreign.status).toBe(404)
    expect((await foreign.json()).error).toBe('Facture introuvable')
    const theirCredit = await transaction(b, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    expect((await confirm('owner', theirCredit.id, { invoiceId: mine.id })).status).toBe(404)
    expect((await confirm('outsider', credit.id, { invoiceId: mine.id })).status).toBe(404)
    expect((await confirm('viewer', credit.id, { invoiceId: mine.id })).status).toBe(403)
    expect(await settlement(mine.id)).toMatchObject({ paidCents: 0 })
    expect(await settlement(theirs.id)).toMatchObject({ paidCents: 0 })
  })

  it('confirms the sure invoice payments in bulk and leaves the others', async () => {
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
    const sure = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const unsure = await transaction(a, 'REMISE CHEQUE 1234567', 80)
    const response = await call('owner', 'confirmAll', 'POST', '/api/simple/expenses/confirm-all', { body: { companyId: a.id, transactionIds: [sure.id, unsure.id] } })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.confirmed).toEqual([expect.objectContaining({ transactionId: sure.id, invoice: expect.objectContaining({ id: invoice.id, recorded: true, lettered: true }) })])
    expect(result.skipped).toEqual([{ transactionId: unsure.id, reason: 'Kledg n’est pas assez sûr de la catégorie : vérifiez-la.'.replace(' :', `${N}:`) }])
  })

  it('reopens the invoice when the reconciliation of a draft payment is undone, and keeps the invoice posted until then', async () => {
    await addAccountant()
    const invoice = await salesInvoice(a, 'F-2026-012', 100_000, { validate: false })
    const paid = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)
    const { entryId } = await (await confirm('owner', paid.id)).json()
    expect(await receipts.loadOpenSalesInvoices(a.id)).toEqual([])
    await expect(postingSvc.unpostInvoice(a.id, invoice.id)).rejects.toThrow(/confirmé dans les recettes à vérifier/)
    const undo = await call('accountant', 'reconcile', 'DELETE', `/api/transactions/${paid.id}/reconcile`, { params: { id: paid.id } })
    expect(undo.status).toBe(200)
    expect(await prisma.accountingEntry.count({ where: { id: entryId } })).toBe(0)
    expect((await receipts.loadOpenSalesInvoices(a.id)).map((i) => [i.id, i.remainingCents])).toEqual([[invoice.id, 120_000]])
    await postingSvc.unpostInvoice(a.id, invoice.id)
    await invoicesSvc.deleteInvoice(a.id, invoice.id)
  })

  describe('HelloAsso payouts', () => {
    const PAYOUT_LABEL = 'VIREMENT DE HELLOASSOPAY HELLOASSO'
    const REFUSAL = `Ce versement HelloAsso regroupe des paiements que Kledg comptabilise un par un. «${N}Synchroniser la banque${N}» le comptabilise, une fois les paiements HelloAsso lus.`

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T08:00:00Z') })
      stubHelloAsso(() => [])
      await prisma.company.update({ where: { id: a.id }, data: { legalType: 'ASSOCIATION' } })
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    async function connectHelloAsso() {
      const response = await call('owner', 'connect', 'POST', '/api/integrations', {
        body: {
          companyId: a.id,
          provider: 'HELLOASSO',
          type: 'BANKING',
          credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
          features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
          config: { organizationSlug: HELLOASSO_SLUG, cutoverDate: '2026-09-01' },
        },
      })
      expect(response.status).toBe(200)
    }

    /**
     * Two payouts classified as money received before the cutover, then a
     * payout of 30 € after it: the history proposes the same category, sure
     * enough for "Tout confirmer".
     */
    async function payoutAfterTwoClassified() {
      for (const day of ['2026-07-10', '2026-08-10']) {
        const older = await transaction(a, PAYOUT_LABEL, 320, { day })
        expect((await confirm('owner', older.id, { categoryId: 'indemnites-recues' })).status).toBe(201)
      }
      await connectHelloAsso()
      return transaction(a, PAYOUT_LABEL, 30)
    }

    async function expectRefused(response: Response, transactionId: string) {
      expect(response.status).toBe(409)
      expect((await response.json()).error).toBe(REFUSAL)
      await expectNotBooked(transactionId)
    }

    async function expectNotBooked(transactionId: string) {
      expect((await prisma.bankTransaction.findUniqueOrThrow({ where: { id: transactionId } })).reconciled).toBe(false)
      expect(await prisma.accountingEntry.count({ where: { sourceBankTransactionId: transactionId } })).toBe(0)
    }

    const listedLine = async (transactionId: string) => (await list()).items.find((i: { id: string }) => i.id === transactionId)

    it('refuses to confirm the suggestion of a payout, though the history proposes a category', async () => {
      const payout = await payoutAfterTwoClassified()
      await expectRefused(await confirm('owner', payout.id), payout.id)
    })

    it('refuses a category, a rule or an invoice chosen for a payout', async () => {
      const payout = await payoutAfterTwoClassified()
      const invoice = await salesInvoice(a, 'F-2026-012', 100_000)
      const rule = await prisma.transactionRule.create({
        data: {
          companyId: a.id,
          name: 'Versements en produits',
          journalCode: 'BQ',
          conditions: { create: [{ conditionType: 'label', operator: 'contains', value: 'helloasso' }] },
          entryLines: { create: [{ accountCode: '758', lineType: 'auto', amountType: 'full', order: 0 }] },
        },
      })

      await expectRefused(await confirm('owner', payout.id, { categoryId: 'indemnites-recues' }), payout.id)
      await expectRefused(await confirm('owner', payout.id, { ruleId: rule.id }), payout.id)
      await expectRefused(await confirm('owner', payout.id, { invoiceId: invoice.id }), payout.id)
    })

    it('skips a payout in "Tout confirmer" with the reason and confirms the other lines', async () => {
      const payout = await payoutAfterTwoClassified()
      await salesInvoice(a, 'F-2026-012', 100_000)
      const sure = await transaction(a, 'VIR SEPA STUDIO NORD FACT F-2026-012', 1200)

      const response = await call('owner', 'confirmAll', 'POST', '/api/simple/expenses/confirm-all', { body: { companyId: a.id, transactionIds: [payout.id, sure.id] } })

      const result = await response.json()
      expect(result.skipped).toEqual([{ transactionId: payout.id, reason: REFUSAL }])
      expect(result.confirmed).toEqual([expect.objectContaining({ transactionId: sure.id })])
      await expectNotBooked(payout.id)
    })

    it('lists a payout as blocked with the reason, out of "Tout confirmer"', async () => {
      const payout = await payoutAfterTwoClassified()
      // No fiscal year covers it: that reason comes first
      const nextYear = await transaction(a, PAYOUT_LABEL, 45, { day: '2027-01-05' })

      const body = await list()

      const line = body.items.find((i: { id: string }) => i.id === payout.id)
      expect(line).toMatchObject({ blockedReason: REFUSAL, suggestion: { categoryId: 'indemnites-recues', bulkConfirmable: false } })
      expect(body.bulkConfirmableIds).not.toContain(payout.id)
      expect((await listedLine(nextYear.id)).blockedReason).toBe(`Aucun exercice ouvert ne couvre cette date${N}: votre comptable doit d'abord le créer.`)
    })

    it('settles a waiting payout on 467100 at the refresh that reads HelloAsso, and drops it from the list', async () => {
      const payout = await payoutAfterTwoClassified()
      expect((await listedLine(payout.id)).blockedReason).toBe(REFUSAL)

      await refreshCompany(a.id)

      const entry = await prisma.accountingEntry.findFirstOrThrow({ where: { sourceBankTransactionId: payout.id }, select: { id: true } })
      expect(linesOf(await entryOf(entry.id))).toEqual([
        ['467100', 0, 3000, null],
        ['5121', 3000, 0, null],
      ])
      expect(await listedLine(payout.id)).toBeUndefined()
    })

    it('lists and confirms as before a payout dated before the cutover, or of a company that never connected HelloAsso', async () => {
      await connectHelloAsso()
      const beforeCutover = await transaction(a, PAYOUT_LABEL, 320, { day: '2026-08-31' })
      const neverConnected = await transaction(b, PAYOUT_LABEL, 30)

      expect((await listedLine(beforeCutover.id)).blockedReason).toBeNull()
      const theirs = await (await call('outsider', 'list', 'GET', `/api/simple/expenses?companyId=autre-societe&side=credit`)).json()
      expect(theirs.items).toEqual([expect.objectContaining({ id: neverConnected.id, blockedReason: null })])

      expect((await confirm('owner', beforeCutover.id, { categoryId: 'indemnites-recues' })).status).toBe(201)
      expect((await confirm('outsider', neverConnected.id, { categoryId: 'indemnites-recues' })).status).toBe(201)
    })
  })

  describe('HelloAsso refunds', () => {
    const REFUSAL = `Ce remboursement HelloAsso annule l'écriture du paiement${N}: «${N}Synchroniser la banque${N}» le comptabilise une fois cette écriture validée. S'il est partiel ou si le paiement n'est pas dans Kledg, saisissez ses lignes dans le rapprochement.`

    const refundOf = (id: number, amount: number) => ({
      state: 'Refunded',
      refundOperations: [{ id, amount, amountTip: 0, status: 'Processed', meta: { createdAt: '2026-09-20T10:00:00+02:00' } }],
    })

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T08:00:00Z') })
      stubHelloAsso(() => [
        // Paid out before the cutover and refunded after it: the refund line alone
        helloAssoPayment(901, '2026-08-10T12:00:00+02:00', [{ id: 9010, type: 'Donation', shareAmount: 3000 }], { cashOutDate: '2026-08-20T10:00:00+02:00', ...refundOf(5901, 3000) }),
        helloAssoPayment(902, '2026-09-05T12:00:00+02:00', [{ id: 9020, type: 'Donation', shareAmount: 3000 }], refundOf(5902, 1000)),
      ])
      await prisma.company.update({ where: { id: a.id }, data: { legalType: 'ASSOCIATION' } })
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    /** Connects HelloAsso and returns the full then the partial refund line read from it. */
    async function refundLines() {
      const response = await call('owner', 'connect', 'POST', '/api/integrations', {
        body: {
          companyId: a.id,
          provider: 'HELLOASSO',
          type: 'BANKING',
          credentials: { clientId: 'the-client-id', clientSecret: 'the-client-secret' },
          features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
          config: { organizationSlug: HELLOASSO_SLUG, cutoverDate: '2026-09-01' },
        },
      })
      expect(response.status).toBe(200)
      await refreshCompany(a.id)
      const lines = await prisma.bankTransaction.findMany({
        where: { externalTransactionId: { startsWith: 'refund:' }, bankAccount: { bankConnection: { companyId: a.id } } },
        select: { id: true, operationType: true },
        orderBy: { externalTransactionId: 'asc' },
      })
      expect(lines.map((line) => line.operationType)).toEqual(['helloasso.refund', 'helloasso.partial_refund'])
      return lines.map((line) => line.id)
    }

    const notBooked = async (ids: string[]) => {
      expect(await prisma.bankTransaction.count({ where: { id: { in: ids }, reconciled: true } })).toBe(0)
      expect(await prisma.accountingEntry.count({ where: { sourceBankTransactionId: { in: ids } } })).toBe(0)
    }

    it('refuses to confirm a refund, total or partial, whatever is chosen', async () => {
      const ids = await refundLines()

      for (const id of ids) {
        for (const body of [{}, { categoryId: 'frais-bancaires' }]) {
          const response = await confirm('owner', id, body)
          expect([response.status, (await response.json()).error]).toEqual([409, REFUSAL])
        }
      }
      await notBooked(ids)
    })

    it('skips refunds in "Tout confirmer" with the reason', async () => {
      const ids = await refundLines()

      const response = await call('owner', 'confirmAll', 'POST', '/api/simple/expenses/confirm-all', { body: { companyId: a.id, transactionIds: ids } })

      expect(await response.json()).toEqual({ confirmed: [], skipped: ids.map((transactionId) => ({ transactionId, reason: REFUSAL })) })
      await notBooked(ids)
    })

    it('lists a refund as blocked with the reason, out of "Tout confirmer"', async () => {
      const ids = await refundLines()

      const body = await (await call('owner', 'list', 'GET', `/api/simple/expenses?companyId=atelier-lumen&side=debit`)).json()

      expect(body.items.map((item: { id: string; blockedReason: string }) => [item.id, item.blockedReason]).sort()).toEqual(ids.map((id) => [id, REFUSAL]).sort())
      expect(body.bulkConfirmableIds).toEqual([])
    })
  })
})
