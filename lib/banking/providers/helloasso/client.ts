/**
 * HelloAsso API client, read only, with the API client id and secret the
 * association creates in its HelloAsso account.
 *
 * - Token: POST /oauth2/token, client credentials grant, a form body; the
 *   access token lives 30 minutes
 *   (https://dev.helloasso.com/docs/getting-started). Cached on the client
 *   and renewed one minute before expiry.
 * - Payments: GET /v5/organizations/{slug}/payments
 *   (https://dev.helloasso.com/reference/get_organizations-organizationslug-payments),
 *   amounts in cents. Cursor pagination with continuationToken: the last
 *   page is an empty one, which may still carry a token
 *   (https://dev.helloasso.com/docs/pagination).
 * - Export of a payout: GET /v5/organizations/{slug}/cash-out/{id}/export
 *   (https://dev.helloasso.com/reference/get_organizations-organizationslug-cash-out-cashoutid-export),
 *   one row per operation, `credit` and `debit` in euros.
 * - States: https://dev.helloasso.com/docs/etats-des-paiements
 * - Base URL: HELLOASSO_API_URL (default https://api.helloasso.com), so the
 *   HelloAsso sandbox can be used.
 */

import { z } from 'zod'
import { ExternalServiceError } from '@/lib/accounting/errors'
import { providerError } from '@/lib/banking/errors'
import { bankFetch } from '@/lib/banking/http'
import { parseProviderResponse } from '@/lib/banking/provider-response'
import { calendarDayOf } from '@/lib/utils/date'

const HELLOASSO_API_URL = 'https://api.helloasso.com'

/** States of a payment that took the payer's money, refunded or contested since or not. */
const PAID_STATES: ReadonlySet<string> = new Set(['Authorized', 'Refunding', 'Refunded', 'Contested'])

export const isPaidPayment = (payment: { state: string }): boolean => PAID_STATES.has(payment.state)

const PAGE_SIZE = 100
/** Beyond this, the read stops with an error rather than a truncated history. */
const MAX_PAGES = 1000

const TokenSchema = z.looseObject({ access_token: z.string().min(1), expires_in: z.number().positive() })

const DateSchema = z.string().refine((value) => calendarDayOf(value) !== null, 'not a date')

/** OperationState of a refund that gave the money back. */
export const REFUND_SUCCEEDED = 'Processed'

/** `amount` excludes the tip and the insurance (RefundOperationLightModel). */
const RefundOperationSchema = z
  .looseObject({
    id: z.number().int(),
    status: z.string(),
    amount: z.number().int().min(0).nullish(),
    meta: z.looseObject({ createdAt: DateSchema.nullish() }).nullish(),
  })
  // Without its amount or date, a refund that happened would silently give no line
  .refine((operation) => operation.status !== REFUND_SUCCEEDED || (operation.amount != null && !!operation.meta?.createdAt), {
    message: 'succeeded refund without its amount or date',
  })

const PaymentSchema = z
  .looseObject({
    id: z.number().int(),
    state: z.string(),
    date: DateSchema,
    cashOutDate: DateSchema.nullish(),
    /** The payout the payment is part of. */
    idCashOut: z.number().int().nullish(),
    items: z.array(z.looseObject({ id: z.number().int(), type: z.string(), shareAmount: z.number().int().min(0) })).nullish(),
    payer: z.looseObject({ firstName: z.string().nullish(), lastName: z.string().nullish() }).nullish(),
    order: z.looseObject({ id: z.number().int() }).nullish(),
    refundOperations: z.array(RefundOperationSchema).nullish(),
  })
  // Without its items, a paid payment would silently give no line
  .refine((payment) => !isPaidPayment(payment) || (payment.items?.length ?? 0) > 0, { message: 'paid payment without items', path: ['items'] })

const PaymentsPageSchema = z.looseObject({
  data: z.array(PaymentSchema),
  pagination: z.looseObject({ continuationToken: z.string().nullish() }),
})

export type HelloAssoPayment = z.infer<typeof PaymentSchema>

/** An amount of an export row, in euros: its column says whether it is a credit or a debit. */
const ExportAmountSchema = z
  .number()
  .nullish()
  .transform((amount) => Math.abs(amount ?? 0))

