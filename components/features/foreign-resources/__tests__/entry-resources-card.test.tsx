/**
 * The "Ressource de l'étranger" card of an entry (UX spec of KL-245): who sees
 * it, what it lists, what is left to record and the dialog prefilled with the
 * entry. Data shaped like GET /api/foreign-resources?entryId=.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { grantedPermissions } from '@/lib/rbac/granted-permissions'
import { EntryForeignResourcesCard } from '../entry-resources-card'
import { ADMIN, DRAFT_GIFT, GIFT, VIEWER, choose, chooseState, dialog, installFetch, json, named, overview, plain, radio, renderWithAccess, serve, serveList, state, writes } from './test-support'

installFetch()

const ENTRY = { id: 'e1', number: '2026-00042', status: 'validated' as const, date: '2026-03-10' }
/** An entry of 800,00 € at the debit with 500,00 € recorded on it. */
const read = (entryLeftCents = 30_000, resources = [GIFT]) => overview(resources, { entryLeftCents })

const card = (permissions = ADMIN(), entry: Parameters<typeof EntryForeignResourcesCard>[0]['entry'] = ENTRY) =>
  renderWithAccess(<EntryForeignResourcesCard companyId="co1" entry={entry} />, permissions)
const title = () => screen.findByText(named("Ressource de l'étranger"))
const addButton = () => screen.getByRole('button', { name: 'Ajouter' })

