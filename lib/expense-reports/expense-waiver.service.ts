/**
 * Expense waivers (abandon de frais) of a volunteer: the treasurer records
 * that a volunteer gives up all or part of what the association owes them
 * for a report, with the date and the signed declaration. The waiver is a
 * gift: it posts 4681 (the volunteer's account) against 75412 "Abandons de
 * frais par les bénévoles" (Règlement ANC 2018-06 art. 141-4 and 320-2) and
 * the declaration is kept to support it (BOI-IR-RICI-250-20 §170 to 240).
 *
 * Invariants owned here:
 * - everything happens under the report's row lock (lockExpenseReport), so
 *   waivers recorded together never exceed the total of the report;
 * - only a posted report of a VOLUNTEER whose entry is validated and whose
 *   claimant line is not lettered (not reimbursed) is waived, 409 otherwise;
 * - 0.01 € <= amount <= what remains (the claimant line minus the waivers
 *   recorded), 400 otherwise; the declaration is a PDF, JPEG or PNG read
 *   from its bytes (lib/receipts/file-type.ts), 5 MB at most;
 * - the date is a day of an open fiscal year, not before the date of the
 *   report's entry, and fixes the year of the gift: 400 without such a year,
 *   409 in a closed year or period;
 * - the entry goes through createEntryInTx (balance, journal, fiscal year
 *   open), carries donationSource 'expense_waiver' before it is validated
 *   (the source of a validated entry never changes), and is validated in the
 *   same transaction with its waiver row; the declaration file is stored
 *   like a receipt (lib/receipts/receipt-file-store.ts);
 * - once the waivers make the whole report, the claimant line is lettered
 *   with every waiver line (lettering service, after the transaction): if
 *   that fails (a waiver in another fiscal year, for instance) the waiver
 *   stays recorded and can be lettered in Lettrage;
 * - a waiver is never changed nor deleted (database trigger).
 *
 * A trip never refuses a waiver: Kledg knows no official volunteer scale,
 * so the list warns once whenever the report has a trip (plan Q26).
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AccountingError, ConflictError, NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { assertEntryWritableInFiscalYear, fiscalYearContaining, GUARDED_FISCAL_YEAR_SELECT } from '@/lib/accounting/entry-guards'
import { createEntryInTx, validateEntryInTx } from '@/lib/accounting/services/entry-lifecycle.service'
import { writeAuditLog } from '@/lib/audit'
import { accountByRoot, accountsByCode } from '@/lib/invoices/ledger-accounts'
import { letterLines } from '@/lib/lettering/lettering.service'
import { RECEIPT_FILE_MESSAGES, RECEIPT_MAX_BYTES, checkReceiptFile } from '@/lib/receipts/file-type'
import { discardObject, putReceiptObject, readReceiptFile, receiptFileData, sha256Hex, type PendingObject } from '@/lib/receipts/receipt-file-store'
import { configuredStorageDriver } from '@/lib/storage'
import type { EntryDonationSource } from '@/lib/transactions/types'
import { calendarDayOf, formatIsoDateFr, isIsoDate, isoDateToUtc } from '@/lib/utils/date'
import { centsToDecimal, formatCentsFr, parseCents } from '@/lib/utils/money'
import type { ExpenseActor } from './actor'
import { lockExpenseReport, REPORT_NOT_FOUND, visibleTo } from './manage-expense-reports.service'
import { EXPENSE_JOURNALS } from './post-expense-report.service'
import { DEFAULT_CLAIMANT_ACCOUNT } from './status'
import { parseWaiverAmount, remainingCents } from './waiver-declaration.service'

const WAIVER_SOURCE: EntryDonationSource = 'expense_waiver'
const WAIVER_ACCOUNT = { root: '75412', label: 'Abandons de frais par les bénévoles' }
const PURPOSE = 'les abandons de frais'
const DECLARATION_FIELD = 'declaration'

export const WAIVER_MESSAGES = {
  noDeclaration: 'Joignez la déclaration d’abandon signée (PDF, JPEG ou PNG).',
  badDate: 'La date de l’abandon doit être un jour valide (aaaa-mm-jj).',
  notPosted: (number: string) => `La note de frais ${number} n’est pas comptabilisée\u00a0: comptabilisez-la avant d’enregistrer un abandon.`,
  notVolunteer: 'Seul un bénévole peut abandonner ses frais.',
  draftEntry: 'Validez l’écriture de la note de frais dans Écritures avant d’enregistrer un abandon.',
  lettered: (number: string, code: string) => `La note de frais ${number} est déjà soldée (lettrage ${code})\u00a0: un abandon ne peut plus être enregistré.`,
  tooMuch: (asked: number, remaining: number) => `Le montant abandonné (${formatCentsFr(asked)}) dépasse le reste dû de la note (${formatCentsFr(remaining)}).`,
  noFiscalYear: (day: string) => `Aucun exercice ne contient le ${formatIsoDateFr(day)}\u00a0: créez l’exercice avant d’enregistrer l’abandon.`,
  beforeEntry: (day: string, entryDay: string) => `La date de l’abandon (${formatIsoDateFr(day)}) précède la comptabilisation de la note (${formatIsoDateFr(entryDay)}).`,
  noJournal: 'Ni journal NDF ni journal OD\u00a0: créez l’un des deux dans Journaux pour enregistrer l’abandon.',
  mileageWarning: 'Kledg ne connaît pas de barème officiel des bénévoles\u00a0: vérifiez les indemnités kilométriques de la note',
  fileUnavailable: 'La déclaration n’a pas pu être enregistrée\u00a0: joignez-la de nouveau.',
} as const

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const

const cents = (value: { toString(): string }) => parseCents(value) ?? 0

export interface ExpenseWaiverView {
  id: string
  amountCents: number
  /** yyyy-mm-dd */
  date: string
  entryId: string
  entryNumber: string
  declarationFileId: string
}

