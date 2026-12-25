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
import { HelloAssoProvider } from '@/lib/banking/providers/helloasso/provider'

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
      "HelloAsso refuse l'accès\u00a0: vérifiez l'identifiant et le secret de l'API de l'association, puis mettez-les à jour depuis la page Banque.",
    )
  })
})

const SLUG = 'les-amis-du-quartier'

interface Item {
  id: number
  type: string
  shareAmount: number
}

function payment(overrides: Record<string, unknown> = {}, items: Item[] = [{ id: 11, type: 'Donation', shareAmount: 3000 }]) {
  return {
    id: 901,
    state: 'Authorized',
    date: '2026-03-10T12:00:00+01:00',
    amount: items.reduce((sum, item) => sum + item.shareAmount, 0),
    items,
    payer: { firstName: 'Léa', lastName: 'Martin', email: 'lea.martin@example.org' },
    order: { id: 77, formType: 'Donation' },
    ...overrides,
  }
}

/** A HelloAsso API serving `pages` of payments, each with the continuation token of the next request. */
function fakeHelloAsso(pages: Array<{ data: unknown[]; continuationToken?: string }>) {
  const reads: URL[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    if (url.pathname === '/oauth2/token') return jsonResponse(200, { access_token: 'token', expires_in: 1800 })
    reads.push(url)
    const page = pages[reads.length - 1] ?? { data: [] }
    return jsonResponse(200, {
      data: page.data,
      pagination: { pageSize: 100, continuationToken: page.continuationToken ?? null },
    })
  }) as typeof fetch
  return { fetchImpl, reads }
}

const NOW = new Date('2026-06-30T08:00:00Z')

function providerOf(api: { fetchImpl: typeof fetch }, cutoverDate = '2026-01-01') {
  return new HelloAssoProvider(
    { clientId: 'the-id', clientSecret: 'the-secret', fetch: api.fetchImpl, now: () => NOW },
    { organizationSlug: SLUG, cutoverDate },
  )
}

const linesOf = (payments: unknown[], cutoverDate?: string) =>
  providerOf(fakeHelloAsso([{ data: payments }]), cutoverDate).syncTransactions(SLUG)

