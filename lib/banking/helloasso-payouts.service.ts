/**
 * HelloAsso payouts received at the bank. From the cutover date, the payments
 * of HelloAsso are booked one by one on the HelloAsso account (467, "Divers
 * comptes débiteurs et produits à recevoir"), donations on 75411 (ANC
 * 2018-06, art. 320-2). A payout is therefore never one more donation: it
 * settles that claim, debit bank and credit 467100, whatever its amount.
 *
 * Invariants:
 * - a payout is a credit of a bank account other than the HelloAsso one, whose
 *   label names HelloAsso, dated on or after the cutover;
 * - nothing is settled before the connection has read HelloAsso once
 *   (BankAccount.lastSyncedAt of the HelloAsso account): the payout waits,
 *   unreconciled, and the refresh keeps its automatic rules off it;
 * - no rule books a payout, with or without donation source: applying one is
 *   refused (rule-executor.ts) and the reconciliation dialog suggests neither
 *   a rule nor an earlier entry (reconciliation/prefill.ts). Lines typed by
 *   hand are the treasurer's, unless they keep a donation rule
 *   (reconciliation/service.ts);
 * - simple mode never books a payout, whatever is chosen for it: no category
 *   books to 467 (simple/confirm-expense.service.ts);
 * - once payments were read, the cutover outlives a disconnection
 *   (BankAccount.providerData), and so does that refusal.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { ConflictError, handleError, ValidationError } from '@/lib/accounting/errors'
import { journalByCode } from '@/lib/accounting/journal-by-code'
import { resolveBankAccountLedger } from '@/lib/banking/ledger-account'
import { normalizeBankSide } from '@/lib/banking/side'
import { EURO_ACCOUNT_TRANSACTION_WHERE, POSTABLE_TRANSACTION_WHERE } from '@/lib/banking/postable'
import { ensureHelloAssoLedgerAccount } from '@/lib/banking/helloasso-setup.service'
import { cutoverDateIn } from '@/lib/banking/providers/helloasso/config'
import { createEntryAndReconcile, bankAccountMissingMessage, fiscalYearPeriods, MESSAGES } from '@/lib/reconciliation/service'
import { checkEntryDate, fiscalYearForDate, type FiscalYearPeriod } from '@/lib/reconciliation/validation'
import { HELLOASSO_LABEL_KEYWORD } from '@/lib/transactions/default-donation-rules'
import { ApprovedStateChangedError } from '@/lib/approved-state/guard'
import { isoDateToUtc, toIsoDateUtc } from '@/lib/utils/date'
import { toCents } from '@/lib/utils/money'

export interface HelloAssoPayoutsOutcome {
  /** Payouts booked as drafts. */
  booked: number
  /** Payouts left unreconciled, with the reason in French. */
  failures: Array<{ transactionId: string; error: string }>
  /** Payouts waiting for the first read of HelloAsso: no rule books them. */
  waiting: string[]
}

const PAYOUT_FAILED = 'Impossible de comptabiliser ce versement HelloAsso\u00a0: une erreur inattendue est survenue.'

/** Why a rule is refused on a HelloAsso payout. */
export const payoutRuleMessage = (ruleName: string) =>
  `La règle « ${ruleName} » ne s'applique pas à ce versement HelloAsso\u00a0: depuis la date de bascule, il solde le compte HelloAsso (467), ses paiements sont comptabilisés un par un. «\u00a0Synchroniser la banque\u00a0» le comptabilise, une fois les paiements HelloAsso lus.`

/** Why simple mode does not book a HelloAsso payout. */
export const PAYOUT_SIMPLE_MODE_MESSAGE =
  'Ce versement HelloAsso regroupe des paiements que Kledg comptabilise un par un. «\u00a0Synchroniser la banque\u00a0» le comptabilise, une fois les paiements HelloAsso lus.'

/**
 * The cutover date of the company: the one of the connection, else the one its
 * HelloAsso account keeps after a disconnection, when payments were read with
 * it (stored lines, or a successful read without any). Null otherwise, as if
 * HelloAsso had never been connected.
 */
export async function helloAssoCutover(companyId: string): Promise<string | null> {
  const integration = await prisma.integration.findFirst({
    where: { companyId, provider: 'HELLOASSO', type: 'BANKING' },
    select: { config: true },
  })
  const fromConnection = cutoverDateIn(integration?.config)
  if (fromConnection) return fromConnection
  const account = await prisma.bankAccount.findFirst({
    where: {
      bankConnection: { companyId, provider: 'HELLOASSO' },
      OR: [{ transactions: { some: {} } }, { lastSyncedAt: { not: null } }],
    },
    orderBy: { createdAt: 'desc' },
    select: { providerData: true },
  })
  return cutoverDateIn(account?.providerData)
}

/** The credits of HelloAsso received on the bank accounts of the company, at any date. */
export function helloAssoCreditWhere(companyId: string): Prisma.BankTransactionWhereInput {
  return {
    side: 'credit',
    label: { contains: HELLOASSO_LABEL_KEYWORD, mode: 'insensitive' },
    bankAccount: { bankConnection: { companyId, provider: { not: 'HELLOASSO' } } },
  }
}

function payoutWhere(companyId: string, cutover: string): Prisma.BankTransactionWhereInput {
  return { ...helloAssoCreditWhere(companyId), date: { gte: isoDateToUtc(cutover) } }
}