export interface RecordWaiverResult extends ExpenseWaiverView {
  /** The code the claimant line was lettered with when the waivers now make the whole report. */
  letteringCode: string | null
  /** Why the lettering could not be done (the waiver is recorded all the same), else null. */
  letteringPending: string | null
}

export interface WaiverList {
  remainingCents: number
  waivers: ExpenseWaiverView[]
  warnings: string[]
}

export interface WaiverInput {
  amountCents: number
  /** yyyy-mm-dd */
  date: string
  /** The bytes of the signed declaration. */
  declaration: Uint8Array
}

/** The fields of POST /api/expense-reports/[id]/waivers (multipart: amount, date, declaration). */
export async function waiverInputOf(form: FormData): Promise<WaiverInput> {
  const rawAmount = form.get('amount')
  const amount = parseWaiverAmount(typeof rawAmount === 'string' ? rawAmount : '')
  if (!amount.ok) throw new ValidationError(amount.error)
  const date = form.get('date')
  if (!isIsoDate(date)) throw new ValidationError(WAIVER_MESSAGES.badDate)
  const file = form.get(DECLARATION_FIELD)
  if (!file || typeof file === 'string') throw new ValidationError(WAIVER_MESSAGES.noDeclaration)
  // The size is checked before the bytes are read
  if (file.size > RECEIPT_MAX_BYTES) throw new ValidationError(RECEIPT_FILE_MESSAGES.tooLarge)
  return { amountCents: amount.cents, date, declaration: new Uint8Array(await file.arrayBuffer()) }
}

/** Signals that the file row to reuse vanished and no object was written for a new one: the caller writes it and starts again. */
class NeedsObject extends Error {}

/** The company's receipt file of this content, created when there is none (with `pending`, or the bytes for postgres). */
async function declarationFile(tx: Prisma.TransactionClient, companyId: string, bytes: Uint8Array, contentType: string, pending: PendingObject | null) {
  const sha256 = sha256Hex(bytes)
  const existing = await tx.receiptFile.findUnique({ where: { companyId_sha256: { companyId, sha256 } }, select: { id: true } })
  if (existing) return { id: existing.id, usedObject: false }
  if (!pending && configuredStorageDriver() !== 'postgres') throw new NeedsObject()
  const created = await tx.receiptFile.create({ data: { companyId, sha256, contentType, size: bytes.length, ...receiptFileData(bytes, pending) }, select: { id: true } })
  return { id: created.id, usedObject: pending !== null }
}

