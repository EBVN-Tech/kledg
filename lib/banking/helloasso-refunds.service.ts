/**
 * Payments refunded on HelloAsso: the entry of the refunded line is cancelled
 * by a reversing entry, a draft dated the day of the refund (correction of a
 * validated entry, PCG art. 1031-3). Run by the refresh before the rules.
 *
 * Invariants:
 * - only a full refund of an item is booked (`helloasso.refund`), never a
 *   partial one (helloasso/map.ts);
 * - the original is the line `<paymentId>:<itemId>` of the same account, and
 *   its entry is validated, not reversed yet, of the refunded amount. Else
 *   the refund stays unreconciled: there is nothing to cancel, or not yet;
 * - one entry is reversed once (AccountingEntry.reversalOfId is unique);
 * - nothing but this reversal, or lines the treasurer types in the
 *   reconciliation dialog, books a refund line, total or partial: no rule
 *   (rule-executor.ts) and no simple mode choice (simple/confirm-expense.service.ts).
 */

import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { ConflictError, handleError, ValidationError } from '@/lib/accounting/errors'
import { reverseAllocationsInTx } from '@/lib/analytics/carry-allocations'
import { EURO_ACCOUNT_TRANSACTION_WHERE, POSTABLE_TRANSACTION_WHERE } from '@/lib/banking/postable'
import { PARTIAL_REFUND_OPERATION_TYPE, REFUND_OPERATION_TYPE } from '@/lib/banking/providers/helloasso/map'
import { createEntryAndReconcile, fiscalYearPeriods, MESSAGES } from '@/lib/reconciliation/service'
import { checkEntryDate, fiscalYearForDate, type FiscalYearPeriod } from '@/lib/reconciliation/validation'
import { ApprovedStateChangedError } from '@/lib/approved-state/guard'
import { isoDateToUtc, toIsoDateUtc } from '@/lib/utils/date'
import { toCents } from '@/lib/utils/money'

export interface HelloAssoRefundsOutcome {
  /** Reversing entries created as drafts. */
  booked: number
  /** Refunds that could not be booked, with the reason in French. */
  failures: Array<{ transactionId: string; error: string }>
}

const REFUND_FAILED = 'Impossible de comptabiliser ce remboursement HelloAsso\u00a0: une erreur inattendue est survenue.'

/** Why no rule and no simple mode choice books a refund line. */
export const REFUND_REFUSAL_MESSAGE =
  "Ce remboursement HelloAsso annule l'écriture du paiement\u00a0: «\u00a0Synchroniser la banque\u00a0» le comptabilise une fois cette écriture validée. S'il est partiel ou si le paiement n'est pas dans Kledg, saisissez ses lignes dans le rapprochement."

export function isHelloAssoRefund({ operationType }: { operationType: string | null }): boolean {
  return operationType === REFUND_OPERATION_TYPE || operationType === PARTIAL_REFUND_OPERATION_TYPE
}

/** What the mapper stored on a refund line (helloasso/map.ts). */
const RefundDataSchema = z.object({ paymentId: z.number().int(), itemId: z.number().int() })

const REFUND_SELECT = { id: true, date: true, amount: true, bankAccountId: true, providerData: true } satisfies Prisma.BankTransactionSelect
type Refund = Prisma.BankTransactionGetPayload<{ select: typeof REFUND_SELECT }>

/** The entry a refund cancels, null while there is none to reverse. */
async function entryToReverse(companyId: string, refund: Refund) {
  const data = RefundDataSchema.safeParse(refund.providerData)
  if (!data.success) return null
  const original = await prisma.bankTransaction.findUnique({
    where: {
      bankAccountId_externalTransactionId: {
        bankAccountId: refund.bankAccountId,
        externalTransactionId: `${data.data.paymentId}:${data.data.itemId}`,
      },
    },
    select: { reconciled: true, reconciledWith: true },
  })
  if (!original?.reconciled || !original.reconciledWith) return null
  const entry = await prisma.accountingEntry.findFirst({
    where: { id: original.reconciledWith, companyId, status: 'validated', reversedBy: { is: null } },
    include: { lines: { include: { account: { select: { code: true } } }, orderBy: { createdAt: 'asc' } } },
  })
  if (!entry) return null
  // An entry linked by hand can gather more than this line: reversing it would cancel more than was refunded
  const total = entry.lines.reduce((cents, line) => cents + (toCents(line.debit) ?? 0), 0)
  return total === Math.abs(toCents(refund.amount) ?? 0) ? entry : null
}