/** Whether a bank transaction of the company is a HelloAsso payout from the cutover on. */
export async function isHelloAssoPayout(companyId: string, { id, side, label }: { id: string; side: string; label: string | null }): Promise<boolean> {
  // Only a credit naming HelloAsso can be one: the other transactions cost no query
  if (normalizeBankSide(side) !== 'credit' || !label?.toLowerCase().includes(HELLOASSO_LABEL_KEYWORD)) return false
  const cutover = await helloAssoCutover(companyId)
  if (!cutover) return false
  return (await prisma.bankTransaction.count({ where: { id, ...payoutWhere(companyId, cutover) } })) > 0
}

/**
 * Whether the company has a HelloAsso connection that never read HelloAsso
 * (creating a connection resets lastSyncedAt, create-integration.service.ts).
 */
async function isAwaitingFirstRead(companyId: string): Promise<boolean> {
  const connected = await prisma.integration.count({ where: { companyId, provider: 'HELLOASSO', type: 'BANKING' } })
  if (connected === 0) return false
  const read = await prisma.bankAccount.count({ where: { bankConnection: { companyId, provider: 'HELLOASSO' }, lastSyncedAt: { not: null } } })
  return read === 0
}

/** The code the HelloAsso bank account is mapped to, null without one. Reads only. */
export async function mappedHelloAssoLedgerCode(companyId: string): Promise<string | null> {
  const account = await prisma.bankAccount.findFirst({
    where: { bankConnection: { companyId, provider: 'HELLOASSO' }, ledgerAccountCode: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { ledgerAccountCode: true },
  })
  return account?.ledgerAccountCode ?? null
}

/** The code of the HelloAsso account to book on: the mapped one, else 467100, created if needed. */
async function helloAssoLedgerCode(companyId: string): Promise<string | null> {
  return (await mappedHelloAssoLedgerCode(companyId)) ?? (await ensureHelloAssoLedgerAccount(companyId))
}

interface Payout {
  id: string
  date: Date
  amount: Prisma.Decimal
  label: string | null
  reference: string | null
  bankAccountId: string
}

async function bookPayout(companyId: string, payout: Payout, context: { journalId: string; periods: FiscalYearPeriod[]; code: string | null }) {
  const day = toIsoDateUtc(payout.date)
  const check = checkEntryDate(context.periods, day)
  if (check.error !== null) throw new ValidationError(check.error)
  const { id: fiscalYearId, year } = check.fiscalYear
  const bank = await resolveBankAccountLedger(companyId, fiscalYearId, payout.bankAccountId)
  if (!bank) throw new ValidationError(bankAccountMissingMessage(year))
  const claim = context.code
    ? await prisma.account.findFirst({ where: { companyId, fiscalYearId, code: context.code }, select: { id: true } })
    : null
  if (!claim) throw new ValidationError(`Le compte HelloAsso (467) n'existe pas dans l'exercice ${year}\u00a0: ajoutez-le au plan comptable.`)

  const amountCents = Math.abs(toCents(payout.amount) ?? 0)
  const description = payout.label || 'Transaction bancaire'
  await createEntryAndReconcile({
    companyId,
    transactionId: payout.id,
    journalId: context.journalId,
    fiscalYearId,
    date: isoDateToUtc(day),
    description,
    reference: payout.reference,
    lines: [
      { accountId: bank.id, debitCents: amountCents, creditCents: 0, description },
      { accountId: claim.id, debitCents: 0, creditCents: amountCents, description },
    ],
  })
}

/**
 * Books the unreconciled HelloAsso payouts of the company, one draft each.
 * Run by the refresh before the rules. A payout that cannot be booked is
 * reported and the others go on.
 */
export async function bookHelloAssoPayouts(companyId: string): Promise<HelloAssoPayoutsOutcome> {
  const outcome: HelloAssoPayoutsOutcome = { booked: 0, failures: [], waiting: [] }
  const cutover = await helloAssoCutover(companyId)
  if (!cutover) return outcome
  const payouts = await prisma.bankTransaction.findMany({
    where: { ...payoutWhere(companyId, cutover), reconciled: false, AND: [POSTABLE_TRANSACTION_WHERE, EURO_ACCOUNT_TRANSACTION_WHERE] },
    select: { id: true, date: true, amount: true, label: true, reference: true, bankAccountId: true },
    orderBy: { date: 'asc' },
  })
  if (payouts.length === 0) return outcome
  if (await isAwaitingFirstRead(companyId)) return { ...outcome, waiting: payouts.map((payout) => payout.id) }

  const journal = await journalByCode(prisma, companyId, 'BQ')
  const context = journal && { journalId: journal.id, periods: await fiscalYearPeriods(companyId), code: await helloAssoLedgerCode(companyId) }
  for (const payout of payouts) {
    // Nothing can be written in a closed year: left in the queue, like the lines the rules no longer reach
    if (context && fiscalYearForDate(context.periods, toIsoDateUtc(payout.date))?.isClosed) continue
    try {
      if (!context) throw new ValidationError('Journal BQ introuvable.')
      await bookPayout(companyId, payout, context)
      outcome.booked++
    } catch (error) {
      if (error instanceof ApprovedStateChangedError) throw error
      // Another run or a user reconciled it meanwhile: nothing left to do
      if (error instanceof ConflictError && error.message === MESSAGES.alreadyReconciled) continue
      logger.error(`HelloAsso payout ${payout.id} not booked:`, error)
      const { message, statusCode } = handleError(error)
      outcome.failures.push({ transactionId: payout.id, error: statusCode >= 500 ? PAYOUT_FAILED : message })
    }
  }
  return outcome
}
