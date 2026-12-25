/**
 * The connect dialog of HelloAsso (UX spec of KL-241): credentials, cutover
 * date and one account per type of payment. Donations are always booked on
 * 75411 "Dons manuels" (ANC 2018-06, art. 320-2).
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

import { HelloAssoConnectDialog } from '../helloasso-connect-dialog'

/** Testing Library normalises DOM text, not attributes or toast arguments: compare without NBSP. */
const norm = (text: string | null | undefined) => (text ?? '').replace(/[\u202f\u00a0]/g, ' ')

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const ACCOUNTS = [
  { id: 'a-512', code: '512100', label: 'Banque' },
  { id: 'a-7561', code: '7561', label: 'Cotisations sans contrepartie' },
  { id: 'a-7562', code: '7562', label: 'Cotisations avec contrepartie' },
  { id: 'a-707', code: '707000', label: 'Ventes de marchandises' },
]

/** What each route answers; a test replaces the ones it is about. */
const server = {
  accounts: () => json(200, ACCOUNTS),
  verify: () => json(200, { valid: true, organization: { bankAccountsCount: 1 } }),
  create: () => json(200, { integration: { id: 'int-1' }, helloasso: { ledgerAccountCode: '467100', rules: { added: [], kept: [] } } }),
  sync: () => json(200, { success: true, itemsSynced: 4, errors: [] }),
}
const defaults = { ...server }

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  void init
  if (url.startsWith('/api/accounts')) return server.accounts()
  if (url === '/api/integrations/verify') return server.verify()
  if (url === '/api/integrations') return server.create()
  if (url === '/api/integrations/int-1/sync') return server.sync()
  throw new Error(`Unexpected call: ${url}`)
})

/** The calls that send something: the credentials, the connection, the sync. */
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined }))

