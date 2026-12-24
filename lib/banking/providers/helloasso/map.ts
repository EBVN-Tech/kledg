/**
 * HelloAsso payments as the lines of a HelloAsso account in Kledg (pure
 * module): one credit line per payment item, at the share of the payment the
 * item took, on the day of the payment in Paris (PCG art. 1031-2, "jour par
 * jour, opération par opération"). One payment can hold a donation and a
 * membership, booked to different accounts.
 *
 * The voluntary tip to HelloAsso (amountTip) is not the association's money:
 * it is in no item and is never read.
 *
 * Cutover: a payment HelloAsso paid out before the cutover date is left out,
 * its payout was already booked as a donation. The payout date counts, not
 * the payment date.
 *
 * Every line has an operation type `helloasso.<kind>`, for the assignment
 * rules. No e-mail address is kept.
 */

import { parisDateOnly, parisIsoDay } from '@/lib/utils/date'
import { fromCents } from '@/lib/utils/money'
import type { ProviderTransaction } from '../types'
import { isPaidPayment, type HelloAssoPayment } from './client'

interface ItemKind {
  operationType: string
  label: string
}

const DONATION: ItemKind = { operationType: 'helloasso.donation', label: 'Don' }
const OTHER: ItemKind = { operationType: 'helloasso.other', label: 'Paiement' }

/** Kind of an item from its HelloAsso tier type; any type not listed is `other`. */
const ITEM_KINDS: ReadonlyMap<string, ItemKind> = new Map([
  ['Donation', DONATION],
  ['MonthlyDonation', DONATION],
  ['Membership', { operationType: 'helloasso.membership', label: 'Adhésion' }],
  ['Registration', { operationType: 'helloasso.event', label: 'Billetterie' }],
  ['Product', { operationType: 'helloasso.shop', label: 'Boutique' }],
])

function payerName(payer: HelloAssoPayment['payer']): string | undefined {
  return [payer?.firstName, payer?.lastName].map((part) => part?.trim()).filter(Boolean).join(' ') || undefined
}

/** The Kledg lines of one payment: none unless it was paid and not paid out before the cutover. */
export function mapHelloAssoPayment(payment: HelloAssoPayment, accountExternalId: string, cutoverDate: string): ProviderTransaction[] {
  if (!isPaidPayment(payment)) return []
  if (payment.cashOutDate && parisIsoDay(payment.cashOutDate) < cutoverDate) return []

  const payer = payerName(payment.payer)
  // A free item of a paid order moves no money: it is no operation
  return (payment.items ?? [])
    .filter((item) => item.shareAmount > 0)
    .map((item) => {
      const kind = ITEM_KINDS.get(item.type) ?? OTHER
      return {
        externalId: `${payment.id}:${item.id}`,
        accountExternalId,
        amount: fromCents(item.shareAmount),
        side: 'credit',
        date: parisDateOnly(new Date(payment.date)),
        state: 'booked',
        status: null,
        label: payer ? `${kind.label}\u00a0: ${payer}` : kind.label,
        counterpartyName: payer,
        operationType: kind.operationType,
        providerData: { paymentId: payment.id, itemId: item.id, orderId: payment.order?.id ?? null },
      }
    })
}
