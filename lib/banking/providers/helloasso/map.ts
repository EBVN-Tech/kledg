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
 * Cutover: a payment HelloAsso paid out before the cutover date gives no
 * payment line, its payout was already booked as a donation. The payout date
 * counts, not the payment date. Its refunds made from the cutover on (day in
 * Paris) still give their lines: HelloAsso may hold them back from a later
 * payout, and no line of theirs exists to cancel, so the treasurer books them.
 *
 * Refunds: each succeeded refund operation gives debit lines on the day it was
 * made. One that covers every item gives one line per item, which cancels that
 * item (helloasso-refunds.service.ts); a smaller one gives one line of the
 * refunded amount, left to the treasurer. A refund is judged on its own amount:
 * a later one never changes the lines of an earlier one, already stored.
 *
 * Every line has an operation type `helloasso.<kind>`, for the assignment
 * rules. No e-mail address is kept.
 */

import { parisDateOnly, parisIsoDay } from '@/lib/utils/date'
import { fromCents } from '@/lib/utils/money'
import type { ProviderTransaction } from '../types'
import { isPaidPayment, REFUND_SUCCEEDED, type HelloAssoPayment } from './client'

interface ItemKind {
  operationType: string
  label: string
}

export const REFUND_OPERATION_TYPE = 'helloasso.refund'
export const PARTIAL_REFUND_OPERATION_TYPE = 'helloasso.partial_refund'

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

/** The Kledg lines of one payment: none unless it was paid. */
export function mapHelloAssoPayment(payment: HelloAssoPayment, accountExternalId: string, cutoverDate: string): ProviderTransaction[] {
  if (!isPaidPayment(payment)) return []
  const paidOutBeforeCutover = !!payment.cashOutDate && parisIsoDay(payment.cashOutDate) < cutoverDate

  const payer = payerName(payment.payer)
  const labelled = (label: string) => (payer ? `${label}\u00a0: ${payer}` : label)
  const orderId = payment.order?.id ?? null
  // A free item of a paid order moves no money: it is no operation
  const items = (payment.items ?? []).filter((item) => item.shareAmount > 0)
  const line = { accountExternalId, state: 'booked', status: null, counterpartyName: payer } as const

  const paid = (paidOutBeforeCutover ? [] : items).map((item): ProviderTransaction => {
    const kind = ITEM_KINDS.get(item.type) ?? OTHER
    return {
      ...line,
      externalId: `${payment.id}:${item.id}`,
      amount: fromCents(item.shareAmount),
      side: 'credit',
      date: parisDateOnly(new Date(payment.date)),
      label: labelled(kind.label),
      operationType: kind.operationType,
      providerData: { paymentId: payment.id, itemId: item.id, orderId },
    }
  })

  const total = items.reduce((cents, item) => cents + item.shareAmount, 0)
  const refunded = (payment.refundOperations ?? []).flatMap((operation): ProviderTransaction[] => {
    const { id: refundOperationId, amount, meta } = operation
    if (operation.status !== REFUND_SUCCEEDED || !amount || !meta?.createdAt) return []
    if (paidOutBeforeCutover && parisIsoDay(meta.createdAt) < cutoverDate) return []
    const debit = { ...line, side: 'debit', date: parisDateOnly(new Date(meta.createdAt)) } as const
    const data = { paymentId: payment.id, orderId, refundOperationId }
    if (amount < total) {
      return [
        {
          ...debit,
          externalId: `refund:${refundOperationId}`,
          amount: fromCents(amount),
          label: labelled('Remboursement partiel'),
          operationType: PARTIAL_REFUND_OPERATION_TYPE,
          providerData: data,
        },
      ]
    }
    return items.map((item) => ({
      ...debit,
      externalId: `refund:${refundOperationId}:${item.id}`,
      amount: fromCents(item.shareAmount),
      label: labelled('Remboursement'),
      operationType: REFUND_OPERATION_TYPE,
      providerData: { ...data, itemId: item.id },
    }))
  })

  return [...paid, ...refunded]
}