async function recordInTransaction(companyId: string, reportId: string, input: WaiverInput, contentType: string, pending: PendingObject | null, userId: string) {
  return prisma.$transaction(async (tx) => {
    const locked = await lockExpenseReport(tx, companyId, reportId, null)
    const report = await tx.expenseReport.findUniqueOrThrow({
      where: { id: reportId },
      select: {
        claimant: { select: { name: true, kind: true, accountCode: true, auxiliaryAccountNumber: true } },
        waivers: { select: { amount: true } },
        entry: {
          select: {
            status: true,
            date: true,
            lines: { where: { credit: { gt: 0 } }, select: { id: true, credit: true, letteringCode: true, auxiliaryAccountNumber: true } },
          },
        },
      },
    })
    if (!report.entry) throw new ConflictError(WAIVER_MESSAGES.notPosted(locked.number))
    if (report.claimant.kind !== 'VOLUNTEER') throw new ConflictError(WAIVER_MESSAGES.notVolunteer)
    if (report.entry.status !== 'validated') throw new ConflictError(WAIVER_MESSAGES.draftEntry)
    const claimantLine = report.entry.lines.find((l) => l.auxiliaryAccountNumber === report.claimant.auxiliaryAccountNumber)
    if (!claimantLine) throw new ConflictError('L’écriture de cette note de frais n’a plus de ligne au compte du bénéficiaire\u00a0: vérifiez-la dans Écritures.')
    if (claimantLine.letteringCode) throw new ConflictError(WAIVER_MESSAGES.lettered(locked.number, claimantLine.letteringCode))

    const totalCents = cents(claimantLine.credit)
    const waivedBefore = report.waivers.reduce((sum, w) => sum + cents(w.amount), 0)
    const remaining = remainingCents({ totalCents, waivedCents: waivedBefore })
    if (input.amountCents > remaining) throw new ValidationError(WAIVER_MESSAGES.tooMuch(input.amountCents, remaining))

    const years = await tx.fiscalYear.findMany({ where: { companyId }, select: GUARDED_FISCAL_YEAR_SELECT, orderBy: { startDate: 'asc' } })
    const fiscalYear = fiscalYearContaining(years, input.date)
    if (!fiscalYear) throw new ValidationError(WAIVER_MESSAGES.noFiscalYear(input.date))
    assertEntryWritableInFiscalYear(fiscalYear, input.date, 'create')
    const entryDay = calendarDayOf(report.entry.date) as string
    if (input.date < entryDay) throw new ValidationError(WAIVER_MESSAGES.beforeEntry(input.date, entryDay))

    const journals = await tx.journal.findMany({ where: { companyId, code: { in: [...EXPENSE_JOURNALS] } }, select: { id: true, code: true } })
    const journal = EXPENSE_JOURNALS.map((code) => journals.find((j) => j.code === code)).find(Boolean)
    if (!journal) throw new ValidationError(WAIVER_MESSAGES.noJournal)

    const { accountCode, kind } = report.claimant
    const claimantAccount = accountCode
      ? (await accountsByCode(tx, companyId, fiscalYear, [accountCode])).get(accountCode)!
      : await accountByRoot(tx, companyId, fiscalYear, DEFAULT_CLAIMANT_ACCOUNT[kind].root, DEFAULT_CLAIMANT_ACCOUNT[kind].label, PURPOSE)
    const giftAccount = await accountByRoot(tx, companyId, fiscalYear, WAIVER_ACCOUNT.root, WAIVER_ACCOUNT.label, PURPOSE)

    const amount = centsToDecimal(input.amountCents)
    const description = `Abandon de frais ${locked.number} ${report.claimant.name}`.slice(0, 250)
    const entry = await createEntryInTx(tx, {
      companyId,
      journalId: journal.id,
      fiscalYearId: fiscalYear.id,
      date: input.date,
      pieceDate: input.date,
      description,
      reference: locked.number,
      status: 'draft',
      lines: [
        { accountId: claimantAccount.id, debit: amount, credit: '0', description, auxiliaryAccountNumber: report.claimant.auxiliaryAccountNumber, auxiliaryAccountLabel: report.claimant.name.slice(0, 100) },
        { accountId: giftAccount.id, debit: '0', credit: amount, description },
      ],
    })
    // The source is set while the entry is a draft: it never changes once validated
    await tx.accountingEntry.update({ where: { id: entry.id }, data: { donationSource: WAIVER_SOURCE } })
    const entryNumber = await validateEntryInTx(tx, entry.id, companyId)

    const file = await declarationFile(tx, companyId, input.declaration, contentType, pending)
    const waiver = await tx.expenseWaiver.create({
      data: { companyId, reportId, amount, date: isoDateToUtc(input.date), entryId: entry.id, declarationFileId: file.id, createdById: userId },
      select: { id: true },
    })
    return {
      view: { id: waiver.id, amountCents: input.amountCents, date: input.date, entryId: entry.id, entryNumber, declarationFileId: file.id },
      number: locked.number,
      usedObject: file.usedObject,
      claimantLineId: claimantLine.id,
      aux: report.claimant.auxiliaryAccountNumber,
      accountId: claimantAccount.id,
      complete: waivedBefore + input.amountCents === totalCents,
    }
  }, TX_OPTIONS)
}

/**
 * Records a waiver of `reportId`: one validated entry (the volunteer's
 * account debited, 75412 credited), the waiver, and the lettering when the
 * waivers now make the whole report.
 */