beforeEach(() => {
  Object.assign(server, defaults)
  vi.stubGlobal('fetch', fetchMock)
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.warning).mockClear()
  vi.mocked(toast.error).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

function renderDialog(props: Partial<React.ComponentProps<typeof HelloAssoConnectDialog>> = {}) {
  const onConnected = vi.fn()
  const onOpenChange = vi.fn()
  const dialog = (open: boolean) => (
    <HelloAssoConnectDialog companyId="co-1" open={open} onOpenChange={onOpenChange} onConnected={onConnected} {...props} />
  )
  const view = render(dialog(true))
  return { onConnected, onOpenChange, setOpen: (open: boolean) => view.rerender(dialog(open)) }
}

const field = {
  clientId: () => screen.getByRole('textbox', { name: "Identifiant de l'API (clientId)" }),
  clientSecret: () => screen.getByLabelText(/^Secret de l'API \(clientSecret\)/),
  slug: () => screen.getByRole('textbox', { name: "Identifiant de l'association" }),
  date: () => screen.getByRole('textbox', { name: 'Date de bascule' }),
}
const submit = (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Connecter HelloAsso' }))

async function fill(user: UserEvent, values: Partial<{ slug: string; date: string }> = {}) {
  await user.type(field.clientId(), ' the-client-id ')
  await user.type(field.clientSecret(), 'the-client-secret')
  await user.type(field.slug(), values.slug ?? 'les-amis-du-parc')
  await user.type(field.date(), values.date ?? '01/03/2026')
}

const connectionConfig = { organizationSlug: 'les-amis-du-parc', cutoverDate: '2026-03-01' }
const credentials = { clientId: 'the-client-id', clientSecret: 'the-client-secret' }

describe('HelloAssoConnectDialog: what is typed', () => {
  it('opens with no date and no account, and asks for the four values before calling anything', async () => {
    const user = userEvent.setup()
    renderDialog()
    expect(screen.getByRole('heading', { name: /Connecter/ })).toBeInTheDocument()
    expect(field.date()).toHaveValue('')

    await submit(user)

    expect(await screen.findByText("Collez l'identifiant de l'API (clientId).")).toBeInTheDocument()
    expect(screen.getByText("Collez le secret de l'API (clientSecret).")).toBeInTheDocument()
    expect(screen.getByText(/^Saisissez l'identifiant de l'association dans HelloAsso/)).toBeInTheDocument()
    expect(screen.getByText('Saisissez la date de bascule.')).toBeInTheDocument()
    expect(field.clientId()).toHaveFocus()
    expect(posts()).toEqual([])
  })

  it('says the cutover date cannot be changed afterwards', () => {
    renderDialog()

    expect(field.date()).toHaveAccessibleDescription(/Cette date ne pourra plus être changée\./)
  })

  it('sends the slug of a pasted page address', async () => {
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user, { slug: 'https://www.helloasso.com/associations/les-amis-du-parc/formulaires/1' })
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(posts()[0]).toEqual({
      url: '/api/integrations/verify',
      body: { companyId: 'co-1', provider: 'HELLOASSO', credentials, config: connectionConfig },
    })
  })

  it.each(['Les-Amis-du-Parc', 'https://www.helloasso.com/associations/Les-Amis-du-Parc'])(
    'sends « %s » in lowercase',
    async (slug) => {
      const user = userEvent.setup()
      const { onConnected } = renderDialog()

      await fill(user, { slug })
      await submit(user)

      await waitFor(() => expect(onConnected).toHaveBeenCalled())
      expect(posts()[0]?.body?.config).toEqual(connectionConfig)
    },
  )

  it.each([
    ["Identifiant de l'API (clientId)", field.clientId],
    ["Identifiant de l'association", field.slug],
  ])('keeps the phone from rewriting « %s »', (_label, input) => {
    renderDialog()

    expect(input()).toHaveAttribute('autocapitalize', 'none')
    expect(input()).toHaveAttribute('autocorrect', 'off')
    expect(input()).toHaveAttribute('spellcheck', 'false')
  })

  it('refuses a date after today in Paris under the date field, without a call', async () => {
    // 30 June, 23:30 UTC: already 1 July in Paris
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-30T23:30:00Z') })
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user, { date: '02/07/2026' })
    await submit(user)

    await waitFor(() => expect(norm(field.date().closest('[data-slot=field]')?.textContent)).toContain(
      "La date de bascule ne peut pas être après aujourd'hui : choisissez aujourd'hui ou une date passée.",
    ))
    expect(posts()).toEqual([])

    await user.clear(field.date())
    await user.type(field.date(), '01/07/2026')
    await submit(user)
    await waitFor(() => expect(onConnected).toHaveBeenCalled())
  })

  it('says an unreadable date is unreadable, without a call', async () => {
    const user = userEvent.setup()
    renderDialog()

    await fill(user, { date: '31/02/2026' })
    await submit(user)

    expect(await screen.findByText(/^Date invalide/)).toBeInTheDocument()
    expect(posts()).toEqual([])
  })
})

describe('HelloAssoConnectDialog: connecting', () => {
  it('checks the key, creates the connection with no account, reads the payments and says so', async () => {
    const user = userEvent.setup()
    const { onConnected } = renderDialog()
    // Without an account, the payments of a type wait: the dialog says so
    expect(screen.getByText(/Sans compte, les paiements de ce type attendent dans Rapprochement/)).toBeInTheDocument()

    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1))
    expect(posts()).toEqual([
      { url: '/api/integrations/verify', body: { companyId: 'co-1', provider: 'HELLOASSO', credentials, config: connectionConfig } },
      {
        url: '/api/integrations',
        body: {
          companyId: 'co-1',
          provider: 'HELLOASSO',
          type: 'BANKING',
          name: 'HelloAsso',
          credentials,
          features: ['BANKING_ACCOUNTS', 'BANKING_TRANSACTIONS'],
          config: { ...connectionConfig, accounts: {} },
        },
      },
      { url: '/api/integrations/int-1/sync', body: undefined },
    ])
    expect(norm(vi.mocked(toast.success).mock.calls[0]?.[0] as string)).toBe(
      'HelloAsso connecté : vos paiements sont lus. « Synchroniser la banque », dans la barre du haut, crée leurs écritures.',
    )
    // A success clears the form, the secret included
    expect(field.clientSecret()).toHaveValue('')
  })
})

