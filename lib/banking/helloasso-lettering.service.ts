/**
 * HelloAsso payouts matched with the payments they contain, and lettered with
 * them on the HelloAsso account (467). Run by the refresh, after the rules.
 *
 * Invariants:
 * - a group is lettered in full or not at all, between validated entries of one
 *   fiscal year (docs/lettrage-et-tiers.md; FEC EcritureLet and DateLet, LPF
 *   art. A47 A-1). A difference is reported, never written off;
 * - the group of a payout: the 467 lines of the entries of the payments its
 *   export credits and of the refunds it debits, plus the one of its transfer.
 *   Each payment and refund is booked for the amount the export gives it;
 * - the transfer is the only HelloAsso bank credit of the same amount dated
 *   from the payout day to 10 days later. Two credits for a payout, or two
 *   payouts whose only credit is the same, are never chosen between;
 * - a payment refunded before any payout is lettered with its reversal alone;
 * - a payout is `lettered` when one code holds its group and a transfer (a
 *   code pairing its payments with their reversals leaves the transfer open),
 *   or, once Kledg lettered it, while that transfer still shares its code with
 *   a line of the group, whatever was booked since (keptTransfer);
 * - a payout over two fiscal years is lettered by hand: it is `lettered` when
 *   one code holds a single transfer and the group lines of its year, the
 *   opening entry carrying the others (handLettered). Kledg writes nothing. A
 *   payout that may own such a transfer, lettered or not this way, keeps every
 *   other one in doubt;
 * - `waiting_transfer` gives way to `cross_year` when a credit of the amount of
 *   the payout, in its window, is lettered in a later year than its group and
 *   is not clearly another payout's transfer: one opening line may carry it
 *   with another payout under one code (mayBeLetteredByHand);
 * - letteredAt is written with the code, in one transaction: Kledg letters a
 *   payout once, whatever is unlettered afterwards;
 * - statuses are computed when read, and reading writes nothing.
 */

import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { ConflictError } from '@/lib/accounting/errors'
import { isDayWithin } from '@/lib/accounting/entry-date'
import { GUARDED_FISCAL_YEAR_SELECT, isFiscalYearClosed } from '@/lib/accounting/entry-guards'
import { ApprovedStateChangedError } from '@/lib/approved-state/guard'
import { openCredentials } from '@/lib/banking/credentials'
import { helloAssoCreditWhere, mappedHelloAssoLedgerCode } from '@/lib/banking/helloasso-payouts.service'
import { EURO_ACCOUNT_TRANSACTION_WHERE, POSTABLE_TRANSACTION_WHERE } from '@/lib/banking/postable'
import { createBankProvider } from '@/lib/banking/providers'
import { HelloAssoConfigSchema } from '@/lib/banking/providers/helloasso/config'
import { HelloAssoProvider } from '@/lib/banking/providers/helloasso/provider'
import { normalizeBankSide } from '@/lib/banking/side'
import { bankSyncPause } from '@/lib/banking/sync-pause'
import { getEncryptionKey } from '@/lib/crypto/encryption-key'
import { letterLines } from '@/lib/lettering/lettering.service'
import { addUtcDays, isoDateToUtc, toIsoDateUtc } from '@/lib/utils/date'
import { centsToDecimal, fromCents, toCents } from '@/lib/utils/money'

/** How long after a payout its transfer can still reach the bank. */
const TRANSFER_DELAY_DAYS = 10

/** Payouts returned by one request at most, newest first. */
const MAX_LISTED = 100

/** `waiting_validation` also covers a validated group the next refresh will letter. */
export type HelloAssoPayoutStatus = 'lettered' | 'waiting_transfer' | 'waiting_validation' | 'cross_year' | 'to_check'

export interface HelloAssoPayoutSummary {
  id: string
  /** HelloAsso's cashOutId. */
  externalId: string
  /** yyyy-mm-dd */
  paidOn: string
  status: HelloAssoPayoutStatus
  /** Euros: what HelloAsso paid out, what the entries of its payments hold, what reached the bank. */
  expected: number
  booked: number
  received: number | null
}