describe('helloasso payments as account lines', () => {
  it.each(['Authorized', 'Refunding', 'Refunded', 'Contested'])('gives one booked credit line per item of a %s payment', async (state) => {
    const lines = await linesOf([payment({ state, date: '2026-03-14T23:30:00Z' })])

    expect(lines).toEqual([
      {
        externalId: '901:11',
        accountExternalId: SLUG,
        amount: 30,
        side: 'credit',
        // 23:30 UTC on the 14th is the 15th in Paris
        date: new Date('2026-03-15T00:00:00Z'),
        state: 'booked',
        status: null,
        label: 'Don\u00a0: Léa Martin',
        counterpartyName: 'Léa Martin',
        operationType: 'helloasso.donation',
        providerData: { paymentId: 901, itemId: 11, orderId: 77 },
      },
    ])
  })

  it.each([
    'Pending', 'Refused', 'Unknown', 'Registered', 'Error', 'Waiting', 'Canceled', 'WaitingBankValidation',
    'WaitingBankWithdraw', 'Abandoned', 'WaitingAuthentication', 'AuthorizedPreprod', 'Corrected', 'Deleted',
    'Inconsistent', 'NoDonation', 'Init',
  ])('gives no line for a %s payment', async (state) => {
    expect(await linesOf([payment({ state })])).toEqual([])
  })

  it('splits a 30 € donation and a 20 € membership into two lines', async () => {
    const lines = await linesOf([
      payment({}, [
        { id: 11, type: 'Donation', shareAmount: 3000 },
        { id: 12, type: 'Membership', shareAmount: 2000 },
      ]),
    ])

    expect(lines.map((l) => [l.externalId, l.amount, l.operationType, l.label])).toEqual([
      ['901:11', 30, 'helloasso.donation', 'Don\u00a0: Léa Martin'],
      ['901:12', 20, 'helloasso.membership', 'Adhésion\u00a0: Léa Martin'],
    ])
  })

  it('gives two instalments of one item two different ids', async () => {
    const lines = await linesOf([payment({ id: 901, installmentNumber: 1 }), payment({ id: 902, installmentNumber: 2 })])

    expect(lines.map((l) => l.externalId)).toEqual(['901:11', '902:11'])
  })

  it.each([
    ['MonthlyDonation', 'helloasso.donation', 'Don'],
    ['Registration', 'helloasso.event', 'Billetterie'],
    ['Product', 'helloasso.shop', 'Boutique'],
    ['Payment', 'helloasso.other', 'Paiement'],
  ])('books an item of type %s as %s', async (type, operationType, label) => {
    const [line] = await linesOf([payment({}, [{ id: 11, type, shareAmount: 500 }])])

    expect([line.operationType, line.label]).toEqual([operationType, `${label}\u00a0: Léa Martin`])
  })

  it('gives no line for a free item of a paid order', async () => {
    const lines = await linesOf([
      payment({}, [
        { id: 11, type: 'Registration', shareAmount: 1000 },
        { id: 12, type: 'Registration', shareAmount: 0 },
      ]),
    ])

    expect(lines.map((l) => l.externalId)).toEqual(['901:11'])
  })

  it('never puts the voluntary tip to HelloAsso in a line', async () => {
    const lines = await linesOf([payment({ amountTip: 450 })])

    expect(lines.map((l) => l.amount)).toEqual([30])
    expect(JSON.stringify(lines)).not.toMatch(/amountTip|450|4\.5/)
  })

  it('reads payments paid out from the cutover date on, and those not paid out yet, however old they are', async () => {
    const lines = await linesOf(
      [
        // Paid out the day before the cutover: 23:30 on 31 March in Paris
        payment({ id: 1, date: '2026-03-20T12:00:00Z', cashOutDate: '2026-03-31T21:30:00Z' }),
        // 22:30 UTC on 31 March is 00:30 on 1 April in Paris (summer time)
        payment({ id: 2, date: '2026-03-20T12:00:00Z', cashOutDate: '2026-03-31T22:30:00Z' }),
        payment({ id: 3, date: '2026-04-02T12:00:00Z', cashOutDate: '2026-04-05T10:00:00+02:00' }),
        payment({ id: 4, date: '2026-03-20T12:00:00Z', cashOutDate: null }),
      ],
      '2026-04-01',
    )

    expect(lines.map((l) => l.externalId)).toEqual(['2:11', '3:11', '4:11'])
  })

  it('keeps the refunds made from the cutover on of a payment paid out before it, without its payment lines', async () => {
    const paidOut = (createdAt: string) =>
      payment({ state: 'Refunded', date: '2026-03-20T12:00:00Z', cashOutDate: '2026-03-25T12:00:00Z', refundOperations: [refund(501, 3000, { meta: { createdAt } })] })

    // 22:30 UTC on 31 March is 00:30 on 1 April in Paris: the cutover day
    const lines = await linesOf([paidOut('2026-03-31T22:30:00Z')], '2026-04-01')

    expect(lines.map((l) => [l.externalId, l.amount, l.side, l.operationType])).toEqual([['refund:501:11', 30, 'debit', 'helloasso.refund']])
  })

  it('gives no line for a payment paid out and refunded before the cutover', async () => {
    const refunded = payment({
      state: 'Refunded',
      date: '2026-03-20T12:00:00Z',
      cashOutDate: '2026-03-25T12:00:00Z',
      // 23:30 on 31 March in Paris
      refundOperations: [refund(501, 3000, { meta: { createdAt: '2026-03-31T21:30:00Z' } })],
    })

    expect(await linesOf([refunded], '2026-04-01')).toEqual([])
  })

  it('has one euro account, whose balance is what HelloAsso has not paid out yet', async () => {
    const api = fakeHelloAsso([
      {
        data: [
          payment({ id: 1, cashOutDate: '2026-03-31T10:00:00Z' }),
          payment({ id: 2 }),
          payment({ id: 3 }, [{ id: 12, type: 'Membership', shareAmount: 2010 }]),
          payment({ id: 4, state: 'Refused' }),
        ],
      },
    ])

    expect(await providerOf(api).listAccounts()).toEqual([
      {
        externalId: SLUG,
        iban: null,
        name: 'HelloAsso',
        currency: 'EUR',
        balance: 50.1,
        providerData: { cutoverDate: '2026-01-01' },
      },
    ])
  })

  it('counts in the balance the payments of the last 12 months that are not paid out yet', async () => {
    const api = fakeHelloAsso([{ data: [payment({ id: 1, date: '2025-09-01T12:00:00+02:00' })] }])

    const [account] = await providerOf(api).listAccounts()

    expect(api.reads[0].searchParams.get('from')).toBe('2025-06-30T00:00:00.000Z')
    expect(account.balance).toBe(30)
  })
})