describe('HelloAssoConnectDialog: a refusal', () => {
  const dateReason =
    'Un virement HelloAsso du 10/04/2026 est déjà comptabilisé : choisissez une date de bascule après le 10/04/2026.'
  const keyReason = "HelloAsso refuse l'accès : vérifiez l'identifiant et le secret de l'API de l'association."

  /** Nothing is lost on a refusal, the secret included. */
  function expectTypedValuesKept() {
    expect(field.clientId()).toHaveValue(' the-client-id ')
    expect(field.clientSecret()).toHaveValue('the-client-secret')
    expect(field.slug()).toHaveValue('les-amis-du-parc')
    expect(field.date()).toHaveValue('01/03/2026')
  }

  it.each([
    ['the check', () => void (server.verify = () => json(400, { valid: false, error: dateReason, field: 'cutoverDate' })), ['/api/integrations/verify']],
    [
      'the creation',
      () => void (server.create = () => json(409, { error: dateReason, field: 'cutoverDate' })),
      ['/api/integrations/verify', '/api/integrations'],
    ],
  ])('shows a date refused by %s next to the date field, which gets the focus', async (_step, refuse, urls) => {
    refuse()
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user)
    await submit(user)

    await waitFor(() => expect(field.date()).toHaveFocus())
    expect(field.date()).toHaveAccessibleDescription(expect.stringContaining(dateReason))
    expect(field.date()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText("HelloAsso n'est pas connecté")).not.toBeInTheDocument()
    expectTypedValuesKept()
    expect(posts().map((call) => call.url)).toEqual(urls)
    expect(onConnected).not.toHaveBeenCalled()
  })

  it.each([
    ['refused credentials', () => void (server.verify = () => json(400, { valid: false, error: keyReason })), keyReason],
    [
      'a creation refused for another reason',
      () => void (server.create = () => json(409, { error: 'HelloAsso est déjà connecté pour cette société : modifiez la connexion existante.' })),
      'HelloAsso est déjà connecté pour cette société : modifiez la connexion existante.',
    ],
    [
      'an answer without a reason',
      () => void (server.verify = () => new Response('<html>502</html>', { status: 502 })),
      "La vérification n'a pas abouti. Réessayez.",
    ],
    [
      'an unreachable server',
      () =>
        void (server.verify = () => {
          throw new TypeError('Failed to fetch')
        }),
      "La vérification n'a pas abouti. Réessayez.",
    ],
  ])('shows %s in an alert that gets the focus, and nothing under the date', async (_case, refuse, reason) => {
    refuse()
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user)
    await submit(user)

    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(norm(alert.textContent)).toBe(`HelloAsso n'est pas connecté${norm(reason)}`)
    expect(field.date()).not.toHaveAttribute('aria-invalid', 'true')
    expectTypedValuesKept()
    expect(posts().filter((call) => call.url.endsWith('/sync'))).toEqual([])
    expect(onConnected).not.toHaveBeenCalled()
  })

  it('removes the alert when the next submit is stopped by the checks of the browser', async () => {
    server.verify = () => json(400, { valid: false, error: keyReason })
    const user = userEvent.setup()
    renderDialog()
    await fill(user)
    await submit(user)
    expect(await screen.findByRole('alert')).toHaveTextContent("HelloAsso n'est pas connecté")

    await user.clear(field.clientId())
    await submit(user)

    await waitFor(() => expect(field.clientId()).toHaveAccessibleDescription("Collez l'identifiant de l'API (clientId)."))
    expect(screen.queryByText("HelloAsso n'est pas connecté")).not.toBeInTheDocument()
  })
})