/** HelloAssoPayout.lines, as stored from the export. */
const RowsSchema = z.array(z.object({ paymentId: z.number().int().nullable(), credit: z.number(), debit: z.number() }))

/** What the mapper stored on a HelloAsso line (providers/helloasso/map.ts). */
const PaymentDataSchema = z.object({ paymentId: z.number().int() })

const cents = (value: number | { toString(): string }) => toCents(value) ?? 0

/** A line of the HelloAsso account in an entry. */
interface ClaimLine {
  id: string
  accountId: string
  fiscalYearId: string
  /** First and last day (yyyy-mm-dd) of that fiscal year, null without one. */
  fiscalYear: { start: string; end: string } | null
  closedYear: boolean
  validated: boolean
  /** Lettering code with its account, null when not lettered. */
  lettering: string | null
  /** Debit minus credit. */
  cents: number
}

const netCents = (lines: ClaimLine[]) => lines.reduce((total, line) => total + line.cents, 0)

/** The lettering all these lines share, null when one has none or another. */
function commonLettering(lines: ClaimLine[]): string | null {
  const first = lines[0]?.lettering ?? null
  return first && lines.every((line) => line.lettering === first) ? first : null
}

/** Whether one of these lines is of a fiscal year before the one of `line`. */
const followsAYearOf = (line: ClaimLine, lines: ClaimLine[]) =>
  lines.some((earlier) => earlier.fiscalYear && line.fiscalYear && earlier.fiscalYear.end < line.fiscalYear.start)

/** The lines of the HelloAsso account of each entry. */
async function claimLinesByEntry(companyId: string, entryIds: Array<string | null>, code: string): Promise<Map<string, ClaimLine[]>> {
  const rows = await prisma.entryLine.findMany({
    where: { accountingEntryId: { in: entryIds.filter((id): id is string => id !== null) }, accountingEntry: { companyId }, account: { code } },
    select: {
      id: true,
      accountId: true,
      accountFiscalYearId: true,
      debit: true,
      credit: true,
      letteringCode: true,
      accountingEntry: { select: { id: true, status: true } },
      account: { select: { fiscalYear: { select: GUARDED_FISCAL_YEAR_SELECT } } },
    },
  })
  const byEntry = new Map<string, ClaimLine[]>()
  for (const row of rows) {
    const { fiscalYear } = row.account
    const line: ClaimLine = {
      id: row.id,
      accountId: row.accountId,
      fiscalYearId: row.accountFiscalYearId,
      fiscalYear: fiscalYear && { start: toIsoDateUtc(fiscalYear.startDate), end: toIsoDateUtc(fiscalYear.endDate) },
      closedYear: !!fiscalYear && isFiscalYearClosed(fiscalYear),
      validated: row.accountingEntry.status === 'validated',
      lettering: row.letteringCode ? `${row.accountId}:${row.letteringCode}` : null,
      cents: cents(row.debit) - cents(row.credit),
    }
    byEntry.set(row.accountingEntry.id, [...(byEntry.get(row.accountingEntry.id) ?? []), line])
  }
  return byEntry
}

/** What Kledg holds of a payment: the lines read on the HelloAsso account and the entry lines booking them. */
interface PaymentBooks {
  paidCents: number
  refundedCents: number
  /** By line id: two items of a payment can share one entry. */
  paid: Map<string, ClaimLine>
  refunded: Map<string, ClaimLine>
}

const paymentKey = (bankAccountId: string, paymentId: number) => `${bankAccountId}:${paymentId}`