describe('entry card', () => {
  it('asks for the records of the entry, lists them without totals nor link, and says what is left', async () => {
    serveList(() => read())
    card()
    expect(await title()).toBeInTheDocument()
    expect(state.calls[0].url).toBe('/api/foreign-resources?companyId=co1&entryId=e1')
    expect(screen.getByText(named("L'annexe des comptes doit présenter à part les ressources reçues de l'étranger. Indiquez ici celles de cette écriture."))).toBeInTheDocument()
    const table = screen.getByRole('table', { name: named("Ressources de l'étranger de cette écriture") })
    expect(plain(table.textContent)).toContain('Don')
    expect(within(table).queryByText(/Total/)).toBeNull()
    expect(within(table).queryByRole('link')).toBeNull()
    expect(screen.getByText(named('Reste à enregistrer sur cette écriture : 300,00 €'))).toBeInTheDocument()
  })

  it('says there is nothing on the entry yet', async () => {
    serveList(() => read(80_000, []))
    card()
    expect(await screen.findByText(named("Aucune ressource de l'étranger sur cette écriture."))).toBeInTheDocument()
    expect(addButton()).toBeEnabled()
  })

  it('draws nothing while loading, then nothing for a company that is not concerned', async () => {
    let answer: (response: Response) => void = () => {}
    serve(() => new Promise<Response>((resolve) => (answer = resolve)))
    const { container } = card()
    await waitFor(() => expect(state.calls).toHaveLength(1))
    expect(container).toBeEmptyDOMElement()
    answer(json({ unsupportedReason: 'Non concernée.', fiscalYears: [], report: null }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a load error with Réessayer', async () => {
    let attempts = 0
    serve(() => {
      attempts += 1
      return attempts === 1 ? json({ error: 'Base indisponible' }, 500) : json(read())
    })
    card()
    expect(await screen.findByText(named("Les ressources de l'étranger ne se sont pas chargées."))).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
  })

  it('opens the dialog with the date of the entry and the amount left, and records on the entry in its year', async () => {
    const past = overview([], { entryLeftCents: 30_000, fiscalYear: { id: 'fy25', year: 2025, startDate: '2025-01-01', endDate: '2025-12-31', closed: false } })
    serveList(() => past)
    serve((url, method) => (method === 'POST' ? json({ id: 'r9' }, 201) : undefined))
    card(ADMIN(), { ...ENTRY, date: '2025-03-10' })
    await title()
    const user = userEvent.setup()
    await user.click(addButton())
    expect(within(dialog()).getByRole('textbox', { name: 'Date' })).toHaveValue('10/03/2025')
    expect(within(dialog()).getByRole('textbox', { name: 'Montant' })).toHaveValue('300,00')
    await user.click(radio('Personne physique'))
    await chooseState('Suisse')
    await choose('Nature', 'Don')
    await user.click(radio('Direct'))
    await choose('Mode de paiement', 'Chèque')
    await user.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ entryId: 'e1', fiscalYearId: 'fy25', date: '2025-03-10', amount: '300.00' })
    await waitFor(() => expect(addButton()).toHaveFocus())
  })

  it('lets a change keep the amount of the record plus what is left', async () => {
    serveList(() => read())
    card()
    await userEvent.click(await screen.findByRole('button', { name: /^Modifier/ }))
    expect(within(dialog()).getByText(named('800,00 € au maximum sur cette écriture.'))).toBeInTheDocument()
  })

  it('disables « Ajouter » when nothing is left, described by the reason', async () => {
    serveList(() => read(0))
    card()
    await title()
    expect(addButton()).toBeDisabled()
    expect(addButton()).toHaveAccessibleDescription("Le total de l'écriture est déjà enregistré. Pour en ajouter une autre, modifiez ou supprimez une ressource.")
    expect(screen.queryByText(/Reste à enregistrer/)).toBeNull()
  })

  it('renders no add, change or remove control without entries:create', async () => {
    serveList(() => read())
    card(VIEWER())
    await title()
    expect(screen.queryByRole('button', { name: /Ajouter|Modifier|Supprimer/ })).toBeNull()
    expect(screen.getByRole('note')).toHaveTextContent("ne permet pas d'ajouter une ressource de l'étranger")
  })

  it('draws nothing and sends nothing without entries:read', () => {
    const { container } = card(grantedPermissions([], false))
    expect(container).toBeEmptyDOMElement()
    expect(state.calls).toEqual([])
  })

  it('moves the focus to the new row when recording it leaves nothing and disables « Ajouter »', async () => {
    let answer = read(80_000, [])
    serveList(() => answer)
    serve((url, method) => {
      if (method !== 'POST') return undefined
      answer = read(0, [GIFT])
      return json({ id: 'r1' }, 201)
    })
    card()
    await title()
    const user = userEvent.setup()
    await user.click(addButton())
    await user.click(radio('Personne physique'))
    await chooseState('Suisse')
    await choose('Nature', 'Don')
    await user.click(radio('Direct'))
    await choose('Mode de paiement', 'Chèque')
    await user.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(addButton()).toBeDisabled())
    await waitFor(() => expect(screen.getByRole('button', { name: /^Modifier/ })).toHaveFocus())
  })

  it('moves the focus to « Ajouter » once removing the resource that used the whole entry enables it', async () => {
    let answer = read(0, [GIFT])
    serveList(() => answer)
    serve((url, method) => {
      if (method !== 'DELETE') return undefined
      answer = read(50_000, [])
      return new Response(null, { status: 204 })
    })
    card()
    await title()
    expect(addButton()).toBeDisabled()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Supprimer/ }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(addButton()).toBeEnabled())
    await waitFor(() => expect(addButton()).toHaveFocus())
  })

  it('reads again when the entry is validated', async () => {
    let answer = read(30_000, [{ ...DRAFT_GIFT, entry: { id: 'e1', number: 'BR-7', status: 'draft' as const, reversed: false } }])
    serveList(() => answer)
    const view = card(ADMIN(), { ...ENTRY, status: 'draft' })
    expect(await screen.findByText(named('Non comptée : écriture en brouillon'))).toBeInTheDocument()
    answer = read()
    view.rerender(<EntryForeignResourcesCard companyId="co1" entry={ENTRY} />)
    await waitFor(() => expect(screen.queryByText(named('Non comptée : écriture en brouillon'))).toBeNull())
    expect(screen.getByRole('table')).toBeInTheDocument()
  })
})