describe('HelloAssoConnectDialog: the accounts of the payments', () => {
  const PICKERS = ['Adhésions (facultatif)', 'Billetterie (facultatif)', 'Boutique (facultatif)', 'Autres paiements (facultatif)']
  const picker = (name: string) => screen.getByRole('combobox', { name })
  const sentAccounts = () => (posts().find((call) => call.url === '/api/integrations')?.body?.config as { accounts: unknown }).accounts

  async function choose(user: UserEvent, name: string, option: RegExp) {
    await user.click(picker(name))
    await user.click(await screen.findByRole('option', { name: option }))
  }

  it('shows donations on 75411 as fixed, and one empty picker for each other type', async () => {
    renderDialog()

    expect(screen.getByText('75411 Dons manuels')).toBeInTheDocument()
    expect(screen.getByText(/Compte fixé par le règlement comptable des associations \(ANC 2018-06, art\. 320-2\)/)).toBeInTheDocument()
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toBeInTheDocument())
    expect(screen.getAllByRole('combobox')).toHaveLength(PICKERS.length)
    for (const name of PICKERS) {
      expect(picker(name)).toHaveValue('')
      expect(picker(name)).toHaveAttribute('placeholder', 'Choisir un compte')
    }
    expect(screen.getByRole('group', { name: 'Comptes des paiements' })).toHaveAccessibleDescription(
      /Sans compte.*7561\s«\sCotisations sans contrepartie\s».*7562\s«\sCotisations avec contrepartie\s»/,
    )
    expect(screen.queryByText(/HelloAsso a déjà été connecté/)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts?companyId=co-1')
  })

  it('marks the pickers busy while the accounts load', async () => {
    renderDialog()
    const busy = () => document.querySelectorAll('[aria-busy="true"]')
    expect(busy()).toHaveLength(4)

    await waitFor(() => expect(busy()).toHaveLength(0))
  })

  it('lists the accounts of class 7 and sends the code of the chosen one', async () => {
    const user = userEvent.setup()
    const { onConnected } = renderDialog()
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toBeInTheDocument())

    await user.click(picker('Adhésions (facultatif)'))
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Aucun compte',
      '7561-Cotisations sans contrepartie',
      '7562-Cotisations avec contrepartie',
      '707000-Ventes de marchandises',
    ])
    await user.click(screen.getByRole('option', { name: /7562/ }))
    await choose(user, 'Boutique (facultatif)', /707000/)
    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(sentAccounts()).toEqual({ membership: '7562', shop: '707000' })
  })

  it('clears a choice with « Aucun compte »', async () => {
    const user = userEvent.setup()
    const { onConnected } = renderDialog()
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toBeInTheDocument())

    await choose(user, 'Adhésions (facultatif)', /7561/)
    expect(picker('Adhésions (facultatif)')).toHaveValue('7561 - Cotisations sans contrepartie')
    await choose(user, 'Adhésions (facultatif)', /Aucun compte/)
    expect(picker('Adhésions (facultatif)')).toHaveValue('Aucun compte')
    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(sentAccounts()).toEqual({})
  })

  it('says when the accounts cannot be loaded, offers to retry and still connects', async () => {
    server.accounts = () => json(500, { error: 'Erreur interne' })
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    expect(
      await screen.findByText("Les comptes n'ont pas pu être chargés. Réessayez, ou connectez HelloAsso sans compte."),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    await fill(user)
    await submit(user)
    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(sentAccounts()).toEqual({})

    server.accounts = defaults.accounts
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toBeInTheDocument())
  })

  /** An account is chosen, the dialog is closed, and the accounts cannot be loaded when it opens again. */
  async function chooseThenReopenWithoutAccounts(user: UserEvent) {
    const view = renderDialog()
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toBeInTheDocument())
    await choose(user, 'Adhésions (facultatif)', /7561/)
    server.accounts = () => json(500, { error: 'Erreur interne' })
    view.setOpen(false)
    view.setOpen(true)
    await screen.findByText("Les comptes n'ont pas pu être chargés. Réessayez, ou connectez HelloAsso sans compte.")
    return view
  }

  it('connects with no account when the accounts chosen before cannot be loaded again', async () => {
    const user = userEvent.setup()
    const { onConnected } = await chooseThenReopenWithoutAccounts(user)

    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(sentAccounts()).toEqual({})
  })

  it('shows and sends the account chosen before once a retry loads the accounts', async () => {
    const user = userEvent.setup()
    const { onConnected } = await chooseThenReopenWithoutAccounts(user)

    server.accounts = defaults.accounts
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(picker('Adhésions (facultatif)')).toHaveValue('7561 - Cotisations sans contrepartie'))
    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(sentAccounts()).toEqual({ membership: '7561' })
  })

  it('says that a type left without an account keeps its rule when HelloAsso was connected before', () => {
    renderDialog({ connectedBefore: true })

    expect(
      screen.getByText(/HelloAsso a déjà été connecté : un type laissé sans compte garde la règle qu'il a déjà\./),
    ).toBeInTheDocument()
  })
})