async function paymentBooks(companyId: string, bankAccountIds: string[], code: string): Promise<Map<string, PaymentBooks>> {
  const transactions = await prisma.bankTransaction.findMany({
    where: { bankAccountId: { in: bankAccountIds }, bankAccount: { bankConnection: { companyId } } },
    select: { bankAccountId: true, side: true, amount: true, providerData: true, reconciled: true, reconciledWith: true },
  })
  const entries = await claimLinesByEntry(companyId, transactions.map((t) => (t.reconciled ? t.reconciledWith : null)), code)
  const books = new Map<string, PaymentBooks>()
  for (const transaction of transactions) {
    const data = PaymentDataSchema.safeParse(transaction.providerData)
    if (!data.success) continue
    const key = paymentKey(transaction.bankAccountId, data.data.paymentId)
    const payment = books.get(key) ?? { paidCents: 0, refundedCents: 0, paid: new Map(), refunded: new Map() }
    books.set(key, payment)
    const isCredit = normalizeBankSide(transaction.side) === 'credit'
    if (isCredit) payment.paidCents += Math.abs(cents(transaction.amount))
    else payment.refundedCents += Math.abs(cents(transaction.amount))
    const lines = transaction.reconciled ? entries.get(transaction.reconciledWith ?? '') : undefined
    for (const line of lines ?? []) (isCredit ? payment.paid : payment.refunded).set(line.id, line)
  }
  return books
}

interface Totals {
  paidCents: number
  refundedCents: number
}

/** What an export credits and debits, payment by payment (null: a row of no payment). */
function totalsOf(rows: z.infer<typeof RowsSchema>): Map<number | null, Totals> {
  const totals = new Map<number | null, Totals>()
  for (const row of rows) {
    const total = totals.get(row.paymentId) ?? { paidCents: 0, refundedCents: 0 }
    totals.set(row.paymentId, { paidCents: total.paidCents + cents(row.credit), refundedCents: total.refundedCents + cents(row.debit) })
  }
  return totals
}

interface Group {
  /** The entry lines to letter. */
  lines: ClaimLine[]
  bookedCents: number
  /** Every payment and refund is booked for its amount. */
  complete: boolean
}

/**
 * The entry lines of the payments an export credits and of the refunds it
 * debits. A payment already lettered with its reversal alone is settled apart
 * and adds no line.
 */
function groupOf(totals: Map<number | null, Totals>, bookOf: (paymentId: number) => PaymentBooks | undefined): Group {
  const group: Group = { lines: [], bookedCents: 0, complete: true }
  for (const [paymentId, total] of totals) {
    const payment = paymentId === null ? undefined : bookOf(paymentId)
    const paid = total.paidCents ? [...(payment?.paid.values() ?? [])] : []
    const refunded = total.refundedCents ? [...(payment?.refunded.values() ?? [])] : []
    const paidCents = netCents(paid)
    const refundedCents = -netCents(refunded)
    group.complete &&= paidCents === total.paidCents && refundedCents === total.refundedCents
    group.bookedCents += paidCents - refundedCents
    const lines = [...paid, ...refunded]
    const settledApart = paid.length > 0 && refunded.length > 0 && paidCents === refundedCents && commonLettering(lines) !== null
    if (!settledApart) group.lines.push(...lines)
  }
  return group
}

/** A HelloAsso bank credit, with the line of the HelloAsso account of its entry. */
interface Credit {
  id: string
  day: string
  cents: number
  reconciled: boolean
  lines: ClaimLine[]
  /** Another credit is lettered under the same code. */
  sharesCode: boolean
}

async function helloAssoCredits(companyId: string, from: Date, code: string): Promise<Credit[]> {
  const transactions = await prisma.bankTransaction.findMany({
    where: { ...helloAssoCreditWhere(companyId), date: { gte: from }, AND: [POSTABLE_TRANSACTION_WHERE, EURO_ACCOUNT_TRANSACTION_WHERE] },
    select: { id: true, date: true, amount: true, reconciled: true, reconciledWith: true },
  })
  const entries = await claimLinesByEntry(companyId, transactions.map((t) => (t.reconciled ? t.reconciledWith : null)), code)
  const credits = transactions.map((transaction) => ({
    id: transaction.id,
    day: toIsoDateUtc(transaction.date),
    cents: Math.abs(cents(transaction.amount)),
    reconciled: transaction.reconciled,
    lines: (transaction.reconciled && entries.get(transaction.reconciledWith ?? '')) || [],
  }))
  const codes = credits.map((credit) => commonLettering(credit.lines))
  return credits.map((credit, index) => ({
    ...credit,
    sharesCode: codes[index] !== null && codes.indexOf(codes[index]) !== codes.lastIndexOf(codes[index]),
  }))
}

