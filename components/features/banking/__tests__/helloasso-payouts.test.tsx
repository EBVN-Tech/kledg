/**
 * Card « Versements HelloAsso » of the bank page: each payout, where its
 * lettering stands and what the treasurer has to do. The statuses come from
 * GET /api/banking/helloasso/payouts, whose rules are tested with the service.
 * fetch is mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { HelloAssoPayoutStatus, HelloAssoPayoutSummary } from '@/lib/banking/helloasso-lettering.service'
import { HelloAssoPayouts, type HelloAssoPayoutsProps } from '../helloasso-payouts'

const payout = (paidOn: string, status: HelloAssoPayoutStatus, overrides: Partial<HelloAssoPayoutSummary> = {}): HelloAssoPayoutSummary => ({
  id: `p-${paidOn}`,
  externalId: `x-${paidOn}`,
  paidOn,
  status,
  expected: 320,
  booked: 290,
  received: 320,
  ...overrides,
})

const exact = { normalizer: (text: string) => text }
const norm = (text: string | null | undefined) => (text ?? '').replace(/\s/g, ' ')

let payouts: HelloAssoPayoutSummary[]
let fetchMock: ReturnType<typeof vi.fn>
const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  payouts = []
  fetchMock = vi.fn(async () => respond(200, { payouts }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const card = (props: Partial<HelloAssoPayoutsProps> = {}) => (
  <HelloAssoPayouts companyId="c1" connected ledgerAccountCode="467150" reloadOn={0} {...props} />
)

const table = () => screen.findByRole('table')

/** The table row of the payout paid on a day written as on screen. */
const rowOf = async (day: string) => within(await table()).getByText(day).closest('tr') as HTMLElement

const linksOf = (element: HTMLElement) =>
  within(element)
    .queryAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])

const amountsOf = (element: HTMLElement) =>
  within(element)
    .queryAllByRole('term')
    .map((term) => [term.textContent, norm(term.nextElementSibling?.textContent)])

