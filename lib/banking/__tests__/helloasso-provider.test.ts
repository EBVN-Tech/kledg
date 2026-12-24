/**
 * HelloAsso adapter (lib/banking/providers/helloasso): the payments of an
 * association as the lines of a HelloAsso account, one line per payment item
 * (PCG art. 1031-2, "operation par operation"); the API read with OAuth2
 * client credentials, page by page.
 *
 * https://dev.helloasso.com/reference/get_organizations-organizationslug-payments
 * https://dev.helloasso.com/docs/etats-des-paiements
 */

import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { BankAuthorizationError } from '@/lib/banking/errors'
import { HelloAssoClient } from '@/lib/banking/providers/helloasso/client'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** A HelloAsso API that gives tokens `token-1`, `token-2`... for half an hour. */
function fakeAuth() {
  let issued = 0
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init })
    return jsonResponse(200, { access_token: `token-${++issued}`, expires_in: 1800, token_type: 'bearer' })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('helloasso access token', () => {
  it('is asked with client credentials, reused until one minute before expiry, then renewed', async () => {
    const api = fakeAuth()
    let now = Date.parse('2026-03-01T10:00:00Z')
    const client = new HelloAssoClient({ clientId: 'the-id', clientSecret: 'the-secret', fetch: api.fetchImpl, now: () => new Date(now) })

    expect(await client.getAccessToken()).toBe('token-1')
    now += (1800 - 61) * 1000
    expect(await client.getAccessToken()).toBe('token-1')
    now += 2 * 1000
    expect(await client.getAccessToken()).toBe('token-2')

    expect(api.calls).toHaveLength(2)
    expect(api.calls[0].url).toBe('https://api.helloasso.com/oauth2/token')
    expect(api.calls[0].init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(String(api.calls[0].init.body)))).toEqual({
      grant_type: 'client_credentials',
      client_id: 'the-id',
      client_secret: 'the-secret',
    })
  })

  it.each([
    [400, { error: 'unauthorized_client', error_description: 'Secret zz-provider-detail is wrong' }],
    [401, { message: 'zz-provider-detail' }],
    [403, { errors: [{ message: 'zz-provider-detail' }] }],
  ])("is refused in French on %i, without HelloAsso's message", async (status, body) => {
    const client = new HelloAssoClient({ clientId: 'the-id', clientSecret: 'the-secret', fetch: (async () => jsonResponse(status, body)) as typeof fetch })

    const error = await client.getAccessToken().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(BankAuthorizationError)
    expect((error as Error).message).toBe(
      "HelloAsso refuse l'accès : vérifiez l'identifiant et le secret de l'API de l'association, puis mettez-les à jour depuis la page Banque.",
    )
  })
})
