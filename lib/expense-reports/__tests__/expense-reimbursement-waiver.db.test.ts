/**
 * Reimbursement of a volunteer's report after waivers, against PostgreSQL
 * (skipped without the server): what is owed is the claimant line minus the
 * waivers, the lettered group is the claimant line, the waiver lines and the
 * payments (balanced to the cent, no partial lettering, docs/lettrage-et-tiers.md),
 * a report waived in full is not reimbursed (plan Q27, ADR 0005).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('expense_reimb_waiver')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'
import { seedBooks, type Books } from '@/lib/invoices/__tests__/helpers/books'
import type { ExpenseActor } from '../actor'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let svc: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let reports: typeof import('../manage-expense-reports.service')
let claimants: typeof import('../manage-expense-claimants.service')
let posting: typeof import('../post-expense-report.service')
let reimbursement: typeof import('../expense-reimbursement.service')
let waivers: typeof import('../expense-waiver.service')

const BOSS: ExpenseActor = { userId: 'u-boss', canManage: true }
const PDF = new TextEncoder().encode('%PDF-1.4\n% declaration signee\n')

describe.skipIf(!available)('reimbursement after a waiver (PostgreSQL)', () => {
  let books: Books

  beforeAll(async () => {
    await prepareTestDatabase('expense_reimb_waiver')
    ;({ prisma } = await import('@/lib/prisma'))
    svc = await import('@/lib/accounting/services/entry-lifecycle.service')
    reports = await import('../manage-expense-reports.service')
    claimants = await import('../manage-expense-claimants.service')
    posting = await import('../post-expense-report.service')
    reimbursement = await import('../expense-reimbursement.service')
    waivers = await import('../expense-waiver.service')
  })

  beforeEach(async () => {
    await prepareTestDatabase('expense_reimb_waiver')
    books = await seedBooks(prisma, svc, { siren: '930000401', slug: 'reimb-waiver-asso' })
    await prisma.company.update({ where: { id: books.companyId }, data: { legalType: 'ASSOCIATION' } })
    for (const [code, label] of [
      ['4681', 'Frais des bénévoles'],
      ['6257', 'Réceptions'],
      ['75412', 'Abandons de frais par les bénévoles'],
    ]) {
      books.accounts[code] = (await prisma.account.create({ data: { companyId: books.companyId, fiscalYearId: books.fiscalYearId, code, label } })).id
    }
    await seedMembership(prisma, BOSS.userId, books.companyId, 'accountant')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  /** A posted report of 100 € of a volunteer, its entry validated. */
  async function postedReport() {
    const volunteer = await claimants.createClaimant(books.companyId, { kind: 'VOLUNTEER', name: 'Camille Martin' })
    const created = await reports.createExpenseReport(
      books.companyId,
      {
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31',
        claimantId: volunteer.id,
        lines: [
          {
            kind: 'EXPENSE',
            date: '2026-03-10',
            supplierName: 'Brasserie du Port',
            label: 'Repas de la fête',
            category: 'RECEPTION',
            amountInclTaxCents: 10_000,
            vatRateBp: 0,
            vatCents: null,
            receiptKind: 'INVOICE',
            electric: false,
          },
        ],
      },
      BOSS,
    )
    await reports.runExpenseWorkflow(books.companyId, created.id, { action: 'submit' }, BOSS)
    await reports.runExpenseWorkflow(books.companyId, created.id, { action: 'validate' }, BOSS)
    const posted = await posting.postExpenseReport(books.companyId, created.id)
    await svc.validateEntries(books.companyId, [posted.entryId])
    return { reportId: created.id, number: created.number, aux: volunteer.auxiliaryAccountNumber }
  }

  const waive = (reportId: string, amountCents: number) => waivers.recordExpenseWaiver(books.companyId, reportId, { amountCents, date: '2026-04-02', declaration: PDF }, { userId: BOSS.userId })

  /** A validated bank entry debiting 4681, reconciled with a bank transaction; its 4681 line id. */
  async function bankPayment(date: string, amount: string, aux: string) {
    const created = await svc.createEntry({
      companyId: books.companyId,
      journalId: books.journals.BQ,
      date,
      description: 'Remboursement note de frais',
      status: 'validated',
      lines: [
        { accountId: books.accounts['4681'], debit: amount, credit: '0', auxiliaryAccountNumber: aux },
        { accountId: books.accounts['512000'], debit: '0', credit: amount },
      ],
    })
    const bankAccount = await prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { companyId: books.companyId } }, select: { id: true } })
    await prisma.bankTransaction.create({
      data: { bankAccountId: bankAccount.id, externalTransactionId: `ndf-${created.id}`, amount, date: new Date(`${date}T00:00:00Z`), side: 'debit', reconciled: true, reconciledWith: created.id },
    })
    return (await prisma.entryLine.findFirstOrThrow({ where: { accountingEntryId: created.id, accountId: books.accounts['4681'] }, select: { id: true } })).id
  }

  it('offers the payments of the remaining amount or less and marks the 70 € one exact on a 100 € report with 30 € waived', async () => {
    const { reportId, aux } = await postedReport()
    await waive(reportId, 3_000)
    await bankPayment('2026-04-05', '70', aux)
    await bankPayment('2026-04-06', '100', aux)
    await bankPayment('2026-04-07', '50', aux)

    const { amountCents, lettered, candidates } = await reimbursement.listReimbursementCandidates(books.companyId, reportId)
    expect(amountCents).toBe(7_000)
    expect(lettered).toBe(false)
    expect(candidates.map((c) => [c.amountCents, c.exact])).toEqual([
      [7_000, true],
      [5_000, false],
    ])
  })

  it('letters the claimant line, the waiver line and the payment together, and the report becomes reimbursed', async () => {
    const { reportId, aux } = await postedReport()
    const waiver = await waive(reportId, 3_000)
    const payment = await bankPayment('2026-04-05', '70', aux)

    const group = await reimbursement.reimburseExpenseReport(books.companyId, reportId, [payment], { now: new Date('2026-04-07T09:00:00Z') })

    expect(group).toMatchObject({ code: 'AA', amountCents: 10_000 })
    const lettered = await prisma.entryLine.findMany({ where: { letteringCode: 'AA', accountingEntry: { companyId: books.companyId } }, select: { id: true, debit: true, credit: true, accountingEntryId: true } })
    expect(lettered.map((l) => [Number(l.debit), Number(l.credit)]).sort()).toEqual([
      [0, 100],
      [30, 0],
      [70, 0],
    ])
    expect(lettered.map((l) => l.accountingEntryId)).toContain(waiver.entryId)
    expect(await reports.getExpenseReport(books.companyId, reportId, BOSS)).toMatchObject({ status: 'reimbursed', letteringCode: 'AA', waivedCents: 3_000 })
  })

  it('refuses a payment selection that is not the remaining amount (100 € on a report with 30 € waived), 400, and letters nothing', async () => {
    const { reportId, number, aux } = await postedReport()
    await waive(reportId, 3_000)
    const wholeNote = await bankPayment('2026-04-05', '100', aux)

    await expect(reimbursement.reimburseExpenseReport(books.companyId, reportId, [wholeNote])).rejects.toMatchObject({
      statusCode: 400,
      message: `Les virements choisis font 100,00 €, le reste dû de la note de frais ${number} est de 70,00 € (30,00 € abandonnés)\u00a0: Kledg ne lettre que des montants égaux.`,
    })
    expect(await prisma.entryLine.count({ where: { letteringCode: { not: null }, accountingEntry: { companyId: books.companyId } } })).toBe(0)
  })

  it('refuses a report waived in full (409, « Note abandonnée en totalité »), lettered with its waivers or not', async () => {
    const { reportId, number, aux } = await postedReport()
    await waive(reportId, 10_000)
    const payment = await bankPayment('2026-04-05', '100', aux)
    const message = `Note abandonnée en totalité\u00a0: il n’y a plus rien à rembourser sur la note de frais ${number}.`

    // The waivers letter the report: still the waived message, not « déjà remboursée »
    await expect(reimbursement.reimburseExpenseReport(books.companyId, reportId, [payment])).rejects.toMatchObject({ statusCode: 409, message })
    await expect(reimbursement.listReimbursementCandidates(books.companyId, reportId)).rejects.toMatchObject({ statusCode: 409, message })

    // The lettering of the waivers stayed pending (a hand unlettering in Lettrage)
    await prisma.entryLine.updateMany({ where: { accountingEntry: { companyId: books.companyId }, letteringCode: { not: null } }, data: { letteringCode: null, letteringDate: null } })
    await expect(reimbursement.reimburseExpenseReport(books.companyId, reportId, [payment])).rejects.toMatchObject({ statusCode: 409, message })
  })

  it('refuses a new waiver once the report is reimbursed (409)', async () => {
    const { reportId, aux } = await postedReport()
    await waive(reportId, 3_000)
    const payment = await bankPayment('2026-04-05', '70', aux)
    await reimbursement.reimburseExpenseReport(books.companyId, reportId, [payment])

    await expect(waive(reportId, 1_000)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/déjà soldée/) })
  })

  it('does not take a waiver entry for a payment (not a reconciled bank line)', async () => {
    const { reportId } = await postedReport()
    await waive(reportId, 3_000)
    const waiverLine = await prisma.entryLine.findFirstOrThrow({ where: { debit: { gt: 0 }, accountingEntry: { companyId: books.companyId, expenseWaiver: { reportId } } }, select: { id: true } })

    await expect(reimbursement.reimburseExpenseReport(books.companyId, reportId, [waiverLine.id])).rejects.toMatchObject({ statusCode: 400 })
    expect((await reimbursement.listReimbursementCandidates(books.companyId, reportId)).candidates).toEqual([])
  })
})