/** A refund operation of a payment; `amount` excludes the tip and the insurance. */
const refund = (id: number, amount: number, overrides: Record<string, unknown> = {}) => ({
  id,
  amount,
  amountTip: 0,
  status: 'Processed',
  meta: { createdAt: '2026-04-02T23:30:00Z' },
  ...overrides,
})

const DONATION_AND_MEMBERSHIP = [
  { id: 11, type: 'Donation', shareAmount: 3000 },
  { id: 12, type: 'Membership', shareAmount: 2000 },
]

const refundLinesOf = async (payments: unknown[]) => (await linesOf(payments)).filter((line) => line.side === 'debit')

describe('helloasso refunds as account lines', () => {
  it('gives one debit line per item of a payment refunded in full, on the day of the refund in Paris', async () => {
    const lines = await refundLinesOf([payment({ state: 'Refunded', refundOperations: [refund(501, 5000)] }, DONATION_AND_MEMBERSHIP)])

    const line = (itemId: number, amount: number) => ({
      externalId: `refund:501:${itemId}`,
      accountExternalId: SLUG,
      amount,
      side: 'debit',
      date: new Date('2026-04-03T00:00:00Z'),
      state: 'booked',
      status: null,
      label: 'Remboursement\u00a0: Léa Martin',
      counterpartyName: 'Léa Martin',
      operationType: 'helloasso.refund',
      providerData: { paymentId: 901, itemId, orderId: 77, refundOperationId: 501 },
    })
    expect(lines).toEqual([line(11, 30), line(12, 20)])
  })

  it('gives one line of the refunded amount for a partial refund, without the tip', async () => {
    const lines = await refundLinesOf([payment({ amountTip: 450, refundOperations: [refund(501, 1000, { amountTip: 450 })] }, DONATION_AND_MEMBERSHIP)])

    expect(lines.map((l) => [l.externalId, l.amount, l.side, l.operationType, l.label])).toEqual([
      ['refund:501', 10, 'debit', 'helloasso.partial_refund', 'Remboursement partiel\u00a0: Léa Martin'],
    ])
  })

  // A line is never removed by a later sync: each operation keeps the lines it gave before the next one
  it('keeps each of several refunds of one payment as its own partial line', async () => {
    const lines = await refundLinesOf([payment({ state: 'Refunded', refundOperations: [refund(501, 1000), refund(502, 2000)] })])

    expect(lines.map((l) => [l.externalId, l.amount, l.operationType])).toEqual([
      ['refund:501', 10, 'helloasso.partial_refund'],
      ['refund:502', 20, 'helloasso.partial_refund'],
    ])
  })

  it.each(['Unknown', 'Init', 'Processing', 'Error', 'InternalError', 'Refused', 'Aborted', 'Canceled'])(
    'gives no line for a %s refund operation',
    async (status) => {
      const lines = await linesOf([payment({ state: 'Refunding', refundOperations: [refund(501, 3000, { status })] })])

      expect(lines.map((l) => l.externalId)).toEqual(['901:11'])
    },
  )

  it.each([
    ['without its amount', refund(501, 3000, { amount: undefined })],
    ['without its date', refund(501, 3000, { meta: {} })],
  ])('refuses a succeeded refund %s in French', async (_case, broken) => {
    await expect(linesOf([payment({ refundOperations: [broken] })])).rejects.toThrow('Réponse inattendue de HelloAsso')
  })

  it.each([
    [3000, 0],
    [1000, 20],
  ])('leaves a refund of %i cents out of the balance of a payment never paid out', async (refunded, balance) => {
    const api = fakeHelloAsso([{ data: [payment({ state: 'Refunded', refundOperations: [refund(501, refunded)] })] }])

    const [account] = await providerOf(api).listAccounts()

    expect(account.balance).toBe(balance)
  })
})

