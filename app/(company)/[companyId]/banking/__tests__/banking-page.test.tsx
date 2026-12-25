/**
 * Comptes bancaires page: the synchronisation status of each account (manual
 * import, covered by a direct connection, expired access, error, paused,
 * synced), the sync of the connected banks, renaming an account, and what a
 * role that may not manage the bank sees. fetch is mocked; the dialogs and
 * panels are stubs (they have their own tests).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const access = vi.hoisted(() => ({ manage: true, reconcile: true }))

vi.mock('next/navigation', () => ({
  useParams: () => ({ companyId: 'c1' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/c1/banking',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({
    roleLabel: access.manage ? 'Administrateur' : 'Comptable',
    can: (request: { banking?: string[] }) => (request.banking?.includes('manage') ? access.manage : access.reconcile),
    denied: (what: string) => `Refusé : ${what}`,
  }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p role="note">{children}</p>,
}))
vi.mock('@/components/features/banking/statement-import-dialog', () => ({ StatementImportDialog: () => null }))
vi.mock('@/components/features/banking/manual-account-dialog', () => ({ ManualAccountDialog: () => null }))
vi.mock('@/components/features/banking/connect-bank-button', () => ({ ConnectBankButton: () => null }))
vi.mock('@/components/features/banking/connections-panel', () => ({ ConnectionsPanel: () => null }))
vi.mock('@/components/features/banking/consent-banners', () => ({ ConsentBanners: () => null }))
vi.mock('@/components/features/banking/ledger-account-select', () => ({
  LedgerAccountSelect: ({ label, value, options }: { label: string; value: string | null; options: { code: string }[] }) => (
    <select aria-label={label} defaultValue={value ?? ''}>
      {options.map((option) => (
        <option key={option.code}>{option.code}</option>
      ))}
    </select>
  ),
}))
vi.mock('@/components/features/banking/use-ledger-bank-accounts', () => ({
  useLedgerBankAccounts: () => ({
    accounts: [{ id: 'l1', code: '512000', label: 'Banque' }],
    stripeAccounts: [{ id: 'l2', code: '467200', label: 'Stripe' }],
  }),
}))
vi.mock('@/components/features/banking/account-sync-switch', () => ({ AccountSyncSwitch: () => null, canToggleSync: () => false }))

import { toast } from 'sonner'
import BankingPage from '../page'

const account = (id: string, name: string, overrides: Record<string, unknown>) => ({
  id,
  name,
  displayName: null,
  iban: null,
  balance: 0,
  currency: 'EUR',
  shouldSync: true,
  ledgerAccountCode: '512000',
  consentExpiresAt: null,
  lastSyncedAt: null,
  lastSyncError: null,
  supersededBy: null,
  institution: null,
  bankConnection: { id: `bc-${id}`, provider: 'QONTO', status: 'active' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

const ACCOUNTS = [
  account('a1', 'Compte courant', { balance: 1520.4 }),
  account('a2', 'Livret', { bankConnection: { id: 'bc-m', provider: 'MANUAL', status: 'active' } }),
  account('a3', 'BNP via Ponto', { bankConnection: { id: 'bc-p', provider: 'PONTO', status: 'active' }, supersededBy: { id: 'a1', name: 'Compte courant', provider: 'QONTO' } }),
  account('a4', 'Revolut', { bankConnection: { id: 'bc-r', provider: 'REVOLUT', status: 'active' }, consentExpiresAt: '2026-09-01T00:00:00Z' }),
  account('a5', 'Compte en erreur', { lastSyncError: 'Identifiants refusés par la banque' }),
  account('a6', 'Compte en pause', { shouldSync: false }),
]

const QONTO = { id: 'bc-a1', provider: 'QONTO', status: 'active', integration: { id: 'i1', provider: 'QONTO', status: 'active', name: 'Qonto' }, bankAccounts: [] }
const HELLOASSO = { id: 'bc-h', provider: 'HELLOASSO', status: 'active', integration: { id: 'i2', provider: 'HELLOASSO', status: 'active', name: 'HelloAsso' }, bankAccounts: [] }
const DISCONNECTED_HELLOASSO = { ...HELLOASSO, status: 'inactive', integration: null }

let accounts: ReturnType<typeof account>[]
let connections: unknown[]
let payouts: unknown[]
let syncReply: { status: number; body: unknown }
let syncPause: { reason: string; link?: { label: string; href: string } } | null
let fetchMock: ReturnType<typeof vi.fn>
const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  access.manage = true
  access.reconcile = true
  syncReply = { status: 200, body: { success: true, totalItemsSynced: 3, errors: [] } }
  syncPause = null
  accounts = ACCOUNTS
  connections = [QONTO]
  payouts = []
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/banking/accounts') return respond(200, { accounts })
    if (url.pathname === '/api/banking/connections') return respond(200, { connections, syncPause })
    if (url.pathname === '/api/banking/helloasso/payouts') return respond(200, { payouts })
    if (method === 'POST' && url.pathname === '/api/integrations/sync') return respond(syncReply.status, syncReply.body)
    if (method === 'PUT' && url.pathname === '/api/banking/accounts/a1') return respond(200, { ok: true })
    return respond(404, { error: 'unexpected' })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const statusOf = (name: string) => {
  const list = screen.getByRole('list', { name: 'Comptes bancaires' })
  const item = within(list).getByText(name).closest('li') as HTMLElement
  return within(item).getByText(/Import de relevés|Synchronisé|Accès expiré|Erreur|Non synchronisé/)
}

describe('banking page', () => {
  it('says that the bank sync of a read-only company is paused, why, and that it resumes by itself (issue #15)', async () => {
    syncPause = { reason: 'Abonnement impayé\u00a0: la société est en lecture seule.', link: { label: 'Choisir une offre', href: '/billing' } }
    render(<BankingPage />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Synchronisation bancaire suspendue')
    expect(alert).toHaveTextContent(/Abonnement impayé\s: la société est en lecture seule\./)
    expect(alert).toHaveTextContent("reprendra d'elle-même")
    expect(within(alert).getByRole('link', { name: 'Choisir une offre' })).toHaveAttribute('href', '/billing')
    expect(screen.getByRole('button', { name: /Synchroniser/ })).toBeDisabled()
  })

  it('gives each account its synchronisation status', async () => {
    render(<BankingPage />)
    await screen.findByRole('list', { name: 'Comptes bancaires' })
    expect(statusOf('Compte courant')).toHaveTextContent('Synchronisé')
    expect(statusOf('Livret')).toHaveTextContent('Import de relevés')
    expect(statusOf('BNP via Ponto')).toHaveTextContent('Synchronisé via Qonto')
    expect(statusOf('BNP via Ponto')).toHaveAttribute('title', 'Une connexion directe couvre déjà ce compte (même IBAN).')
    expect(statusOf('Revolut')).toHaveTextContent('Accès expiré')
    expect(statusOf('Revolut')).toHaveAttribute('title', "Données à jour jusqu'au 01/09/2026")
    expect(statusOf('Compte en erreur')).toHaveAttribute('title', 'Identifiants refusés par la banque')
    expect(statusOf('Compte en pause')).toHaveTextContent('Non synchronisé')
  })

  it('syncs the connected banks and reports the items received', async () => {
    const user = userEvent.setup()
    render(<BankingPage />)
    await user.click(await screen.findByRole('button', { name: /Synchroniser/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Synchronisation terminée : 3 éléments reçus'))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ companyId: 'c1' })
  })

  it('shows the errors of a failed sync on the page', async () => {
    syncReply = { status: 200, body: { success: false, totalItemsSynced: 0, errors: ['Qonto : clé refusée', 'Ponto : accès expiré'] } }
    const user = userEvent.setup()
    render(<BankingPage />)
    await user.click(await screen.findByRole('button', { name: /Synchroniser/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Qonto : clé refusée, Ponto : accès expiré'))
    expect(await screen.findByText('Qonto : clé refusée, Ponto : accès expiré')).toBeInTheDocument()
  })

  it('renames an account, an empty name going back to the bank name', async () => {
    const user = userEvent.setup()
    render(<BankingPage />)
    const list = await screen.findByRole('list', { name: 'Comptes bancaires' })
    await user.click(within(list).getByRole('button', { name: 'Renommer Compte courant' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), '   ')
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Nom d'affichage mis à jour"))
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ displayName: null })
  })

  const helloAsso = (id: string, name: string, ledgerAccountCode: string | null) =>
    account(id, name, { ledgerAccountCode, bankConnection: { id: `bc-${id}`, provider: 'HELLOASSO', status: 'active' } })

  /** The account as the phone list and the desktop table show it. */
  const shownTwice = async (name: string) => {
    const list = await screen.findByRole('list', { name: 'Comptes bancaires' })
    return [
      within(list).getByText(name).closest('li') as HTMLElement,
      within(screen.getByRole('table')).getByText(name).closest('tr') as HTMLElement,
    ]
  }

  it('shows the ledger account of HelloAsso as text, without a select', async () => {
    accounts = [helloAsso('h1', 'Les Amis du quartier', '467100')]
    render(<BankingPage />)
    for (const row of await shownTwice('Les Amis du quartier')) {
      expect(within(row).queryByRole('combobox')).not.toBeInTheDocument()
      const code = within(row).getByText('467100')
      expect(code).toHaveClass('font-mono', 'text-xs')
      expect(code.parentElement).toHaveTextContent('Compte comptable de Les Amis du quartier : 467100')
    }
  })

  it('says « Non associé » for a HelloAsso account without a ledger account', async () => {
    accounts = [helloAsso('h1', 'Les Amis du quartier', null)]
    render(<BankingPage />)
    for (const row of await shownTwice('Les Amis du quartier')) {
      expect(within(row).queryByRole('combobox')).not.toBeInTheDocument()
      expect(row).toHaveTextContent('Non associé')
    }
  })

  it('keeps the select of the other accounts, with their choices', async () => {
    accounts = [
      account('a1', 'Compte courant', {}),
      account('s1', 'Solde Stripe', { ledgerAccountCode: '467200', bankConnection: { id: 'bc-s', provider: 'STRIPE', status: 'active' } }),
      helloAsso('h1', 'Les Amis du quartier', '467100'),
    ]
    render(<BankingPage />)
    for (const [name, choice] of [['Compte courant', '512000'], ['Solde Stripe', '467200']]) {
      for (const row of await shownTwice(name)) {
        const select = within(row).getByRole('combobox', { name: `Compte comptable de ${name}` })
        expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([choice])
      }
    }
  })

  const accountsCard = () => screen.getByText('Comptes', { selector: '[data-slot="card-title"]' }).closest('[data-slot="card-header"]') as HTMLElement

  it('describes each ledger account without saying that all of them are 512 accounts', async () => {
    render(<BankingPage />)
    await screen.findByRole('list', { name: 'Comptes bancaires' })
    expect(screen.getByText('Vos comptes bancaires, leur connexion à la banque et le compte comptable de chacun.')).toBeInTheDocument()
    expect(accountsCard().textContent?.replace(/\u00a0/g, ' ')).toBe(
      "ComptesAssociez chaque compte à son compte comptable (512 pour une banque) : ses opérations y seront enregistrées. Suspendez la synchronisation d'un compte dont vous ne voulez pas recevoir les opérations.",
    )
  })

  it('says that Kledg chooses the account of HelloAsso, when one is listed', async () => {
    accounts = [account('a1', 'Compte courant', {}), helloAsso('h1', 'Les Amis du quartier', '467100')]
    render(<BankingPage />)
    await screen.findByRole('list', { name: 'Comptes bancaires' })
    expect(accountsCard().textContent?.replace(/\u00a0/g, ' ')).toBe(
      "ComptesAssociez chaque compte à son compte comptable (512 pour une banque) : ses opérations y seront enregistrées. Celui de HelloAsso est choisi par Kledg et ne se change pas. Suspendez la synchronisation d'un compte dont vous ne voulez pas recevoir les opérations.",
    )
  })

  it('lets a role that may not manage the bank consult and sync, not rename', async () => {
    access.manage = false
    render(<BankingPage />)
    const list = await screen.findByRole('list', { name: 'Comptes bancaires' })
    expect(within(list).getByRole('button', { name: 'Renommer Compte courant' })).toBeDisabled()
    expect(screen.getByRole('note')).toHaveTextContent("Votre rôle (Comptable) permet de consulter les comptes, d'importer des relevés et de synchroniser les banques connectées.")
    expect(screen.getByRole('note')).toHaveTextContent("(nom, compte comptable, synchronisation, clé d'accès)")
    expect(screen.getByRole('button', { name: /Synchroniser/ })).toBeEnabled()
  })

  describe('HelloAsso payouts', () => {
    const helloAsso = account('h', 'HelloAsso', { ledgerAccountCode: '467150', bankConnection: { id: 'bc-h', provider: 'HELLOASSO', status: 'active' } })
    const payout = { id: 'p1', externalId: '1', paidOn: '2026-12-15', status: 'to_check', expected: 320, booked: 290, received: 320 }
    const payoutRequests = () =>
      fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/banking/helloasso/payouts'))
    const card = () => screen.queryByText('Versements HelloAsso')

    it('shows nothing and reads nothing without a HelloAsso connection', async () => {
      render(<BankingPage />)
      await screen.findByRole('list', { name: 'Comptes bancaires' })

      expect(card()).not.toBeInTheDocument()
      expect(payoutRequests()).toEqual([])
    })

    it('lists the payouts last on the page, naming the account of HelloAsso', async () => {
      accounts = [...ACCOUNTS, helloAsso]
      connections = [QONTO, HELLOASSO]
      payouts = [payout]
      render(<BankingPage />)

      const list = await screen.findByRole('list', { name: 'Versements HelloAsso' })
      expect(list).toHaveTextContent('contrôlez le compte 467150 dans Lettrage')
      const accountsList = screen.getByRole('list', { name: 'Comptes bancaires' })
      expect(accountsList.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(payoutRequests()).toEqual(['/api/banking/helloasso/payouts?companyId=c1'])
    })

    it('names the account 467100 when the page holds no HelloAsso account', async () => {
      connections = [HELLOASSO]
      payouts = [payout]
      render(<BankingPage />)

      expect(await screen.findByRole('list', { name: 'Versements HelloAsso' })).toHaveTextContent('contrôlez le compte 467100 dans Lettrage')
    })

    it('reads the payouts again after the page reloads its accounts', async () => {
      const user = userEvent.setup()
      accounts = [helloAsso]
      connections = [HELLOASSO]
      payouts = [payout]
      render(<BankingPage />)
      await screen.findByRole('list', { name: 'Versements HelloAsso' })

      await user.click(screen.getByRole('button', { name: 'Synchroniser' }))

      await waitFor(() => expect(payoutRequests()).toHaveLength(2))
    })

    it('shows no card for a disconnected HelloAsso without payouts', async () => {
      connections = [DISCONNECTED_HELLOASSO]
      render(<BankingPage />)
      await waitFor(() => expect(payoutRequests()).toHaveLength(1))

      expect(card()).not.toBeInTheDocument()
    })
  })
})