describe('HelloAssoConnectDialog: after the connection', () => {
  const syncFailed = 'HelloAsso connecté. La première synchronisation a échoué : relancez-la depuis la page des comptes.'

  it.each([
    ['answers 200 with success: false', () => json(200, { success: false, itemsSynced: 0, errors: ['Compte HelloAsso : indisponible'] })],
    ['fails', () => json(500, { error: 'Erreur interne' })],
  ])('warns, without announcing a success, when the first synchronisation %s', async (_case, sync) => {
    server.sync = sync
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    expect(norm(vi.mocked(toast.warning).mock.calls[0]?.[0] as string)).toBe(syncFailed)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('names the rules the chosen account was not applied to, in a warning that stays', async () => {
    server.create = () =>
      json(200, { integration: { id: 'int-1' }, helloasso: { rules: { added: [], kept: ['Adhésions HelloAsso', 'Boutique HelloAsso'] } } })
    const user = userEvent.setup()
    const { onConnected } = renderDialog()

    await fill(user)
    await submit(user)

    await waitFor(() => expect(onConnected).toHaveBeenCalled())
    const [message, options] = vi.mocked(toast.warning).mock.calls[0] ?? []
    expect(norm(message as string)).toBe(
      "Le compte choisi n'a pas été appliqué à ces règles : Adhésions HelloAsso, Boutique HelloAsso. Modifiez-les dans Règles d'affectation.",
    )
    expect(options).toEqual({ duration: Infinity })
  })
})

describe('HelloAssoConnectDialog: closing and keyboard', () => {
  it('keeps what was typed when closed and reopened', async () => {
    const user = userEvent.setup()
    const { onOpenChange, setOpen } = renderDialog()
    await fill(user)

    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
    setOpen(false)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    setOpen(true)

    expect(field.clientId()).toHaveValue(' the-client-id ')
    expect(field.clientSecret()).toHaveValue('the-client-secret')
    expect(field.slug()).toHaveValue('les-amis-du-parc')
    expect(field.date()).toHaveValue('01/03/2026')
  })

  it('does not close while submitting', async () => {
    let answer: (response: Response) => void = () => {}
    server.verify = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response
    const user = userEvent.setup()
    const { onOpenChange, onConnected } = renderDialog()
    expect(screen.getByRole('status')).toHaveTextContent('')
    await fill(user)
    await submit(user)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Annuler' })).toBeDisabled())
    expect(screen.getByRole('status')).toHaveTextContent('Kledg lit vos paiements HelloAsso. Gardez cette fenêtre ouverte.')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(onOpenChange).not.toHaveBeenCalled()

    answer(json(200, { valid: true }))
    await waitFor(() => expect(onConnected).toHaveBeenCalled())
  })

  it('closes only the open list on Escape in a picker', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = renderDialog()
    await user.click(await screen.findByRole('combobox', { name: 'Adhésions (facultatif)' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('reaches every control by Tab, in reading order', async () => {
    const user = userEvent.setup()
    renderDialog()
    await screen.findByRole('combobox', { name: 'Adhésions (facultatif)' })
    const order = [
      screen.getByRole('link', { name: 'Où trouver la clé API' }),
      field.clientId(),
      field.clientSecret(),
      field.slug(),
      field.date(),
      screen.getByRole('button', { name: 'Choisir dans le calendrier' }),
      screen.getByRole('combobox', { name: 'Adhésions (facultatif)' }),
      screen.getByRole('combobox', { name: 'Billetterie (facultatif)' }),
      screen.getByRole('combobox', { name: 'Boutique (facultatif)' }),
      screen.getByRole('combobox', { name: 'Autres paiements (facultatif)' }),
      screen.getByRole('button', { name: 'Annuler' }),
      screen.getByRole('button', { name: 'Connecter HelloAsso' }),
    ]
    order[0].focus()

    for (const [index, control] of order.entries()) {
      expect(control, `step ${index}`).toHaveFocus()
      // Leaving a picker closes its list, which opens on focus
      await user.tab()
    }
  })
})