/** Creates the reversing draft of a refund; false when there is nothing to reverse. */
async function bookRefund(companyId: string, refund: Refund, periods: FiscalYearPeriod[]): Promise<boolean> {
  const original = await entryToReverse(companyId, refund)
  if (!original) return false

  const day = toIsoDateUtc(refund.date)
  const check = checkEntryDate(periods, day)
  if (check.error !== null) throw new ValidationError(check.error)
  const { id: fiscalYearId, year } = check.fiscalYear

  // By code in the chart of the year of the refund, like a contre-passation (reverseEntry)
  const codes = [...new Set(original.lines.map((line) => line.account.code))]
  const accounts = await prisma.account.findMany({ where: { companyId, fiscalYearId, code: { in: codes } }, select: { id: true, code: true } })
  const byCode = new Map(accounts.map((account) => [account.code, account.id]))
  const missing = codes.filter((code) => !byCode.has(code))
  if (missing.length > 0) {
    throw new ValidationError(`Comptes absents de l'exercice ${year}\u00a0: ${missing.join(', ')}. Créez-les, puis relancez «\u00a0Synchroniser la banque\u00a0».`)
  }
  const accountByOriginal = new Map(original.lines.map((line) => [line.accountId, byCode.get(line.account.code)!]))

  await createEntryAndReconcile({
    companyId,
    transactionId: refund.id,
    journalId: original.journalId,
    fiscalYearId,
    date: isoDateToUtc(day),
    description: `Contre-passation de l'écriture n° ${original.entryNumber}${original.description ? `\u00a0: ${original.description}` : ''}`,
    reference: original.reference ?? `Écriture n° ${original.entryNumber}`,
    reversalOfId: original.id,
    lines: original.lines.map((line) => ({
      accountId: accountByOriginal.get(line.accountId)!,
      debitCents: toCents(line.credit) ?? 0,
      creditCents: toCents(line.debit) ?? 0,
      description: line.description,
      auxiliaryAccountNumber: line.auxiliaryAccountNumber,
      auxiliaryAccountLabel: line.auxiliaryAccountLabel,
    })),
    afterCreate: (db, entryId) => reverseAllocationsInTx(db, original.id, entryId, (id) => accountByOriginal.get(id) ?? id),
  })
  return true
}

/**
 * Books the unreconciled full refunds of the HelloAsso account of the company,
 * one draft each. A refund that cannot be booked is reported and the others go on.
 */
export async function bookHelloAssoRefunds(companyId: string): Promise<HelloAssoRefundsOutcome> {
  const outcome: HelloAssoRefundsOutcome = { booked: 0, failures: [] }
  const refunds = await prisma.bankTransaction.findMany({
    where: {
      bankAccount: { bankConnection: { companyId, provider: 'HELLOASSO' } },
      operationType: REFUND_OPERATION_TYPE,
      reconciled: false,
      AND: [POSTABLE_TRANSACTION_WHERE, EURO_ACCOUNT_TRANSACTION_WHERE],
    },
    select: REFUND_SELECT,
    orderBy: { date: 'asc' },
  })
  if (refunds.length === 0) return outcome

  const periods = await fiscalYearPeriods(companyId)
  for (const refund of refunds) {
    // Nothing can be written in a closed year: left in the queue, like the payouts
    if (fiscalYearForDate(periods, toIsoDateUtc(refund.date))?.isClosed) continue
    try {
      if (await bookRefund(companyId, refund, periods)) outcome.booked++
    } catch (error) {
      if (error instanceof ApprovedStateChangedError) throw error
      // Another run or a user reconciled it meanwhile: nothing left to do
      if (error instanceof ConflictError && error.message === MESSAGES.alreadyReconciled) continue
      logger.error(`HelloAsso refund ${refund.id} not booked:`, error)
      const { message, statusCode } = handleError(error)
      outcome.failures.push({ transactionId: refund.id, error: statusCode >= 500 ? REFUND_FAILED : message })
    }
  }
  return outcome
}