describe('helloasso payments read', () => {
  const readFrom = async (since?: Date) => {
    const api = fakeHelloAsso([{ data: [] }])
    await providerOf(api).syncTransactions(SLUG, since)
    return api.reads[0]
  }

  // A refund changes a payment months after its date, and HelloAsso filters on the payment date
  it('reads the last 12 months when the last run was yesterday, and from that run when it is older', async () => {
    const url = await readFrom(new Date('2026-06-29T00:00:00Z'))
    expect(url.pathname).toBe(`/v5/organizations/${SLUG}/payments`)
    expect(url.searchParams.get('from')).toBe('2025-06-30T00:00:00.000Z')
    expect((await readFrom(new Date('2025-01-15T00:00:00Z'))).searchParams.get('from')).toBe('2025-01-15T00:00:00.000Z')
    expect((await readFrom()).searchParams.get('from')).toBe('2025-06-30T00:00:00.000Z')
  })

  it('reads 90 days only to check the health of the connection', async () => {
    const api = fakeHelloAsso([{ data: [] }])

    expect(await providerOf(api).getConnectionHealth()).toMatchObject({ error: null })

    expect(api.reads.map((url) => url.searchParams.get('from'))).toEqual(['2026-04-01T00:00:00.000Z'])
  })

  it('reads every page, until one is empty', async () => {
    const api = fakeHelloAsso([
      { data: [payment({ id: 1 })], continuationToken: 'a' },
      { data: [payment({ id: 2 })], continuationToken: 'b' },
      { data: [], continuationToken: 'c' },
    ])

    const lines = await providerOf(api).syncTransactions(SLUG)

    expect(lines.map((l) => l.externalId)).toEqual(['1:11', '2:11'])
    expect(api.reads.map((url) => url.searchParams.get('continuationToken'))).toEqual([null, 'a', 'b'])
  })

  it('stops when the continuation token repeats', async () => {
    const api = fakeHelloAsso([
      { data: [payment({ id: 1 })], continuationToken: 'a' },
      { data: [payment({ id: 2 })], continuationToken: 'a' },
      { data: [payment({ id: 3 })] },
    ])

    const lines = await providerOf(api).syncTransactions(SLUG)

    expect(lines.map((l) => l.externalId)).toEqual(['1:11', '2:11'])
    expect(api.reads).toHaveLength(2)
  })

  it.each([
    ['a payment without a date', payment({ date: undefined })],
    ['a date that is not one', payment({ date: 'yesterday' })],
    ['an unreadable payout date', payment({ cashOutDate: 'soon' })],
    ['an item without its share', payment({ items: [{ id: 11, type: 'Donation' }] })],
    ['a paid payment without items', payment({ items: null })],
  ])('refuses %s in French', async (_case, broken) => {
    const api = fakeHelloAsso([{ data: [payment({ id: 1 })], continuationToken: 'a' }, { data: [broken] }])

    await expect(providerOf(api).syncTransactions(SLUG)).rejects.toThrow('Réponse inattendue de HelloAsso')
  })

  it('accepts a refused payment without items', async () => {
    expect(await linesOf([payment({ state: 'Refused', items: null })])).toEqual([])
  })
})

describe('helloasso payouts', () => {
  it('reads each payout once, on its day in Paris, and the payments refunded before any payout', async () => {
    const refundOperations = [{ id: 1, amount: 3000, status: 'Processed', meta: { createdAt: '2026-06-02T10:00:00Z' } }]
    const api = fakeHelloAsso([
      {
        data: [
          payment({ id: 1, idCashOut: 9001, cashOutDate: '2026-06-09T22:30:00Z' }),
          payment({ id: 2, idCashOut: 9001, cashOutDate: '2026-06-09T22:30:00Z', state: 'Refunded', refundOperations }),
          // Paid out without a payout id: HelloAsso gives no export for it
          payment({ id: 3, cashOutDate: '2026-06-09T22:30:00Z' }),
          payment({ id: 4, state: 'Refunded', refundOperations }),
          payment({ id: 5 }),
        ],
      },
    ])

    expect(await providerOf(api).readPayouts()).toEqual({ payouts: [{ externalId: '9001', paidOn: '2026-06-10' }], refundedUnpaidIds: [4] })
  })

  const exportOf = (body: unknown, status = 200) =>
    new HelloAssoProvider(
      {
        clientId: 'the-id',
        clientSecret: 'the-secret',
        fetch: (async (input: RequestInfo | URL) =>
          new URL(String(input)).pathname === '/oauth2/token'
            ? jsonResponse(200, { access_token: 'token', expires_in: 1800 })
            : jsonResponse(status, body)) as typeof fetch,
      },
      { organizationSlug: SLUG, cutoverDate: '2026-01-01' },
    ).payoutRows('9001')

  it('reads the rows of an export in euros and keeps nothing of the payer', async () => {
    const rows = await exportOf([
      { paymentId: 1, credit: 30.5, debit: null, payerEmail: 'lea@example.org', payerLastName: 'Martin' },
      { paymentId: null, debit: 2 },
    ])

    expect(rows).toEqual([
      { paymentId: 1, credit: 30.5, debit: 0 },
      { paymentId: null, credit: 0, debit: 2 },
    ])
  })

  it('refuses an export without a row, so that the payout is read again', async () => {
    await expect(exportOf([])).rejects.toThrow('Réponse inattendue de HelloAsso')
  })
})
