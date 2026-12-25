/**
 * "Ressources étrangères" page (UX spec of KL-245): its states, the groups and
 * totals as the API gives them (décret n° 2021-1812 art. 3 and 4; ANC 2018-06
 * art. 434-3), the rows left out of the totals, the links to the entries and
 * the rights. Data shaped like GET /api/foreign-resources.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { DRAFT_GIFT, FY26, GIFT, LENDING, REVERSED_GIFT, VIEWER, installFetch, json, named, overview, plain, renderPage, renderWithAccess, serve, state } from './test-support'
import { ForeignResourcesPage } from '../foreign-resources-page'
import { grantedPermissions } from '@/lib/rbac/granted-permissions'

installFetch()

const REFUSAL = "Les ressources de l'étranger ne concernent que les associations qui exercent un culte."
const ADD = "Ajouter un avantage en nature"
const rowText = (row: HTMLElement) => plain(within(row).queryAllByRole('cell').map((cell) => cell.textContent).join(' | '))
const table = () => screen.findByRole('table', { name: named("Ressources de l'étranger, exercice 2026") })

describe('foreign resources page', () => {
  it('shows one h1, the description and a busy skeleton while loading', async () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: "Ressources de l'étranger" })).toBeInTheDocument()
    expect(screen.getByText("L'argent et les avantages en nature reçus de l'étranger pendant l'exercice, regroupés par État. L'annexe des comptes doit les présenter à part.")).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
    await table()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('shows one group per State with its rows and total, then the overall total', async () => {
    renderPage(overview([GIFT, LENDING, DRAFT_GIFT]))
    const groups = within(await table()).getAllByRole('rowgroup').slice(1)
    expect(within(await table()).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Date', 'Personnalité juridique', 'Nature', 'Direct ou indirect', 'Mode de paiement', 'Montant', 'Actions',
    ])
    expect(groups.map((g) => within(g).getAllByRole('row')[0].firstElementChild?.textContent)).toEqual(['États-Unis', 'Suisse', 'Total général'])
    const swiss = within(groups[1]).getAllByRole('row')
    expect(rowText(swiss[1])).toContain('10/03/2026 | Autre personne morale | Don | Direct | Virement bancaire | 500,00 €')
    expect(rowText(swiss[2])).toContain('Du 01/04/2026 au 30/06/2026 | Personne physique | Libéralité ou mise à disposition de biens immobiliers | Indirect | -Sans mode de paiement | 1 200,00 €')
    expect(plain(swiss[3].textContent)).toBe('Total Suisse1 700,00 €')
    expect(plain(within(groups[2]).getByRole('row').textContent)).toBe('Total général1 700,00 €')
  })

  it('shows the amounts and the order of the API unchanged, without summing the rows itself', async () => {
    const read = overview([GIFT, DRAFT_GIFT], { totalCents: 999_900 })
    const [us, ch] = read.report!.groups
    read.report!.groups = [{ ...ch, totalCents: 111_100 }, us]
    renderPage(read)
    const groups = within(await table()).getAllByRole('rowgroup').slice(1)
    expect(plain(groups[0].textContent)).toContain('Suisse')
    expect(plain(groups[0].textContent)).toContain('Total Suisse1 111,00 €')
    expect(plain(groups[2].textContent)).toBe('Total général9 999,00 €')
  })

  it('says why a draft and a reversed row are out of the totals, and counts the drafts in a banner', async () => {
    renderPage(overview([GIFT, DRAFT_GIFT, REVERSED_GIFT]))
    await table()
    expect(screen.getByText(named('Non comptée : écriture en brouillon'))).toBeInTheDocument()
    expect(screen.getByText(named('Non comptée : écriture contre-passée'))).toBeInTheDocument()
    expect(screen.getByText(named("1 ressource ne compte pas dans les totaux : son écriture est en brouillon. Validez l'écriture pour qu'elle compte."))).toBeInTheDocument()
  })

  it('uses the plural banner for several drafts, and no banner without one', async () => {
    const { unmount } = renderPage(overview([DRAFT_GIFT, { ...DRAFT_GIFT, id: 'r5' }]))
    expect(
      await screen.findByText(named('2 ressources ne comptent pas dans les totaux : leurs écritures sont en brouillon. Validez-les pour qu\'elles comptent.')),
    ).toBeInTheDocument()
    unmount()
    state.routes = []
    renderPage(overview([GIFT]))
    await table()
    expect(screen.queryByText(/dans les totaux/)).toBeNull()
  })

  it('links a row with an entry to it, gives no link to a row without one, and names each action after its row', async () => {
    renderPage(overview([GIFT, LENDING]))
    const links = within(await table()).getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/co1/entries/e1')
    expect(plain(links[0].getAttribute('aria-label'))).toBe("Voir l'écriture : Don, Suisse, 10/03/2026, 500,00 €")
    expect(screen.getAllByRole('button', { name: /^Modifier/ }).map((b) => plain(b.getAttribute('aria-label')))).toEqual([
      'Modifier : Don, Suisse, 10/03/2026, 500,00 €',
      'Modifier : Libéralité ou mise à disposition de biens immobiliers, Suisse, Du 01/04/2026 au 30/06/2026, 1 200,00 €',
    ])
    expect(screen.getAllByRole('button', { name: /^Supprimer/ })).toHaveLength(2)
  })

  it('refuses a company with the text of the API, without selector nor action', async () => {
    renderPage({ unsupportedReason: REFUSAL, fiscalYears: [], report: null })
    expect(await screen.findByText(named("Ressources de l'étranger non applicables"))).toBeInTheDocument()
    expect(screen.getByText(REFUSAL)).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says there is no fiscal year and links to the Exercices page', async () => {
    renderPage({ unsupportedReason: null, fiscalYears: [], report: null })
    expect(await screen.findByText('Aucun exercice pour cette association')).toBeInTheDocument()
    expect(screen.getByText(named("Créez un exercice pour enregistrer des ressources de l'étranger."))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Exercices' })).toHaveAttribute('href', '/co1/fiscal-years')
  })

  it('shows a load error with Réessayer and loads again', async () => {
    let attempts = 0
    serve((url) => {
      if (!url.startsWith('/api/foreign-resources?')) return undefined
      attempts += 1
      return attempts === 1 ? json({ error: 'Base indisponible' }, 500) : json(overview())
    })
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    expect(await screen.findByText(named("Les ressources de l'étranger ne se sont pas chargées"))).toBeInTheDocument()
    expect(screen.getByText('Base indisponible')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await table()).toBeInTheDocument()
    expect(attempts).toBe(2)
  })

  it('shows its French message when the server cannot be reached, and Réessayer loads again from the keyboard', async () => {
    let attempts = 0
    serve((url) => {
      if (!url.startsWith('/api/foreign-resources?')) return undefined
      attempts += 1
      return attempts === 1 ? Promise.reject(new TypeError('Failed to fetch')) : json(overview())
    })
    const user = userEvent.setup()
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    expect(await screen.findByText(named("Les ressources de l'étranger ne se sont pas chargées"))).toBeInTheDocument()
    expect(screen.getByText('Réessayez dans un instant.')).toBeInTheDocument()
    expect(screen.queryByText('Failed to fetch')).toBeNull()

    await user.tab()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(await table()).toBeInTheDocument()
  })

  it('shows an empty year with the action to add one and a link to the entries', async () => {
    renderPage(overview([]))
    expect(await screen.findByText(named("Aucune ressource de l'étranger pour l'exercice 2026"))).toBeInTheDocument()
    expect(screen.getByText(named("Pour une somme d'argent, ouvrez son écriture puis « Ajouter » dans la carte « Ressource de l'étranger ». Un avantage en nature s'ajoute ici."))).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: ADD })).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Voir les écritures' })).toHaveAttribute('href', '/co1/entries')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('keeps the actions on a closed year and says the books do not change', async () => {
    renderPage(overview([GIFT], { fiscalYear: { ...FY26, closed: true } }))
    expect(await screen.findByText(named('Cet exercice est clôturé. Vous pouvez encore compléter cette liste : les comptes ne changent pas.'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ADD })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^Modifier/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^Supprimer/ })).toBeEnabled()
  })

  it('renders no add, change or remove control without entries:create, and says why', async () => {
    renderPage(overview([GIFT]), VIEWER())
    await table()
    expect(screen.getByRole('note')).toHaveTextContent("ne permet pas d'ajouter une ressource de l'étranger")
    expect(screen.queryByRole('button', { name: /Ajouter|Modifier|Supprimer/ })).toBeNull()
  })

  it('renders no add action either in the empty state of a read-only member', async () => {
    renderPage(overview([]), VIEWER())
    expect(await screen.findByText(named("Aucune ressource n'est enregistrée pour cet exercice."))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ajouter/ })).toBeNull()
  })

  it('shows the access notice and sends no request without entries:read', async () => {
    renderPage(overview(), grantedPermissions([], false))
    expect(await screen.findByRole('note')).toHaveTextContent("ne permet pas de consulter les ressources de l'étranger")
    expect(state.calls).toEqual([])
  })

  it('reads the year chosen in the selector', async () => {
    renderPage()
    await table()
    await userEvent.click(screen.getByRole('combobox', { name: 'Exercice' }))
    await userEvent.click(await screen.findByRole('option', { name: '2025' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.includes('fiscalYearId=fy25'))).toBe(true))
  })

  it('offers no add action while another year loads: the record would go to the year left behind', async () => {
    serve((url) => (url.includes('fiscalYearId=fy25') ? new Promise<Response>(() => {}) : json(overview())))
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    await table()
    await userEvent.click(screen.getByRole('combobox', { name: 'Exercice' }))
    await userEvent.click(await screen.findByRole('option', { name: '2025' }))
    expect(await screen.findByTestId('resources-skeleton')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: ADD })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('2025')
  })
})
