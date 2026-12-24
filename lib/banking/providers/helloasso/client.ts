/**
 * HelloAsso API client, read only, with the API client id and secret the
 * association creates in its HelloAsso account.
 *
 * - Token: POST /oauth2/token, client credentials grant, a form body; the
 *   access token lives 30 minutes
 *   (https://dev.helloasso.com/docs/getting-started). Cached on the client
 *   and renewed one minute before expiry.
 * - Base URL: HELLOASSO_API_URL (default https://api.helloasso.com), so the
 *   HelloAsso sandbox can be used.
 */

import { z } from 'zod'
import { providerError } from '@/lib/banking/errors'
import { bankFetch } from '@/lib/banking/http'
import { parseProviderResponse } from '@/lib/banking/provider-response'

const HELLOASSO_API_URL = 'https://api.helloasso.com'

const TokenSchema = z.looseObject({ access_token: z.string().min(1), expires_in: z.number().positive() })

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
}
