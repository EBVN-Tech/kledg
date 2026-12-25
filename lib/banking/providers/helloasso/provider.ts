/**
 * HelloAsso adapter: the payments an association receives, as the lines of
 * one HelloAsso account (one euro account, its organization slug as id, no
 * IBAN). Read only. The balance is what HelloAsso has not paid out yet.
 */

import type { z } from 'zod'
import { ValidationError } from '@/lib/accounting/errors'
import { errorReason } from '@/lib/banking/errors'
import { signedBankCents } from '@/lib/banking/side'
import { addUtcDays, isoDateToUtc, parisIsoDay, todayUtc, toIsoDateUtc, utcDate } from '@/lib/utils/date'
import { fromCents, toCents } from '@/lib/utils/money'
import type { BankProvider, ConnectionHealth, ProviderAccount, ProviderBalance, ProviderTransaction } from '../types'
import { HelloAssoClient, isPaidPayment, type HelloAssoClientOptions } from './client'
import { HelloAssoConfigSchema } from './config'
import { mapHelloAssoPayment } from './map'

/** The day 12 months before `day`: how far back payments still waiting for a payout are looked for. */
export function twelveMonthsBefore(day: Date): Date {
  return utcDate(day.getUTCFullYear() - 1, day.getUTCMonth() + 1, day.getUTCDate())
}

/** How far back the health check reads: it only has to reach HelloAsso. */
const HEALTH_CHECK_DAYS = 90

export class HelloAssoProvider implements BankProvider {
  readonly id = 'HELLOASSO' as const
  readonly kind = 'direct' as const
  private readonly client: HelloAssoClient
  private readonly config: z.infer<typeof HelloAssoConfigSchema>
  private readonly now: () => Date

  constructor(credentials: HelloAssoClientOptions, config: unknown) {
    if (!credentials.clientId || !credentials.clientSecret) {
      throw new ValidationError("Les identifiants HelloAsso sont incomplets\u00a0: saisissez l'identifiant et le secret de l'API.")
    }
    const parsed = HelloAssoConfigSchema.safeParse(config)
    if (!parsed.success) throw new ValidationError("La connexion HelloAsso n'est pas terminée.")
    this.config = parsed.data
    this.client = new HelloAssoClient(credentials)
    this.now = credentials.now ?? (() => new Date())
  }

  /**
   * Payments dated from `since`, or from 12 months ago when that is earlier:
   * HelloAsso filters on the payment date, and a payment can be refunded
   * months after it.
   */
  private listPayments(since?: Date) {
    const window = twelveMonthsBefore(todayUtc(this.now()))
    return this.client.listPayments(this.config.organizationSlug, since && since < window ? since : window)
  }

  async listAccounts(): Promise<ProviderAccount[]> {
    const { organizationSlug, cutoverDate } = this.config
    const waiting = (await this.listPayments())
      .filter((payment) => !payment.cashOutDate)
      .flatMap((payment) => mapHelloAssoPayment(payment, organizationSlug, cutoverDate))
    return [
      {
        externalId: organizationSlug,
        iban: null,
        name: 'HelloAsso',
        currency: 'EUR',
        balance: fromCents(waiting.reduce((cents, line) => cents + signedBankCents(toCents(line.amount) ?? 0, line.side), 0)),
        providerData: { cutoverDate },
      },
    ]
  }

  /**
   * The payouts HelloAsso made in the `days` days before the cutover, as their
   * day in Paris, oldest first. A payout is the payments sharing its id, or
   * its day when HelloAsso gives none.
   */
  async payoutsBefore(cutoverDate: string, days: number): Promise<string[]> {
    const cutover = isoDateToUtc(cutoverDate)
    const from = toIsoDateUtc(addUtcDays(cutover, -days))
    const payouts = new Map<number | string, string>()
    for (const payment of await this.client.listPayments(this.config.organizationSlug, twelveMonthsBefore(cutover))) {
      if (!isPaidPayment(payment) || !payment.cashOutDate) continue
      const day = parisIsoDay(payment.cashOutDate)
      if (day >= from && day < cutoverDate) payouts.set(payment.idCashOut ?? day, day)
    }
    return [...payouts.values()].sort()
  }

  async syncTransactions(accountExternalId: string, since?: Date): Promise<ProviderTransaction[]> {
    const payments = await this.listPayments(since)
    return payments.flatMap((payment) => mapHelloAssoPayment(payment, accountExternalId, this.config.cutoverDate))
  }

  async getBalances(): Promise<ProviderBalance[]> {
    return (await this.listAccounts()).map((account) => ({
      accountExternalId: account.externalId,
      current: account.balance,
      available: null,
      currency: account.currency,
    }))
  }

  async getConnectionHealth(): Promise<ConnectionHealth> {
    try {
      await this.client.listPayments(this.config.organizationSlug, addUtcDays(todayUtc(this.now()), -HEALTH_CHECK_DAYS))
      return { lastSyncAt: null, consentExpiresAt: null, error: null }
    } catch (error) {
      return { lastSyncAt: null, consentExpiresAt: null, error: errorReason(error) }
    }
  }
}
