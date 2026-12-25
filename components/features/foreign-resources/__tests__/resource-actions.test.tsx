/**
 * Adding, changing and removing from the "Ressources étrangères" page (UX spec
 * of KL-245): what is sent, what reloads and where the focus goes.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { toast } from 'sonner'
import { ForeignResourcesPage } from '../foreign-resources-page'
import { GIFT, LENDING, choose, chooseState, dialog, installFetch, json, named, overview, plain, radio, renderPage, renderWithAccess, serve, serveList, writes } from './test-support'

installFetch()

const addButton = () => screen.getByRole('button', { name: 'Ajouter un avantage en nature' })
const button = (name: string) => screen.getByRole('button', { name: named(name) })
const EDIT_GIFT = 'Modifier : Don, Suisse, 10/03/2026, 500,00 €'
const REMOVE_GIFT = 'Supprimer : Don, Suisse, 10/03/2026, 500,00 €'
const confirmation = () => screen.getByRole('alertdialog', { name: named("Supprimer cette ressource de l'étranger ?") })

describe('adding from the page', () => {
  it('records an advantage in kind without entry in the year shown, reloads and gives the focus back', async () => {
    let read = overview([])
    serveList(() => read)
    serve((url, method) => {
      if (method !== 'POST') return undefined
      read = overview([LENDING])
      return json({ id: 'r2' }, 201)
    })
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    await screen.findByText(named("Aucune ressource de l'étranger pour l'exercice 2026"))
    const user = userEvent.setup()
    const header = screen.getAllByRole('button', { name: 'Ajouter un avantage en nature' })[0]
    await user.click(header)
    await user.click(radio('Personne physique'))
    await chooseState('Suisse')
    await choose('Nature', 'Fourniture gratuite de services')
    await user.click(radio('Indirect'))
    await user.type(within(dialog()).getByRole('textbox', { name: 'Date' }), '01/04/2026')
    await user.type(within(dialog()).getByRole('textbox', { name: 'Valeur' }), '1200')
    await user.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))

    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(writes()[0].body).toMatchObject({ fiscalYearId: 'fy26', entryId: null, nature: 'kind_services', paymentMethod: null, amount: '1200.00' })
    await waitFor(() => expect(addButton()).toHaveFocus())
  })

  it('returns the focus to the button that opened a dialog left untouched', async () => {
    renderPage(overview([GIFT]))
    await screen.findByRole('table')
    const user = userEvent.setup()
    await user.click(addButton())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(addButton()).toHaveFocus())
  })
})

describe('changing a resource', () => {
  it('opens its values with its entry, keeps the table while it reloads and returns to its « Modifier »', async () => {
    let answer: ((response: Response) => void) | null = null
    let changed = false
    serve((url, method) => {
      if (method === 'PATCH') {
        changed = true
        return json({ id: 'r1' })
      }
      if (!changed) return json(overview([GIFT]))
      return new Promise<Response>((resolve) => (answer = resolve))
    })
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Modifier/ }))
    expect(within(dialog()).getByText('Écriture n° 2026-00042.')).toBeInTheDocument()
    expect(within(dialog()).getByRole('textbox', { name: 'Montant' })).toHaveValue('500,00')
    await user.click(radio('Indirect'))
    await user.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(answer).not.toBeNull())
    expect(screen.getByRole('table').closest('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByTestId('resources-skeleton')).toBeNull()
    answer!(json(overview([{ ...GIFT, channel: 'indirect' }])))
    await waitFor(() => expect(screen.getByRole('table').closest('[aria-busy="true"]')).toBeNull())
    expect(button(EDIT_GIFT)).toHaveFocus()
    expect(toast.success).toHaveBeenCalledWith("Ressource de l'étranger modifiée")
  })

  it('returns to « Modifier » when the change moves the resource under another State', async () => {
    let read = overview([GIFT])
    serveList(() => read)
    serve((url, method) => {
      if (method !== 'PATCH') return undefined
      read = overview([{ ...GIFT, country: 'DE' }])
      return json({ id: 'r1' })
    })
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Modifier/ }))
    await chooseState('Allemagne')
    await user.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(button('Modifier : Don, Allemagne, 10/03/2026, 500,00 €')).toHaveFocus())
  })
})

describe('removing a resource', () => {
  it('asks first with the resource named and « Annuler » focused, sends nothing before', async () => {
    renderPage(overview([GIFT]))
    await screen.findByRole('table')
    const user = userEvent.setup()
    await user.click(button(REMOVE_GIFT))
    expect(plain(confirmation().textContent)).toContain("Don, Suisse, 10/03/2026, 500,00 €. Cette suppression est définitive. L'écriture ne change pas.")
    await waitFor(() => expect(within(confirmation()).getByRole('button', { name: 'Annuler' })).toHaveFocus())
    await user.click(within(confirmation()).getByRole('button', { name: 'Annuler' }))
    expect(writes()).toEqual([])
    await waitFor(() => expect(button(REMOVE_GIFT)).toHaveFocus())
  })

  it('says nothing about an entry for a resource without one', async () => {
    renderPage(overview([LENDING]))
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('button', { name: /^Supprimer/ }))
    expect(plain(confirmation().textContent)).not.toContain("L'écriture ne change pas.")
  })

  it('removes, says so, reloads and moves the focus to the add button', async () => {
    let read = overview([GIFT, LENDING])
    serveList(() => read)
    serve((url, method) => {
      if (method !== 'DELETE') return undefined
      read = overview([LENDING])
      return new Response(null, { status: 204 })
    })
    renderWithAccess(<ForeignResourcesPage companyId="co1" />)
    await screen.findByRole('table')
    const user = userEvent.setup()
    await user.click(button(REMOVE_GIFT))
    await user.click(within(confirmation()).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: named(REMOVE_GIFT) })).toBeNull())
    expect(writes()).toEqual([{ url: '/api/foreign-resources/r1', method: 'DELETE', body: undefined }])
    expect(toast.success).toHaveBeenCalledWith("Ressource de l'étranger supprimée")
    expect(addButton()).toHaveFocus()
  })

  it('keeps the confirmation open with the message of a refusal', async () => {
    renderPage(overview([GIFT]))
    serve((url, method) => (method === 'DELETE' ? json({ error: 'Base indisponible' }, 500) : undefined))
    await screen.findByRole('table')
    const user = userEvent.setup()
    await user.click(button(REMOVE_GIFT))
    await user.click(within(confirmation()).getByRole('button', { name: 'Supprimer' }))
    expect(await within(confirmation()).findByText('Base indisponible')).toBeInTheDocument()
    expect(within(confirmation()).getByRole('button', { name: 'Supprimer' })).toBeEnabled()
  })

  it('says in French that the resource was not removed when the server cannot be reached', async () => {
    renderPage(overview([GIFT]))
    serve((url, method) => (method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : undefined))
    await screen.findByRole('table')
    const user = userEvent.setup()
    await user.click(button(REMOVE_GIFT))
    await user.click(within(confirmation()).getByRole('button', { name: 'Supprimer' }))
    expect(await within(confirmation()).findByText("La ressource n'a pas été supprimée. Réessayez dans un instant.")).toBeInTheDocument()
  })
})