describe('HelloAsso payouts', () => {
  it('reads the payouts of the company', async () => {
    payouts = [payout('2026-12-15', 'waiting_transfer')]
    render(card())

    await table()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/banking/helloasso/payouts?companyId=c1'])
  })

  it.each([
    {
      status: 'waiting_transfer' as const,
      badge: 'Virement attendu',
      tone: 'info',
      advice:
        "Rien à faire pour l'instant\u00a0: le virement n'est pas encore dans Kledg. S'il figure déjà sur votre relevé de banque, synchronisez ce compte ou importez le relevé.",
      links: [],
    },
    {
      status: 'waiting_validation' as const,
      badge: 'Lettrage en attente',
      tone: 'warning',
      advice:
        'Validez ses écritures encore en brouillon, puis lancez «\u00a0Synchroniser la banque\u00a0». Si tout est déjà validé, lancez-la seulement.',
      links: [['Voir les brouillons', '/c1/entries?statut=brouillon']],
    },
    {
      status: 'cross_year' as const,
      badge: 'Sur deux exercices',
      tone: 'info',
      advice:
        "Ses écritures sont sur deux exercices, Kledg ne peut pas les lettrer ensemble. Une fois l'écriture d'ouverture (à-nouveaux) passée, lettrez à la main ce qui reste sur le compte 467150. Ce statut reste affiché ensuite.",
      links: [['Ouvrir Lettrage', '/c1/lettering']],
    },
    {
      status: 'to_check' as const,
      badge: 'À vérifier',
      tone: 'warning',
      advice:
        "Kledg n'a pas pu lettrer ce versement. Comparez ces montants, puis traitez les lignes HelloAsso à rapprocher. S'il n'en reste aucune, contrôlez le compte 467150 dans Lettrage.",
      links: [
        ['Voir les lignes à rapprocher', '/c1/reconciliation'],
        ['Ouvrir Lettrage', '/c1/lettering'],
      ],
    },
  ])('says where a $status payout stands and what to do', async ({ status, badge, tone, advice, links }) => {
    payouts = [payout('2026-12-15', status)]
    render(card())

    const row = await rowOf('15/12/2026')
    expect(within(row).getByText(badge).closest('[data-slot="status-badge"]')).toHaveAttribute('data-tone', tone)
    expect(within(row).getByText(advice, exact)).toBeInTheDocument()
    expect(linksOf(row)).toEqual(links)
    expect(norm(row.querySelector('[data-slot="amount"]')?.textContent)).toBe('320,00 €')
  })

  it.each([
    { name: 'that differ', amounts: { expected: 320, booked: 290, received: 300 }, shown: ['320,00 €', '290,00 €', '300,00 €'] },
    { name: 'that are equal', amounts: { expected: 320, booked: 320, received: 320 }, shown: ['320,00 €', '320,00 €', '320,00 €'] },
    { name: 'without a transfer', amounts: { expected: 320, booked: 0, received: null }, shown: ['320,00 €', '0,00 €', 'Aucun virement identifié'] },
  ])('shows the three labelled amounts of a payout to check, $name', async ({ amounts, shown }) => {
    payouts = [payout('2026-12-15', 'to_check', amounts)]
    render(card())

    expect(amountsOf(await rowOf('15/12/2026'))).toEqual([
      ['Versé par HelloAsso', shown[0]],
      ['Comptabilisé dans Kledg', shown[1]],
      ['Reçu en banque', shown[2]],
    ])
  })

  it('shows the amounts of a payout to check only', async () => {
    payouts = [
      payout('2026-12-15', 'waiting_transfer'),
      payout('2026-12-08', 'waiting_validation'),
      payout('2026-12-01', 'cross_year'),
    ]
    render(card())

    expect(amountsOf(await table())).toEqual([])
    expect(within(await table()).getAllByRole('row')).toHaveLength(4)
  })

  it('gives phones the same content as a list', async () => {
    payouts = [payout('2026-12-15', 'to_check')]
    render(card())

    const item = within(await screen.findByRole('list', { name: 'Versements HelloAsso' })).getByRole('listitem')
    expect(item).toHaveTextContent('15/12/2026')
    expect(item).toHaveTextContent('À vérifier')
    expect(amountsOf(item)).toHaveLength(3)
    expect(linksOf(item)).toHaveLength(2)
  })

  it('never says « Actualiser », « payout » nor « reversement »', async () => {
    payouts = [
      payout('2026-12-15', 'waiting_transfer'),
      payout('2026-12-08', 'waiting_validation'),
      payout('2026-12-01', 'cross_year'),
      payout('2026-11-15', 'to_check'),
    ]
    const { container } = render(card())

    await table()
    expect(container).toHaveTextContent('Synchroniser la banque')
    expect(container.textContent).not.toMatch(/actualiser|payout|reversement/i)
  })

  const days = async () =>
    within(await table())
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.querySelector('time')?.textContent)
  const filter = () => screen.getByRole('radiogroup', { name: 'Versements affichés' })
  const choices = () => within(filter()).getAllByRole('radio').map((option) => norm(option.textContent))
  const HISTORY = () => [
    payout('2026-12-15', 'waiting_transfer'),
    payout('2026-12-01', 'lettered'),
    payout('2026-11-15', 'to_check'),
    payout('2026-11-01', 'lettered'),
  ]

  it('opens on the payouts not lettered, in the order of the API, with both counts', async () => {
    payouts = HISTORY()
    render(card())

    expect(await days()).toEqual(['15/12/2026', '15/11/2026'])
    expect(choices()).toEqual(['Non lettrés 2', 'Tous 4'])
    expect(within(filter()).getByRole('radio', { name: /Non lettrés/ })).toBeChecked()
  })

  it('adds the lettered payouts with « Tous »', async () => {
    const user = userEvent.setup()
    payouts = HISTORY()
    render(card())
    await table()

    await user.click(within(filter()).getByRole('radio', { name: /Tous/ }))

    expect(await days()).toEqual(['15/12/2026', '01/12/2026', '15/11/2026', '01/11/2026'])
    const row = await rowOf('01/12/2026')
    expect(within(row).getByText('Lettré').closest('[data-slot="status-badge"]')).toHaveAttribute('data-tone', 'success')
    expect(within(row).getByText('Rien à faire.', exact)).toBeInTheDocument()
    expect(linksOf(row)).toEqual([])
    expect(amountsOf(row)).toEqual([])
  })

  it('says that every payout is lettered, and « Tous » lists them', async () => {
    const user = userEvent.setup()
    payouts = [payout('2026-12-01', 'lettered')]
    render(card())

    expect(await screen.findByText('Tous les versements affichés par Kledg sont lettrés.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(choices()).toEqual(['Non lettrés 0', 'Tous 1'])

    await user.click(within(filter()).getByRole('radio', { name: /Tous/ }))

    expect(await days()).toEqual(['01/12/2026'])
  })

  it('says how payouts arrive when there is none, without a filter', async () => {
    render(card())

    expect(await screen.findByRole('heading', { name: "Aucun versement HelloAsso pour l'instant" })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Les versements faits à partir de la date de bascule apparaissent ici après «\u00a0Synchroniser la banque\u00a0».',
        exact,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Versements affichés' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it.each([
    { count: 100, shown: true },
    { count: 99, shown: false },
  ])('says that only the most recent are shown with $count payouts: $shown', async ({ count, shown }) => {
    payouts = Array.from({ length: count }, (_, i) => payout('2026-12-15', 'waiting_transfer', { id: `p${i}` }))
    render(card())
    await table()

    expect(screen.queryByText('Kledg affiche les 100 versements les plus récents.') !== null).toBe(shown)
  })

  it('explains « Lettrage » with the ledger account of HelloAsso', async () => {
    const user = userEvent.setup()
    render(card())

    await user.click(await screen.findByRole('button', { name: 'Aide\u00a0: Lettrage' }))

    expect(
      screen.getByText(
        "Lettrer un versement, c'est relier dans la comptabilité le virement reçu en banque aux paiements qu'il regroupe. Le compte HelloAsso (467150) est alors soldé pour ces paiements.",
      ),
    ).toBeInTheDocument()
  })

  it('keeps an amount of more than a million on one line', async () => {
    payouts = [payout('2026-12-15', 'to_check', { expected: 1234567.89, booked: 1234567.89, received: 1234567.89 })]
    render(card())

    const row = await rowOf('15/12/2026')
    const amounts = [...row.querySelectorAll('[data-slot="amount"]')]
    expect(amounts.map((amount) => norm(amount.textContent))).toEqual(Array(4).fill('1 234 567,89 €'))
    for (const amount of amounts) expect(amount).toHaveClass('whitespace-nowrap')
  })

  const ERROR = "Les versements HelloAsso n'ont pas pu être chargés. Réessayez avec «\u00a0Recharger la liste\u00a0»."
  const UP_TO_DATE = 'Liste des versements à jour.'
  const title = () => screen.queryByText('Versements HelloAsso')
  const reload = () => screen.getByRole('button', { name: 'Recharger la liste' })
  /** A request that stays pending until the test answers it. */
  const pending = () => {
    let answer: (response: Response) => void = () => {}
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)))
    return (list: HelloAssoPayoutSummary[]) => answer(respond(200, { payouts: list }))
  }

  it('shows the title and three skeleton rows, busy, during the first load', async () => {
    const answer = pending()
    const { container } = render(card())

    expect(title()).toBeInTheDocument()
    expect(container.querySelector('[aria-busy="true"]')?.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Recharger la liste' })).not.toBeInTheDocument()

    answer([payout('2026-12-15', 'waiting_transfer')])

    await table()
    expect(container.querySelector('[aria-busy="true"]')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it.each([
    { name: 'the server answers an error', fail: () => fetchMock.mockImplementationOnce(async () => respond(500, { error: 'boom' })) },
    { name: 'the server cannot be reached', fail: () => fetchMock.mockImplementationOnce(async () => Promise.reject(new TypeError('offline'))) },
    { name: 'the answer is not a list of payouts', fail: () => fetchMock.mockImplementationOnce(async () => respond(200, { payouts: [{ id: 'p' }] })) },
  ])('says so when $name, and reloads on demand', async ({ fail }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    fail()
    payouts = [payout('2026-12-15', 'waiting_transfer')]
    render(card())

    expect(await screen.findByRole('alert')).toHaveTextContent(norm(ERROR))
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    await user.click(reload())

    await table()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the list during a reload, then says it is up to date', async () => {
    const user = userEvent.setup()
    payouts = [payout('2026-12-15', 'waiting_transfer')]
    render(card())
    await table()
    const answer = pending()

    await user.click(reload())

    expect(reload()).toBeDisabled()
    expect(reload()).toHaveAttribute('aria-busy', 'true')
    expect(await days()).toEqual(['15/12/2026'])
    expect(screen.getByRole('status')).toBeEmptyDOMElement()

    answer([payout('2026-12-20', 'waiting_validation'), payout('2026-12-15', 'waiting_transfer')])

    expect(await screen.findByText(UP_TO_DATE)).toHaveAttribute('role', 'status')
    expect(await days()).toEqual(['20/12/2026', '15/12/2026'])
    expect(reload()).toBeEnabled()
  })

  it('keeps the list under the message of a failed reload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    payouts = [payout('2026-12-15', 'waiting_transfer')]
    render(card())
    await table()
    fetchMock.mockImplementationOnce(async () => respond(500, {}))

    await user.click(reload())

    expect(await screen.findByRole('alert')).toHaveTextContent(norm(ERROR))
    expect(await days()).toEqual(['15/12/2026'])
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('reads the list again when asked to, and ignores an older answer that arrives late', async () => {
    const late = pending()
    const { rerender } = render(card({ reloadOn: 1 }))
    payouts = [payout('2026-12-20', 'waiting_transfer')]

    rerender(card({ reloadOn: 2 }))
    expect(await days()).toEqual(['20/12/2026'])
    late([payout('2026-12-01', 'waiting_transfer')])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await days()).toEqual(['20/12/2026'])
  })

  describe('after « Déconnecter »', () => {
    it('shows nothing while loading, nor without any payout', async () => {
      const answer = pending()
      const { container } = render(card({ connected: false }))

      expect(container).toBeEmptyDOMElement()

      answer([])
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(container).toBeEmptyDOMElement()
    })

    it('still shows the payouts to settle', async () => {
      payouts = [payout('2026-12-15', 'to_check')]
      render(card({ connected: false }))

      expect(await rowOf('15/12/2026')).toHaveTextContent('À vérifier')
      expect(title()).toBeInTheDocument()
    })

    it('says so when the payouts cannot be read, rather than showing nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      fetchMock.mockImplementationOnce(async () => respond(500, {}))
      render(card({ connected: false }))

      expect(await screen.findByRole('alert')).toHaveTextContent(norm(ERROR))
    })
  })

  it('reaches the help, the reload, the filter and every link with Tab, in that order', async () => {
    const user = userEvent.setup()
    payouts = [payout('2026-12-15', 'to_check')]
    render(card())
    await table()

    const reached: string[] = []
    for (let i = 0; i < 7; i++) {
      await user.tab()
      const element = document.activeElement as HTMLElement
      reached.push(norm(element.getAttribute('aria-label') ?? element.textContent))
    }

    const links = ['Voir les lignes à rapprocher', 'Ouvrir Lettrage']
    // The list of small screens, then the table: CSS shows one of the two
    expect(reached).toEqual(['Aide : Lettrage', 'Recharger la liste', 'Non lettrés 1', ...links, ...links])
  })
})