interface Payout {
  id: string
  externalId: string
  paidOn: string
  cents: number
  /** The credit Kledg lettered it with (bankTransactionId), null before. */
  storedTransfer: Credit | null
  letteredAt: Date | null
  group: Group
  /** The transfer whose code holds the whole group, whatever its date, null without one. */
  carrier: Credit | null
  /** Credits dated in the transfer window, not taken by another payout. */
  arrived: Credit[]
  /** Credits dated in the transfer window, not taken by another payout nor lettered apart from this one. */
  inWindow: Credit[]
  /** Those of the amount of the payout. */
  candidates: Credit[]
  /** The credits lettered by hand over two fiscal years that may be its transfer (handLettered). */
  claimed: Credit[]
  /** Those that carry it: what Kledg holds of it is enough to read it as lettered. */
  carried: Credit[]
}

/** Every payout of the company with what may settle it, newest first. */
async function loadPayouts(companyId: string): Promise<Payout[]> {
  const stored = await prisma.helloAssoPayout.findMany({
    where: { bankAccount: { bankConnection: { companyId } } },
    orderBy: [{ paidOn: 'desc' }, { externalId: 'desc' }],
  })
  if (stored.length === 0) return []
  // Without a mapped account no line is found: nothing can be lettered
  const code = (await mappedHelloAssoLedgerCode(companyId)) ?? ''
  const books = await paymentBooks(companyId, [...new Set(stored.map((payout) => payout.bankAccountId))], code)
  const credits = await helloAssoCredits(companyId, stored[stored.length - 1].paidOn, code)
  const taken = new Set(stored.map((payout) => payout.bankTransactionId))

  const payouts = stored.map((payout) => {
    const paidOn = toIsoDateUtc(payout.paidOn)
    const latest = toIsoDateUtc(addUtcDays(payout.paidOn, TRANSFER_DELAY_DAYS))
    const group = groupOf(totalsOf(RowsSchema.parse(payout.lines)), (id) => books.get(paymentKey(payout.bankAccountId, id)))
    const own = commonLettering(group.lines)
    const arrived = credits.filter(
      (credit) =>
        credit.day >= paidOn &&
        credit.day <= latest &&
        (payout.bankTransactionId ? credit.id === payout.bankTransactionId : !taken.has(credit.id)),
    )
    const inWindow = arrived.filter((credit) => credit.lines.every((line) => line.lettering === null || line.lettering === own))
    const amount = cents(payout.amount)
    const carriers = own ? credits.filter((credit) => credit.lines.some((line) => line.lettering === own)) : []
    return {
      id: payout.id,
      externalId: payout.externalId,
      paidOn,
      cents: amount,
      storedTransfer: credits.find((credit) => credit.id === payout.bankTransactionId) ?? null,
      letteredAt: payout.letteredAt,
      group,
      carrier: carriers.find((credit) => credit.cents === amount) ?? carriers[0] ?? null,
      arrived,
      inWindow,
      candidates: inWindow.filter((credit) => credit.cents === amount),
    }
  })
  return payouts.map((payout) => ({ ...payout, ...handLettered(payout, payouts) }))
}

/** Lettered already: by Kledg, or one code holds its whole group and a transfer. */
const isLettered = (payout: Pick<Payout, 'letteredAt' | 'carrier'>) => payout.letteredAt !== null || payout.carrier !== null

/**
 * The credits lettered by hand over two fiscal years, for one payout. No group
 * spans two years: the opening entry of the new one carries the lines of the
 * earlier one, which stay unlettered (docs/lettrage-et-tiers.md). So the code of
 * the transfer carries the payout once it holds every group line of its own
 * year, whichever entry carries the others. It stays a possible owner while some
 * of those lines are still open, and an incomplete group cannot be ruled out: any
 * such credit of its amount may be its transfer.
 */
