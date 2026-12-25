/**
 * Whether a cutover date counts every HelloAsso payment exactly once, checked
 * before a connection is saved (POST /api/integrations and its verify route).
 * From that date, the payments HelloAsso pays out are booked one by one
 * (helloasso/map.ts, PCG art. 1031-2, donations on 75411, ANC 2018-06, art.
 * 320-2) and every HelloAsso credit of the bank settles them on 467
 * (helloasso-payouts.service.ts). So the date is refused when:
 * - a HelloAsso credit dated on or after it is already booked: its payments
 *   would be counted a second time;
 * - it falls between a payout of HelloAsso and the transfer reaching the bank:
 *   the payments would be left out and the transfer would still settle them.
 *
 * It reads HelloAsso: never call it inside a transaction. A cutover frozen by
 * stored HelloAsso lines was accepted before and is not checked again.
 */

import { ConflictError } from '@/lib/accounting/errors'
import { POSTABLE_TRANSACTION_WHERE } from '@/lib/banking/postable'
import { assertHelloAssoDateAllowed } from '@/lib/banking/helloasso-setup.service'
import { helloAssoCreditWhere } from '@/lib/banking/helloasso-payouts.service'
import type { HelloAssoProvider } from '@/lib/banking/providers/helloasso/provider'
import { prisma } from '@/lib/prisma'
import { addIsoDays, formatIsoDateFr, isoDateToUtc, toIsoDateUtc } from '@/lib/utils/date'

/** How long after a payout its transfer can still reach the bank. */
const TRANSFER_DELAY_DAYS = 10

/**
 * How far back the payouts take their transfer: an older payout must take its
 * own, so that it does not stand for the one of a payout still waiting.
 */
const PAYOUT_WINDOW_DAYS = 20

/** The HelloAsso credits that reached the bank: a declined or pending transfer moved no money. */
const receivedCreditWhere = (companyId: string) => ({ ...helloAssoCreditWhere(companyId), AND: [POSTABLE_TRANSACTION_WHERE] })

async function assertNothingBookedFrom(companyId: string, cutoverDate: string): Promise<void> {
  const latest = await prisma.bankTransaction.findFirst({
    where: { ...receivedCreditWhere(companyId), reconciled: true, date: { gte: isoDateToUtc(cutoverDate) } },
    orderBy: { date: 'desc' },
    select: { date: true },
  })
  if (!latest) return
  const day = formatIsoDateFr(toIsoDateUtc(latest.date))
  throw new ConflictError(`Un virement HelloAsso du ${day} est déjà comptabilisé\u00a0: choisissez une date de bascule après le ${day}.`).withDetails({
    field: 'cutoverDate',
  })
}

/**
 * In date order, each payout takes the first unused credit received from its
 * day to 10 days later, before the cutover. A payout of the last 10 days
 * without one refuses the date; an older one is ignored, its transfer can be
 * missing from Kledg. Amounts are not compared: a payout can keep back a
 * refund.
 */
async function assertPayoutsReceived(companyId: string, payoutDays: string[], cutoverDate: string): Promise<void> {
  if (payoutDays.length === 0) return
  const credits = await prisma.bankTransaction.findMany({
    where: { ...receivedCreditWhere(companyId), date: { gte: isoDateToUtc(payoutDays[0]), lt: isoDateToUtc(cutoverDate) } },
    orderBy: { date: 'asc' },
    select: { date: true },
  })
  const unused = credits.map((credit) => toIsoDateUtc(credit.date))
  const stillExpected = addIsoDays(cutoverDate, -TRANSFER_DELAY_DAYS)
  for (const payoutDay of payoutDays) {
    const latest = addIsoDays(payoutDay, TRANSFER_DELAY_DAYS)
    const received = unused.findIndex((day) => day >= payoutDay && day <= latest)
    if (received >= 0) {
      unused.splice(received, 1)
    } else if (payoutDay >= stillExpected) {
      const day = formatIsoDateFr(payoutDay)
      throw new ConflictError(
        `Le versement HelloAsso du ${day} n'a pas de virement reçu en banque avant le ${formatIsoDateFr(cutoverDate)}\u00a0: choisissez le ${day} comme date de bascule, ou un jour postérieur à la réception du virement.`,
      ).withDetails({ field: 'cutoverDate' })
    }
  }
}

export async function assertHelloAssoCutover(
  companyId: string,
  provider: Pick<HelloAssoProvider, 'payoutsBefore'>,
  cutoverDate: string,
): Promise<void> {
  const { frozen } = await assertHelloAssoDateAllowed(prisma, companyId, cutoverDate)
  if (frozen) return
  await assertNothingBookedFrom(companyId, cutoverDate)
  await assertPayoutsReceived(companyId, await provider.payoutsBefore(cutoverDate, PAYOUT_WINDOW_DAYS), cutoverDate)
}