// An export without a row is not ready: it is read again rather than stored empty.
// Only what matching needs is kept, never the payer.
const CashOutExportSchema = z
  .array(z.object({ paymentId: z.number().int().nullish().transform((id) => id ?? null), credit: ExportAmountSchema, debit: ExportAmountSchema }))
  .min(1)

export type HelloAssoExportRow = z.output<typeof CashOutExportSchema>[number]

export interface HelloAssoClientOptions {
  clientId: string
  clientSecret: string
  apiUrl?: string
  fetch?: typeof fetch
  now?: () => Date
}

/** A failed response as a French error; HelloAsso's own message is only logged. */
async function helloAssoError(response: Response, operation: string) {
  const text = await response.text().catch(() => '')
  let code: string | undefined
  try {
    const body = JSON.parse(text) as { error?: unknown }
    if (typeof body.error === 'string') code = body.error
  } catch {
    // Not JSON: the text is the detail
  }
  return providerError({ provider: 'HelloAsso', status: response.status, code, detail: text || response.statusText, operation })
}

export class HelloAssoClient {
  private readonly apiUrl: string
  private readonly fetchImpl: typeof fetch
  private token: { value: string; expiresAt: number } | null = null

  constructor(private readonly options: HelloAssoClientOptions) {
    this.apiUrl = (options.apiUrl ?? (process.env.HELLOASSO_API_URL || HELLOASSO_API_URL)).replace(/\/$/, '')
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args))
  }

  private now(): number {
    return (this.options.now?.() ?? new Date()).getTime()
  }

  /** Cached until one minute before expiry. */
  async getAccessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - 60_000 > this.now()) return this.token.value
    const response = await bankFetch('HelloAsso', this.fetchImpl, `${this.apiUrl}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
      }).toString(),
    })
    if (!response.ok) throw await helloAssoError(response, 'token')
    const body = parseProviderResponse<z.infer<typeof TokenSchema>>('HelloAsso', 'token', TokenSchema, await response.json().catch(() => null))
    this.token = { value: body.access_token, expiresAt: this.now() + body.expires_in * 1000 }
    return body.access_token
  }

  /** The rows of a payout: what HelloAsso paid (credit) and kept back (debit), payment by payment. */
  async cashOutExport(organizationSlug: string, cashOutId: string): Promise<HelloAssoExportRow[]> {
    const url = `${this.apiUrl}/v5/organizations/${encodeURIComponent(organizationSlug)}/cash-out/${encodeURIComponent(cashOutId)}/export`
    const response = await bankFetch('HelloAsso', this.fetchImpl, url, {
      headers: { Authorization: `Bearer ${await this.getAccessToken()}`, Accept: 'application/json' },
    })
    if (!response.ok) throw await helloAssoError(response, 'cash-out export')
    return parseProviderResponse<HelloAssoExportRow[]>('HelloAsso', 'cash-out export', CashOutExportSchema, await response.json().catch(() => null))
  }

  /** Every payment of the organization dated from `from`, page by page. */
  async listPayments(organizationSlug: string, from: Date): Promise<HelloAssoPayment[]> {
    const url = new URL(`${this.apiUrl}/v5/organizations/${encodeURIComponent(organizationSlug)}/payments`)
    url.searchParams.set('from', from.toISOString())
    url.searchParams.set('pageSize', String(PAGE_SIZE))
    const payments: HelloAssoPayment[] = []
    const seen = new Set<string>()
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const response = await bankFetch('HelloAsso', this.fetchImpl, url.toString(), {
        headers: { Authorization: `Bearer ${await this.getAccessToken()}`, Accept: 'application/json' },
      })
      if (!response.ok) throw await helloAssoError(response, 'payments')
      const page = parseProviderResponse<z.infer<typeof PaymentsPageSchema>>(
        'HelloAsso',
        'payments',
        PaymentsPageSchema,
        await response.json().catch(() => null),
      )
      payments.push(...page.data)
      const next = page.pagination.continuationToken
      if (page.data.length === 0 || !next || seen.has(next)) return payments
      seen.add(next)
      url.searchParams.set('continuationToken', next)
    }
    throw new ExternalServiceError(
      'HelloAsso renvoie plus de 100 000 paiements pour cette association\u00a0: réduisez la période de synchronisation (SYNC_MAX_DAYS), puis réessayez.',
    )
  }
}