function handLettered(
  payout: Pick<Payout, 'group' | 'cents' | 'arrived' | 'candidates' | 'letteredAt' | 'carrier'>,
  payouts: Array<Pick<Payout, 'group'>>,
): Pick<Payout, 'claimed' | 'carried'> {
  const { group, candidates } = payout
  if (isLettered(payout)) return { claimed: [], carried: [] }
  const otherCodes = new Set(
    payouts.filter((other) => other.group !== group).flatMap((other) => other.group.lines.map((line) => line.lettering)),
  )
  const claimed = payout.arrived.filter((credit) => {
    const code = commonLettering(credit.lines)
    if (credit.cents !== payout.cents || !code || otherCodes.has(code)) return false
    if (!group.complete) return true
    // A code means a line, and the lines of one entry are of one fiscal year
    const [creditLine] = credit.lines
    return (
      followsAYearOf(creditLine, group.lines) &&
      // A line of its year still open may join the code later; one under another code belongs to another transfer
      group.lines.every((line) => line.fiscalYearId !== creditLine.fiscalYearId || line.lettering === null || line.lettering === code)
    )
  })
  // A credit still open in the one year of the group can be lettered with it as usual
  const fitsOneYear = (credit: Credit) =>
    group.lines.every((line) => line.fiscalYear && isDayWithin(credit.day, line.fiscalYear.start, line.fiscalYear.end))
  const holdsItsYear = (credit: Credit) =>
    group.lines.every((line) => line.fiscalYearId !== credit.lines[0].fiscalYearId || line.lettering === commonLettering(credit.lines))
  return { claimed, carried: group.complete && !candidates.some(fitsOneYear) ? claimed.filter(holdsItsYear) : [] }
}

/** The transfer that carries a payout: never chosen between two credits, nor between two payouts that may own it. */
function carriedBy(payout: Payout, payouts: Payout[]): Credit | null {
  const [credit, second] = payout.carried
  if (!credit || second || payouts.some((other) => other !== payout && other.claimed.includes(credit))) return null
  return credit
}

interface Assessment {
  /** `ready`: the group can be lettered now. */
  status: HelloAssoPayoutStatus | 'ready'
  transfer: Credit | null
}

/** Has its transfer: it no longer competes for another credit. */
const isSettled = (payout: Payout, payouts: Payout[]) => isLettered(payout) || carriedBy(payout, payouts) !== null

/** The credits in the window of a payout that have the amount of no payout: HelloAsso may have sent another amount. */
const unexplainedCredits = (payout: Payout, payouts: Payout[]) =>
  payout.inWindow.filter((credit) => !payouts.some((other) => other.candidates.includes(credit)))

/**
 * The transfer Kledg lettered the payout with, while a line of the group still
 * shares its code. The whole group was lettered and a code is removed as a
 * whole, so a line booked since (a second partial refund) changes nothing.
 */
function keptTransfer({ storedTransfer, group }: Payout): Credit | null {
  const codes = new Set(group.lines.map((line) => line.lettering))
  return storedTransfer?.lines.some((line) => line.lettering && codes.has(line.lettering)) ? storedTransfer : null
}

function assess(payout: Payout, payouts: Payout[]): Assessment {
  const { group, candidates, carrier } = payout
  const settledBy = carrier ?? keptTransfer(payout)
  if (settledBy) return { status: 'lettered', transfer: settledBy }
  if (payout.carried.length > 0) {
    const byHand = carriedBy(payout, payouts)
    return { status: byHand ? 'lettered' : 'to_check', transfer: byHand }
  }
  // Never chosen between two credits, nor between two payouts that could only take the same one
  const contested = payouts.some(
    (other) => other !== payout && !isSettled(other, payouts) && other.candidates.length === 1 && other.candidates[0] === candidates[0],
  )
  const transfer = candidates.length === 1 && !contested ? candidates[0] : null
  const found = (status: Assessment['status']): Assessment => ({ status, transfer })

  if (payout.letteredAt || !group.complete || group.lines.some((line) => line.lettering)) return found('to_check')
  const lines = [...group.lines, ...(transfer?.lines ?? [])]
  if (new Set(lines.map((line) => line.fiscalYearId)).size > 1) return found('cross_year')
  if (candidates.length === 0) {
    if (unexplainedCredits(payout, payouts).length > 0) return found('to_check')
    return found(mayBeLetteredByHand(payout, payouts) ? 'cross_year' : 'waiting_transfer')
  }
  if (!transfer) return found('to_check')
  if (!transfer.reconciled) return found('waiting_validation')
  // Booked elsewhere than the HelloAsso account, or a year closed with the group left open
  if (-netCents(transfer.lines) !== payout.cents || lines.some((line) => line.closedYear)) return found('to_check')
  return found(lines.every((line) => line.validated) ? 'ready' : 'waiting_validation')
}

