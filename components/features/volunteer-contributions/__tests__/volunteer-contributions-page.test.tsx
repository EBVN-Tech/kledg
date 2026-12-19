/**
 * Contributions en nature page (UX spec of KL-131): the states it tests in
 * order (loading, error, company, no fiscal year, empty), the totals and the
 * gap warning, the drafts banner, the table and its links to the entries, the
 * closed year and the missing right. Data shaped like GET
 * /api/volunteer-contributions.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { grantedPermissions } from '@/lib/rbac/granted-permissions'
import { BENEVOLAT, DON, EMPTY, installFetch, json, overview, plain, renderOnly, renderPage, serve, state } from './test-support'

installFetch()

const rowText = (row: HTMLElement) => plain(within(row).queryAllByRole('cell').map((cell) => cell.textContent).join(' '))

describe('Contributions en nature page', () => {
  it('shows one h1, the description and a skeleton while loading', async () => {
    renderPage(overview())
    expect(screen.getByRole('heading', { level: 1, name: 'Contributions volontaires en nature' })).toBeInTheDocument()
    expect(screen.getByText("Le bénévolat, les prestations et les biens reçus gratuitement, valorisés hors bilan. Ils s'affichent au pied du compte de résultat et ne changent pas le résultat.")).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
    await screen.findByRole('table')
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('refuses a company with the API message, no form and no Valoriser button', async () => {
    renderPage({ unsupportedReason: 'Contributions volontaires en nature non gérées pour cette société.', fiscalYears: [], report: null })
    expect(await screen.findByText('Contributions en nature non applicables')).toBeInTheDocument()
    expect(screen.getByText('Contributions volontaires en nature non gérées pour cette société.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Valoriser/ })).toBeNull()
  })

  it('says there is no fiscal year and links to the Exercices page', async () => {
    renderPage({ unsupportedReason: null, fiscalYears: [], report: null })
    expect(await screen.findByText('Aucun exercice pour cette association')).toBeInTheDocument()
    expect(screen.getByText('Créez un exercice pour valoriser des contributions.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Exercices' })).toHaveAttribute('href', '/co1/fiscal-years')
  })

  it('shows a load error with Réessayer, keeps the selector, and loads again', async () => {
    let attempts = 0
    serve((url) => {
      if (!url.startsWith('/api/volunteer-contributions?')) return undefined
      attempts += 1
      return attempts === 1 ? json({ error: 'Base indisponible' }, 500) : json(overview())
    })
    renderOnly()
    expect(await screen.findByText('Les contributions ne se sont pas chargées')).toBeInTheDocument()
    expect(screen.getByText('Base indisponible')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(attempts).toBe(2)
  })

  it('shows the empty state with its action, and hides the totals', async () => {
    renderPage(EMPTY)
    expect(await screen.findByText('Aucune contribution valorisée')).toBeInTheDocument()
    expect(screen.getByText('Valorisez les heures de bénévolat, les prestations et les biens reçus gratuitement. Ils apparaissent au pied du compte de résultat, sans changer le résultat.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Valoriser une contribution' })).toBeInTheDocument()
    expect(screen.queryByText('Par destination (classe 86)')).toBeNull()
  })

  it('lists the entries with their destination, amount, status and a distinct link each', async () => {
    renderPage(overview())
    const table = await screen.findByRole('table', { name: 'Contributions volontaires en nature, exercice 2026' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rowText(rows[0])).toBe('31/12/2026 Bénévolat : 120 h × 15,00 € (SMIC horaire brut 2026) 864 Personnel bénévole 1 800,00 € Brouillon')
    expect(rowText(rows[1])).toBe('10/05/2026 Dons en nature : Ordinateurs reçus 860 Secours en nature 300,00 € Validée')
    const links = within(table).getAllByRole('link')
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual([`Voir l'écriture ${BENEVOLAT.label}`, `Voir l'écriture ${DON.label}`])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/co1/entries/e1', '/co1/entries/e2'])
  })

  it('shows the two totals and says they are equal', async () => {
    renderPage(overview())
    expect(await screen.findByText('Par destination (classe 86)')).toBeInTheDocument()
    expect(screen.getByText('Par catégorie (classe 87)')).toBeInTheDocument()
    expect(screen.getAllByText(/300,00/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Les deux totaux sont égaux.')).toBeInTheDocument()
  })

  it('warns with both totals and the gap when they differ', async () => {
    renderPage(overview({ totals: { destinationCents: 180_000, categoryCents: 150_000 } }))
    expect(await screen.findByText(/Les totaux diffèrent de 300,00 €/)).toBeInTheDocument()
    expect(plain(screen.getByText(/Les totaux diffèrent/).textContent)).toBe(
      'Les totaux diffèrent de 300,00 € : 1 800,00 € par destination, 1 500,00 € par catégorie. La clôture le signalera (ANC 2018-06, art. 211-3).',
    )
    expect(screen.queryByText('Les deux totaux sont égaux.')).toBeNull()
  })

  it('counts the drafts in a banner, in the singular and in the plural', async () => {
    const { unmount } = renderPage(overview({ draftCount: 1 }))
    expect(await screen.findByText("1 écriture en brouillon ne compte ni dans les totaux ni dans le compte de résultat tant qu'elle n'est pas validée.")).toBeInTheDocument()
    unmount()
    state.routes = []
    renderPage(overview({ draftCount: 2 }))
    expect(await screen.findByText("2 écritures en brouillon ne comptent ni dans les totaux ni dans le compte de résultat tant qu'elles ne sont pas validées.")).toBeInTheDocument()
  })

  it('shows no banner without drafts', async () => {
    renderPage(overview({ draftCount: 0 }))
    await screen.findByRole('table')
    expect(screen.queryByText(/en brouillon ne compte/)).toBeNull()
  })

  it('disables Valoriser and says why on a closed year', async () => {
    renderPage(overview({ fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: true } }))
    expect(await screen.findByText('Cet exercice est clôturé : aucune contribution ne peut y être valorisée.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Valoriser' })).toBeDisabled()
  })

  it('lets the closed-year line wrap on its own, outside the narrow selector block', async () => {
    renderPage(overview({ fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: true } }))
    const line = await screen.findByText('Cet exercice est clôturé : aucune contribution ne peut y être valorisée.')
    expect(line.closest('.w-48')).toBeNull()
    expect(line.className).not.toContain('w-max')
    expect(screen.getByRole('button', { name: 'Valoriser' })).toHaveAccessibleDescription('Cet exercice est clôturé\u00a0: aucune contribution ne peut y être valorisée.')
  })

  it('shows the access notice, no retry and no request when the role cannot read entries', async () => {
    renderPage(overview(), grantedPermissions([], false))
    expect(await screen.findByRole('note')).toHaveTextContent('ne permet pas de consulter les contributions en nature')
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull()
    expect(screen.queryByText('Les contributions ne se sont pas chargées')).toBeNull()
    expect(screen.queryByRole('button', { name: /Valoriser/ })).toBeNull()
    expect(state.calls).toEqual([])
  })

  it('disables Valoriser with the access notice when the role cannot create entries', async () => {
    renderPage(overview(), grantedPermissions(['viewer'], false))
    expect(await screen.findByRole('note')).toHaveTextContent("ne permet pas de valoriser une contribution")
    expect(screen.getByRole('button', { name: 'Valoriser' })).toBeDisabled()
  })

  it('reloads the year chosen in the selector', async () => {
    renderPage(overview())
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('combobox', { name: 'Exercice' }))
    await userEvent.click(await screen.findByRole('option', { name: '2025' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.includes('fiscalYearId=fy25'))).toBe(true))
  })
})
