/**
 * Settings of a connection on the Banque page, against PostgreSQL:
 * - the per-account sync switch writes both flags, the sync honours it,
 *   superseded, manual and disconnected accounts cannot be turned on;
 * - a reconnection shows the account as synced again;
 * - the Qonto API key update checks the new key first, keeps the stored
 *   secret when none is typed, never returns it and reactivates the
 *   connection;
 * - the HelloAsso key update checks the new pair with HelloAsso for the
 *   association of the connection, and never changes that association nor
 *   the cutover date.
 * Skipped when the test database server is unreachable.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('bank_account_settings')
  process.env.BETTER_AUTH_SECRET ??= 'kledg-test-secret-0123456789abcdef0123456789'
  process.env.BETTER_AUTH_URL ??= 'http://localhost:3000'
  process.env.RATE_LIMIT_DISABLED = 'true'
  return { user: null as null | { id: string; email: string; name: string | null; role: string | null } }
})

vi.mock('@/lib/session', () => ({
  getCurrentUser: async () => state.user,
}))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { BankAuthorizationError } from '@/lib/banking/errors'
import type { BankProvider, ProviderTransaction } from '@/lib/banking/providers/types'

const available = await testDatabaseAvailable()

type Prisma = typeof import('@/lib/prisma').prisma
type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>
let prisma: Prisma
let service: typeof import('@/lib/banking/connections.service')
let syncIntegration: typeof import('@/lib/integrations/sync').syncIntegration
let accountRoute: Record<'PUT', Handler>
let integrationRoute: Record<'PUT', Handler>
let key: string

const ids = {} as Record<string, string>
const ADMIN = { id: 'u-admin', email: 'admin@test.local', name: 'Admin', role: 'user' }
const NOW = new Date('2026-09-20T08:00:00Z')

function fakeQonto(): BankProvider {
  const line: ProviderTransaction = {
    externalId: 'q-1',
    accountExternalId: 'FR7616958000016543210987654',
    amount: 12.5,
    side: 'debit',
    date: new Date('2026-09-10T00:00:00Z'),
    state: 'booked',
    status: 'completed',
  }
  return {
    id: 'QONTO',
    kind: 'direct',
    listAccounts: async () => [{ externalId: 'FR7616958000016543210987654', iban: 'FR7616958000016543210987654', name: 'main-1', currency: 'EUR', balance: 10 }],
    syncTransactions: async () => [line],
    getBalances: async () => [],
    getConnectionHealth: async () => ({ lastSyncAt: null, consentExpiresAt: null, error: null }),
  }
}

async function seed() {
  const { sealCredentials } = await import('@/lib/banking/credentials')
  await prisma.user.create({ data: { id: ADMIN.id, email: ADMIN.email, name: ADMIN.name, role: ADMIN.role } })
  const company = await prisma.company.create({ data: { name: 'Atelier Lumen', slug: 'atelier-lumen', siren: '111111111' } })
  await prisma.organization.create({ data: { id: 'org-a', name: company.name, slug: 'org-a', createdAt: new Date(), companyId: company.id } })
  await prisma.member.create({ data: { id: 'm-a', userId: ADMIN.id, organizationId: 'org-a', role: 'companyAdmin', createdAt: new Date() } })
  const qonto = await prisma.integration.create({
    data: {
      companyId: company.id,
      provider: 'QONTO',
      type: 'BANKING',
      name: 'Qonto',
      status: 'active',
      credentials: sealCredentials('QONTO', { login: 'atelier-1234', secretKey: 'old-secret-1111' }, key, company.id) as object,
      credentialsEncrypted: true,
      featureConfigs: { create: [{ feature: 'BANKING_ACCOUNTS' }, { feature: 'BANKING_TRANSACTIONS' }] },
    },
  })
  const manual = await prisma.bankConnection.create({ data: { companyId: company.id, provider: 'MANUAL' } })
  const manualAccount = await prisma.bankAccount.create({ data: { bankConnectionId: manual.id, externalAccountId: 'manual:1', name: 'Caisse', shouldSync: false } })
  Object.assign(ids, { company: company.id, qonto: qonto.id, manualAccount: manualAccount.id })
}

const sync = () => syncIntegration(ids.qonto, key, undefined, { provider: fakeQonto(), now: NOW })
const qontoAccount = () => prisma.bankAccount.findFirstOrThrow({ where: { bankConnection: { companyId: ids.company, provider: 'QONTO' } } })

describe.skipIf(!available)('Banque page settings', () => {
  beforeAll(async () => {
    await prepareTestDatabase('bank_account_settings')
    ;({ prisma } = await import('@/lib/prisma'))
    service = await import('@/lib/banking/connections.service')
    ;({ syncIntegration } = await import('@/lib/integrations/sync'))
    accountRoute = (await import('@/app/api/banking/accounts/[id]/route')) as unknown as typeof accountRoute
    integrationRoute = (await import('@/app/api/integrations/[id]/route')) as unknown as typeof integrationRoute
    key = (await import('@/lib/crypto/encryption-key')).getEncryptionKey()!
  }, 60_000)

  beforeEach(async () => {
    await prepareTestDatabase('bank_account_settings')
    await seed()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  describe('per-account sync switch', () => {
    it('stops and resumes the sync of one account, through the route', async () => {
      await sync()
      const account = await qontoAccount()
      state.user = { ...ADMIN }
      const put = (shouldSync: boolean) =>
        accountRoute.PUT(
          new NextRequest(`http://localhost/api/banking/accounts/${account.id}`, {
            method: 'PUT',
            body: JSON.stringify({ shouldSync }),
            headers: { 'content-type': 'application/json' },
          }),
          { params: Promise.resolve({ id: account.id }) },
        )

      const off = await put(false)
      expect(off.status).toBe(200)
      expect((await off.json()).account.shouldSync).toBe(false)
      expect((await prisma.integrationResource.findUniqueOrThrow({ where: { id: account.integrationResourceId! } })).shouldSync).toBe(false)

      // The sync skips it: a new line is not read
      await prisma.bankTransaction.deleteMany({ where: { bankAccountId: account.id } })
      await sync()
      expect(await prisma.bankTransaction.count({ where: { bankAccountId: account.id } })).toBe(0)
      // and the account sync keeps it off
      expect((await qontoAccount()).shouldSync).toBe(false)

      expect((await put(true)).status).toBe(200)
      await sync()
      expect(await prisma.bankTransaction.count({ where: { bankAccountId: account.id } })).toBe(1)
    })

    it('refuses to turn on a manual, superseded or disconnected account', async () => {
      await expect(service.setBankAccountSync(ids.company, ids.manualAccount, true)).rejects.toThrow(/relevés importés/)

      await sync()
      const account = await qontoAccount()
      const pontoConnection = await prisma.bankConnection.create({ data: { companyId: ids.company, provider: 'PONTO' } })
      const superseded = await prisma.bankAccount.create({
        data: { bankConnectionId: pontoConnection.id, externalAccountId: 'p-1', name: 'Via Ponto', supersededById: account.id, shouldSync: false },
      })
      await expect(service.setBankAccountSync(ids.company, superseded.id, true)).rejects.toThrow(/connexion directe/)

      await service.disconnectConnection(account.bankConnectionId, ids.company)
      await expect(service.setBankAccountSync(ids.company, account.id, true)).rejects.toThrow(/déconnectée/)
    })

    it("answers 404 for another company's account", async () => {
      const other = await prisma.company.create({ data: { name: 'Autre', slug: 'autre', siren: '222222222' } })
      await expect(service.setBankAccountSync(other.id, ids.manualAccount, false)).rejects.toThrow('Compte bancaire non trouvé')
    })

    it('shows a reconnected account as synced again', async () => {
      await sync()
      const account = await qontoAccount()
      await service.disconnectConnection(account.bankConnectionId, ids.company)
      expect((await qontoAccount()).shouldSync).toBe(false)
      const { sealCredentials } = await import('@/lib/banking/credentials')
      const again = await prisma.integration.create({
        data: {
          companyId: ids.company,
          provider: 'QONTO',
          type: 'BANKING',
          name: 'Qonto',
          status: 'active',
          credentials: sealCredentials('QONTO', { login: 'atelier-1234', secretKey: 'new' }, key, ids.company) as object,
          credentialsEncrypted: true,
          featureConfigs: { create: [{ feature: 'BANKING_ACCOUNTS' }, { feature: 'BANKING_TRANSACTIONS' }] },
        },
      })
      await syncIntegration(again.id, key, undefined, { provider: fakeQonto(), now: NOW })
      expect((await qontoAccount()).shouldSync).toBe(true)
    })
  })

  describe('HelloAsso account', () => {
    const REFUSAL = 'Le compte comptable de HelloAsso ne se change pas\u00a0: les paiements et les versements HelloAsso y sont comptabilisés.'
    let accountId: string

    beforeEach(async () => {
      for (const code of ['467100', '512000']) await prisma.account.create({ data: { companyId: ids.company, code, label: `Compte ${code}` } })
      const connection = await prisma.bankConnection.create({ data: { companyId: ids.company, provider: 'HELLOASSO' } })
      const account = await prisma.bankAccount.create({
        data: { bankConnectionId: connection.id, externalAccountId: 'les-amis', name: 'HelloAsso', ledgerAccountCode: '467100' },
      })
      accountId = account.id
      state.user = { ...ADMIN }
    })

    const put = (body: Record<string, unknown>) =>
      accountRoute.PUT(
        new NextRequest(`http://localhost/api/banking/accounts/${accountId}`, {
          method: 'PUT',
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
        { params: Promise.resolve({ id: accountId }) },
      )
    const stored = () => prisma.bankAccount.findUniqueOrThrow({ where: { id: accountId } })

    it.each([['512000'], [null], ['']])('refuses the ledger account %j with 409 and changes nothing', async (ledgerAccountCode) => {
      const response = await put({ ledgerAccountCode, displayName: 'Autre nom' })
      expect(response.status).toBe(409)
      expect((await response.json()).error).toBe(REFUSAL)
      expect(await stored()).toMatchObject({ ledgerAccountCode: '467100', displayName: null })
    })

    it('accepts the ledger account it already has and renames the account', async () => {
      const response = await put({ displayName: 'Dons en ligne', ledgerAccountCode: '467100' })
      expect(response.status).toBe(200)
      expect((await response.json()).account).toMatchObject({ displayName: 'Dons en ligne', ledgerAccountCode: '467100' })
      expect(await stored()).toMatchObject({ displayName: 'Dons en ligne', ledgerAccountCode: '467100' })
    })

    it('refuses before switching the synchronization sent with another ledger account', async () => {
      const response = await put({ shouldSync: false, ledgerAccountCode: '512000' })
      expect(response.status).toBe(409)
      expect(await stored()).toMatchObject({ ledgerAccountCode: '467100', shouldSync: true })
    })
  })

  describe('HelloAsso API key update', () => {
    const CONFIG = { organizationSlug: 'les-amis', cutoverDate: '2026-01-01', accounts: { event: '706000' } }
    const REFUSAL = "HelloAsso refuse ces identifiants\u00a0: vérifiez l'identifiant et le secret de l'API."
    let integrationId: string
    /** What HelloAsso answers to the token request; the payments are always empty. */
    let token: () => Response

    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    const helloAsso = vi.fn(async (url: string, init?: RequestInit) => {
      void init
      return url.endsWith('/oauth2/token') ? token() : json(200, { data: [], pagination: {} })
    })

    beforeEach(async () => {
      const { sealCredentials } = await import('@/lib/banking/credentials')
      const integration = await prisma.integration.create({
        data: {
          companyId: ids.company,
          provider: 'HELLOASSO',
          type: 'BANKING',
          name: 'HelloAsso',
          status: 'error',
          config: CONFIG,
          credentials: sealCredentials('HELLOASSO', { clientId: 'old-client', clientSecret: 'old-secret-1111' }, key, ids.company) as object,
          credentialsEncrypted: true,
        },
      })
      integrationId = integration.id
      await prisma.bankConnection.create({
        data: { companyId: ids.company, provider: 'HELLOASSO', integrationId, lastSyncError: "HelloAsso refuse l'accès" },
      })
      token = () => json(200, { access_token: 'token', expires_in: 1800 })
      helloAsso.mockClear()
      vi.stubGlobal('fetch', helloAsso)
      state.user = { ...ADMIN }
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const put = (body: Record<string, unknown>) =>
      integrationRoute.PUT(
        new NextRequest(`http://localhost/api/integrations/${integrationId}`, {
          method: 'PUT',
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
        { params: Promise.resolve({ id: integrationId }) },
      )
    const stored = () => prisma.integration.findUniqueOrThrow({ where: { id: integrationId } })
    const storedCredentials = async () => {
      const { openCredentials } = await import('@/lib/banking/credentials')
      return openCredentials('HELLOASSO', (await stored()).credentials, true, key, ids.company)
    }
    /** The pair sent to HelloAsso and the address of the payments it was checked on. */
    const checked = () => {
      const [tokenCall, paymentsCall] = helloAsso.mock.calls
      const form = new URLSearchParams(String(tokenCall?.[1]?.body))
      return { clientId: form.get('client_id'), clientSecret: form.get('client_secret'), path: new URL(paymentsCall[0]).pathname }
    }

    it('checks the new pair with HelloAsso for the association of the connection, then stores it sealed', async () => {
      const response = await put({ credentials: { clientId: 'new-client', clientSecret: ' new-secret-9999 ' } })

      expect(response.status).toBe(200)
      expect(checked()).toEqual({ clientId: 'new-client', clientSecret: 'new-secret-9999', path: '/v5/organizations/les-amis/payments' })
      expect(await storedCredentials()).toEqual({ clientId: 'new-client', clientSecret: 'new-secret-9999' })
      expect(JSON.stringify((await stored()).credentials)).not.toContain('new-secret-9999')
      expect((await stored()).status).toBe('active')
      expect(await prisma.bankConnection.findFirstOrThrow({ where: { integrationId } })).toMatchObject({ lastSyncError: null, status: 'active' })
    })

    it('keeps the stored HelloAsso secret when none is typed', async () => {
      const response = await put({ credentials: { clientId: 'new-client', clientSecret: '' } })

      expect(response.status).toBe(200)
      expect(checked()).toMatchObject({ clientId: 'new-client', clientSecret: 'old-secret-1111' })
      expect(await storedCredentials()).toEqual({ clientId: 'new-client', clientSecret: 'old-secret-1111' })
    })

    it('refuses credentials HelloAsso rejects with a message about HelloAsso, and changes nothing', async () => {
      token = () => json(400, { error: 'invalid_client' })
      const before = await stored()

      const response = await put({ credentials: { clientId: 'new-client', clientSecret: 'wrong' } })

      expect(response.status).toBe(400)
      expect((await response.json()).error).toBe(REFUSAL)
      expect(await stored()).toEqual(before)
    })

    it('keeps the message of an unavailable HelloAsso, and changes nothing', async () => {
      token = () => json(503, {})
      const before = await stored()

      const response = await put({ credentials: { clientId: 'new-client', clientSecret: 'new-secret' } })

      expect(response.status).toBe(502)
      expect((await response.json()).error).toBe('HelloAsso est indisponible pour le moment. Réessayez dans quelques minutes.')
      expect(await stored()).toEqual(before)
    })

    it('changes neither the association nor the cutover date sent with the credentials', async () => {
      const other = { organizationSlug: 'another', cutoverDate: '2020-01-01' }

      const response = await put({ ...other, config: other, credentials: { clientId: 'new-client', clientSecret: 'new-secret', ...other } })

      expect(response.status).toBe(200)
      expect(checked().path).toBe('/v5/organizations/les-amis/payments')
      expect((await stored()).config).toEqual(CONFIG)
    })
  })

  describe('Qonto API key update', () => {
    it('checks the new key, stores it sealed and reactivates the connection', async () => {
      await sync()
      await prisma.integration.update({ where: { id: ids.qonto }, data: { status: 'error' } })
      await prisma.bankConnection.updateMany({ where: { integrationId: ids.qonto }, data: { lastSyncError: "Qonto refuse l'accès", secretKeyEncrypted: 'legacy', login: 'old' } })
      const seen: Array<Record<string, unknown>> = []
      await service.updateIntegrationCredentials({
        companyId: ids.company,
        integrationId: ids.qonto,
        credentials: { login: 'atelier-1234', secretKey: ' new-secret-9999 ' },
        encryptionKey: key,
        verify: async (_provider, credentials) => seen.push(credentials),
      })
      expect(seen).toEqual([{ login: 'atelier-1234', secretKey: 'new-secret-9999' }])
      const integration = await prisma.integration.findUniqueOrThrow({ where: { id: ids.qonto } })
      expect(integration.status).toBe('active')
      expect(JSON.stringify(integration.credentials)).not.toContain('new-secret-9999')
      const { openCredentials } = await import('@/lib/banking/credentials')
      expect(openCredentials('QONTO', integration.credentials, true, key, ids.company)).toMatchObject({ secretKey: 'new-secret-9999' })
      // The legacy key no longer shadows the new one
      expect(await prisma.bankConnection.findFirstOrThrow({ where: { integrationId: ids.qonto } })).toMatchObject({
        secretKeyEncrypted: '',
        login: 'atelier-1234',
        lastSyncError: null,
        status: 'active',
      })
    })

    it('keeps the stored secret when none is typed', async () => {
      const seen: Array<Record<string, unknown>> = []
      await service.updateIntegrationCredentials({
        companyId: ids.company,
        integrationId: ids.qonto,
        credentials: { login: 'atelier-5678', secretKey: '' },
        encryptionKey: key,
        verify: async (_provider, credentials) => seen.push(credentials),
      })
      expect(seen).toEqual([{ login: 'atelier-5678', secretKey: 'old-secret-1111' }])
    })

    it('refuses a key Qonto rejects, in French, and changes nothing', async () => {
      const before = await prisma.integration.findUniqueOrThrow({ where: { id: ids.qonto } })
      await expect(
        service.updateIntegrationCredentials({
          companyId: ids.company,
          integrationId: ids.qonto,
          credentials: { login: 'atelier-1234', secretKey: 'wrong' },
          encryptionKey: key,
          verify: async () => {
            throw new BankAuthorizationError('refused')
          },
        }),
      ).rejects.toThrow('Qonto refuse ces identifiants')
      expect((await prisma.integration.findUniqueOrThrow({ where: { id: ids.qonto } })).credentials).toEqual(before.credentials)
    })

    it("answers 404 for another company's connection", async () => {
      const other = await prisma.company.create({ data: { name: 'Autre', slug: 'autre', siren: '222222222' } })
      await expect(
        service.updateIntegrationCredentials({ companyId: other.id, integrationId: ids.qonto, credentials: {}, encryptionKey: key, verify: async () => [] }),
      ).rejects.toThrow('Connexion bancaire introuvable')
    })
  })
})