/**
 * Whether a credit of the amount of the payout, in its window, is lettered in a
 * fiscal year after a line of its group: the opening entry may carry it, with
 * another payout under one code. A credit another payout reads as its transfer,
 * the only one under its code, is not this one's.
 */
function mayBeLetteredByHand(payout: Payout, payouts: Payout[]): boolean {
  const isAnothers = (credit: Credit) =>
    !credit.sharesCode && payouts.some((other) => other !== payout && (other.carrier ?? carriedBy(other, payouts)) === credit)
  return payout.arrived.some(
    (credit) =>
      credit.cents === payout.cents &&
      credit.lines.some((line) => line.lettering && followsAYearOf(line, payout.group.lines)) &&
      !isAnothers(credit),
  )
}

/** What reached the bank: the transfer, else the only credit of another amount, null when in doubt. */
function receivedCents(payout: Payout, transfer: Credit | null, payouts: Payout[]): number | null {
  if (transfer) return transfer.cents
  const unexplained = payout.candidates.length === 0 && payout.carried.length === 0 ? unexplainedCredits(payout, payouts) : []
  return unexplained.length === 1 ? unexplained[0].cents : null
}

/** The HelloAsso payouts of the company and where each stands, newest first. */
export async function listHelloAssoPayouts(companyId: string): Promise<{ payouts: HelloAssoPayoutSummary[] }> {
  const payouts = await loadPayouts(companyId)
  return {
    payouts: payouts.slice(0, MAX_LISTED).map((payout) => {
      const { status, transfer } = assess(payout, payouts)
      const received = receivedCents(payout, transfer, payouts)
      return {
        id: payout.id,
        externalId: payout.externalId,
        paidOn: payout.paidOn,
        status: status === 'ready' ? 'waiting_validation' : status,
        expected: fromCents(payout.cents),
        booked: fromCents(payout.group.bookedCents),
        received: received === null ? null : fromCents(received),
      }
    }),
  }
}

/**
 * Reads the payouts and the refunded payments of HelloAsso, and stores the
 * payouts not known yet, from the cutover on, with the rows of their export.
 * Null without an active connection, or while the sync is paused.
 */
async function readHelloAsso(companyId: string): Promise<{ bankAccountId: string; refundedUnpaidIds: number[] } | null> {
  const integration = await prisma.integration.findFirst({ where: { companyId, provider: 'HELLOASSO', type: 'BANKING', status: 'active' } })
  if (!integration || (await bankSyncPause(companyId))) return null
  const encryptionKey = getEncryptionKey()
  if (!encryptionKey) throw new Error('Encryption key not configured')
  const config = HelloAssoConfigSchema.parse(integration.config)
  const account = await prisma.bankAccount.findFirst({
    where: { externalAccountId: config.organizationSlug, bankConnection: { companyId, provider: 'HELLOASSO' } },
    select: { id: true },
  })
  if (!account) return null
  const credentials = openCredentials(integration.provider, integration.credentials, integration.credentialsEncrypted, encryptionKey, companyId)
  const provider = createBankProvider(integration.provider, credentials, { config: integration.config })
  if (!(provider instanceof HelloAssoProvider)) return null

  const { payouts, refundedUnpaidIds } = await provider.readPayouts()
  const known = await prisma.helloAssoPayout.findMany({ where: { bankAccountId: account.id }, select: { externalId: true } })
  const stored = new Set(known.map((payout) => payout.externalId))
  for (const payout of payouts) {
    if (payout.paidOn < config.cutoverDate || stored.has(payout.externalId)) continue
    try {
      const rows = await provider.payoutRows(payout.externalId)
      const amount = rows.reduce((total, row) => total + cents(row.credit) - cents(row.debit), 0)
      await prisma.helloAssoPayout.createMany({
        data: [{ bankAccountId: account.id, externalId: payout.externalId, paidOn: isoDateToUtc(payout.paidOn), amount: centsToDecimal(amount), lines: rows }],
        // Another refresh stored it meanwhile
        skipDuplicates: true,
      })
    } catch (error) {
      // Read again at the next refresh
      logger.error(`HelloAsso payout ${payout.externalId} of company ${companyId} not read:`, error)
    }
  }
  return { bankAccountId: account.id, refundedUnpaidIds }
}