export async function recordExpenseWaiver(companyId: string, reportId: string, input: WaiverInput, actor: Pick<ExpenseActor, 'userId'>): Promise<RecordWaiverResult> {
  const check = checkReceiptFile(input.declaration)
  if (!check.ok) throw new ValidationError(check.message)
  const sha256 = sha256Hex(input.declaration)

  // The object is written before its row, outside the transaction (a network call never holds the lock), only when the company has no file of this content yet
  let pending: PendingObject | null = null
  let outcome: Awaited<ReturnType<typeof recordInTransaction>> | null = null
  try {
    for (let attempt = 0; attempt < 2 && !outcome; attempt++) {
      if (!pending && (await prisma.receiptFile.count({ where: { companyId, sha256 } })) === 0) pending = await putReceiptObject(companyId, input.declaration, check.contentType, sha256)
      try {
        outcome = await recordInTransaction(companyId, reportId, input, check.contentType, pending, actor.userId)
      } catch (error) {
        if (!(error instanceof NeedsObject)) throw error
      }
    }
  } finally {
    // Not used (the file existed, or the transaction failed): the object goes
    if (pending && !outcome?.usedObject) await discardObject(pending)
  }
  if (!outcome) throw new ConflictError(WAIVER_MESSAGES.fileUnavailable)

  await writeAuditLog('info', `Expense waiver recorded: ${outcome.number}`, {
    action: 'RECORD_EXPENSE_WAIVER',
    companyId,
    metadata: { reportId, waiverId: outcome.view.id, entryId: outcome.view.entryId, amountCents: input.amountCents },
  })
  const lettering = outcome.complete ? await letterWaivedReport(companyId, reportId, outcome) : { code: null, pending: null }
  return { ...outcome.view, letteringCode: lettering.code, letteringPending: lettering.pending }
}

/** Letters the claimant line with every waiver line; a refusal leaves the waiver recorded and the lettering to Lettrage. */
async function letterWaivedReport(companyId: string, reportId: string, waived: { claimantLineId: string; aux: string; accountId: string }): Promise<{ code: string | null; pending: string | null }> {
  const waiverLines = await prisma.entryLine.findMany({
    where: { debit: { gt: 0 }, auxiliaryAccountNumber: waived.aux, accountingEntry: { companyId, expenseWaiver: { reportId } } },
    select: { id: true },
  })
  try {
    const group = await letterLines(companyId, { accountId: waived.accountId, lineIds: [waived.claimantLineId, ...waiverLines.map((l) => l.id)] }, { source: 'expense-waiver' })
    return { code: group.code, pending: null }
  } catch (error) {
    if (error instanceof AccountingError) return { code: null, pending: error.message }
    throw error
  }
}

/** What remains to waive on a report, its waivers, and the warnings (a trip: no official volunteer scale). */
export async function listExpenseWaivers(companyId: string, reportId: string, actor: ExpenseActor): Promise<WaiverList> {
  const report = await prisma.expenseReport.findFirst({
    where: { id: reportId, ...visibleTo(companyId, actor) },
    select: {
      totalInclTax: true,
      lines: { where: { kind: 'MILEAGE' }, select: { id: true }, take: 1 },
      waivers: {
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, amount: true, date: true, entryId: true, declarationFileId: true, entry: { select: { entryNumber: true } } },
      },
    },
  })
  if (!report) throw new NotFoundError(REPORT_NOT_FOUND)
  const waivers = report.waivers.map((w) => ({
    id: w.id,
    amountCents: cents(w.amount),
    date: calendarDayOf(w.date) as string,
    entryId: w.entryId,
    entryNumber: w.entry.entryNumber,
    declarationFileId: w.declarationFileId,
  }))
  return {
    remainingCents: remainingCents({ totalCents: cents(report.totalInclTax), waivedCents: waivers.reduce((sum, w) => sum + w.amountCents, 0) }),
    waivers,
    warnings: report.lines.length > 0 ? [WAIVER_MESSAGES.mileageWarning] : [],
  }
}

const DECLARATION_EXTENSIONS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }

/**
 * The signed declaration of a waiver, for the report's own readers (the
 * report is visible to the actor): its bytes, content type and a file name.
 * 404 for a waiver of another report or of another company.
 */
export async function readWaiverDeclaration(companyId: string, reportId: string, waiverId: string, actor: ExpenseActor) {
  const waiver = await prisma.expenseWaiver.findFirst({
    where: { id: waiverId, reportId, report: visibleTo(companyId, actor) },
    select: { declarationFileId: true, date: true, report: { select: { number: true } } },
  })
  if (!waiver) throw new NotFoundError(REPORT_NOT_FOUND)
  const file = await readReceiptFile(companyId, waiver.declarationFileId)
  const extension = DECLARATION_EXTENSIONS[file.contentType] ?? 'bin'
  return { bytes: file.bytes, contentType: file.contentType, fileName: `declaration-abandon-${waiver.report.number}-${calendarDayOf(waiver.date)}.${extension}` }
}