/** Letters the lines of one group; a refusal (someone lettered them meanwhile) leaves it for the next refresh. */
async function letter(companyId: string, lines: ClaimLine[], inTx?: (tx: Prisma.TransactionClient) => Promise<void>) {
  try {
    await letterLines(companyId, { accountId: lines[0].accountId, lineIds: lines.map((line) => line.id) }, { source: 'helloasso', inTx })
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`HelloAsso lettering failed for company ${companyId}:`, error)
  }
}

async function letterPayouts(companyId: string) {
  const payouts = await loadPayouts(companyId)
  for (const payout of payouts) {
    const { status, transfer } = assess(payout, payouts)
    if (status !== 'ready' || !transfer) continue
    await letter(companyId, [...payout.group.lines, ...transfer.lines], async (tx) => {
      const claimed = await tx.helloAssoPayout.updateMany({
        where: { id: payout.id, letteredAt: null },
        data: { letteredAt: new Date(), bankTransactionId: transfer.id },
      })
      // Another refresh lettered it meanwhile: the whole lettering is rolled back
      if (claimed.count === 0) throw new ConflictError('Ce versement HelloAsso vient d’être lettré.')
    })
  }
}

/** Letters each payment refunded in full before any payout with its reversal alone. */
async function letterRefundedUnpaid(companyId: string, bankAccountId: string, paymentIds: number[]) {
  if (paymentIds.length === 0) return
  const code = await mappedHelloAssoLedgerCode(companyId)
  if (!code) return
  const books = await paymentBooks(companyId, [bankAccountId], code)
  const stored = await prisma.helloAssoPayout.findMany({ where: { bankAccountId }, select: { lines: true } })
  const paidOut = new Set(stored.flatMap((payout) => RowsSchema.parse(payout.lines).map((row) => row.paymentId)))
  for (const paymentId of paymentIds) {
    const payment = books.get(paymentKey(bankAccountId, paymentId))
    if (paidOut.has(paymentId) || !payment || payment.paidCents !== payment.refundedCents) continue
    const { lines, complete } = groupOf(new Map([[paymentId, payment]]), () => payment)
    const open = lines.every((line) => line.validated && !line.lettering && !line.closedYear)
    const oneYear = new Set(lines.map((line) => line.fiscalYearId)).size === 1
    if (complete && open && oneYear) await letter(companyId, lines)
  }
}

/**
 * Reads the new payouts of HelloAsso, then letters every payout that can be and
 * every payment refunded before any payout. When HelloAsso cannot be read, the
 * payouts already stored are still lettered.
 */
export async function settleHelloAssoPayouts(companyId: string): Promise<void> {
  let read: Awaited<ReturnType<typeof readHelloAsso>> = null
  try {
    read = await readHelloAsso(companyId)
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`HelloAsso payouts not read for company ${companyId}:`, error)
  }
  await letterPayouts(companyId)
  if (read) await letterRefundedUnpaid(companyId, read.bankAccountId, read.refundedUnpaidIds)
}
