/**
 * "Valoriser une contribution" dialog (UX spec of KL-131), driven from the
 * page: the three kinds and their fields, the computed amount and the label
 * preview, the field errors and the focus, the server refusals that keep the
 * typed values, the leave confirmation and the focus that returns to the
 * button.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { toast } from 'sonner'
import { EMPTY, installFetch, json, overview, plain, renderPage, serve, state, BENEVOLAT } from './test-support'

installFetch()

async function openDialog() {
  await screen.findByRole('table')
  await userEvent.click(screen.getByRole('button', { name: 'Valoriser' }))
  return screen.findByRole('dialog', { name: 'Valoriser une contribution' })
}

async function fillHours(dialog: HTMLElement, hours = '120', rate = '15,00', source = 'SMIC horaire brut 2026') {
  await userEvent.type(within(dialog).getByLabelText("Nombre d'heures"), hours)
  await userEvent.type(within(dialog).getByLabelText('Taux horaire'), rate)
  await userEvent.type(within(dialog).getByLabelText('Source du taux'), source)
}

describe('opening the dialog', () => {
  it('opens on Bénévolat with the focus on the first field and the description of the draft', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    expect(within(dialog).getByText("Kledg crée une écriture en brouillon dans le journal des opérations diverses. Validez-la pour qu'elle compte.")).toBeInTheDocument()
    expect(within(dialog).getByRole('radiogroup', { name: 'Nature' })).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: /Bénévolat/ })).toBeChecked()
    expect(within(dialog).getByLabelText("Nombre d'heures")).toHaveFocus()
    expect(within(dialog).getByText('Montant valorisé : à calculer')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Date')).toHaveValue('31/12/2026')
  })

  it('opens from the action of the empty state too', async () => {
    renderPage(EMPTY)
    await userEvent.click(await screen.findByRole('button', { name: 'Valoriser une contribution' }))
    expect(await screen.findByRole('dialog', { name: 'Valoriser une contribution' })).toBeInTheDocument()
  })

  it('shows the destination of Bénévolat as text, without a select', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    expect(within(dialog).getByText((_, node) => node?.tagName === 'P' && plain(node.textContent) === 'Destination : 864 Personnel bénévole')).toBeInTheDocument()
    expect(within(dialog).queryByRole('combobox')).toBeNull()
  })

  it('offers 860, 861, 862 and 864 for prestations, preset on 862, and preset on 860 for goods', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Prestations reçues gratuitement/ }))
    const select = within(dialog).getByRole('combobox', { name: 'Destination' })
    expect(select).toHaveTextContent('862 Prestations en nature')
    await userEvent.click(select)
    const options = (await screen.findAllByRole('option')).map((o) => plain(o.textContent))
    expect(options).toEqual(['860 Secours en nature', '861 Mises à disposition gratuite de biens', '862 Prestations en nature', '864 Personnel bénévole'])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(dialog).getByRole('radio', { name: /Biens reçus gratuitement/ }))
    expect(within(dialog).getByRole('combobox', { name: 'Destination' })).toHaveTextContent('860 Secours en nature')
  })
})

describe('computed amount and label', () => {
  it('shows 1 800,00 € and the label of the entry as the treasurer types', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await fillHours(dialog)
    expect(within(dialog).getByText('Montant valorisé : 1 800,00 €')).toBeInTheDocument()
    expect(plain(within(dialog).getByText(/Libellé de l'écriture/).textContent)).toBe("Libellé de l'écriture : Bénévolat : 120 h × 15,00 € (SMIC horaire brut 2026)")
  })

  it('previews the label of a prestation', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Prestations reçues gratuitement/ }))
    await userEvent.type(within(dialog).getByLabelText('Montant'), '300')
    await userEvent.type(within(dialog).getByLabelText('Description'), 'Salle prêtée par la mairie')
    expect(plain(within(dialog).getByText(/Libellé de l'écriture/).textContent)).toBe("Libellé de l'écriture : Prestations en nature : Salle prêtée par la mairie")
  })
})

describe('computed amount error', () => {
  it('announces a refused amount politely, not as an alert', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await fillHours(dialog, '0,3', '0,01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    const error = within(dialog).getByText('Le montant est inférieur à 0,01 €.')
    expect(error).toHaveAttribute('aria-live', 'polite')
    expect(error).not.toHaveAttribute('role', 'alert')
  })
})

describe('submitting', () => {
  it('posts the hours, closes, confirms with a toast, reloads and gives the focus back', async () => {
    renderPage(overview())
    let created = false
    serve((url, method, body) => {
      if (url === '/api/volunteer-contributions' && method === 'POST') {
        created = true
        return json({ entryId: 'e9', amountCents: 180_000 }, 201)
      }
      if (created && url.startsWith('/api/volunteer-contributions?')) {
        return json(overview({ entries: [BENEVOLAT], draftCount: 1, totals: { destinationCents: 0, categoryCents: 0 } }))
      }
      void body
      return undefined
    })
    const dialog = await openDialog()
    await fillHours(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const post = state.calls.find((c) => c.method === 'POST')!
    expect(post.body).toEqual({ companyId: 'co1', fiscalYearId: 'fy26', kind: 'benevolat', hours: '120', rate: '15.00', source: 'SMIC horaire brut 2026', date: '2026-12-31' })
    expect(toast.success).toHaveBeenCalledWith('Contribution valorisée\u00a0: écriture en brouillon de 1 800,00 €.')
    expect(screen.getByRole('button', { name: 'Valoriser' })).toHaveFocus()
    expect(await screen.findByText('Brouillon')).toBeInTheDocument()
  })

  it('posts the amount, the description and the destination chosen for goods', async () => {
    renderPage(overview())
    serve((url, method) => (url === '/api/volunteer-contributions' && method === 'POST' ? json({ entryId: 'e9', amountCents: 30_000 }, 201) : undefined))
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Biens reçus gratuitement/ }))
    await userEvent.type(within(dialog).getByLabelText('Montant'), '300')
    await userEvent.type(within(dialog).getByLabelText('Description'), 'Ordinateurs reçus')
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Destination' }))
    await userEvent.click(await screen.findByRole('option', { name: /861/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.calls.find((c) => c.method === 'POST')!.body).toEqual({
      companyId: 'co1', fiscalYearId: 'fy26', kind: 'dons', amount: '300.00', description: 'Ordinateurs reçus', useAccount: '861', date: '2026-12-31',
    })
  })

  it('shows each field error under its field, marks it invalid and focuses the first one, without a request', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    const hours = within(dialog).getByLabelText("Nombre d'heures")
    expect(hours).toHaveAttribute('aria-invalid', 'true')
    expect(hours).toHaveFocus()
    const describedBy = hours.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent)
    expect(describedBy).toContain("Indiquez le nombre d'heures.")
    expect(within(dialog).getByText('Indiquez le taux horaire.')).toBeInTheDocument()
    expect(within(dialog).getByText("Indiquez d'où vient le taux, par exemple « SMIC horaire brut 2026 ».")).toBeInTheDocument()
    expect(state.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('refuses a date outside the year under the date field', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await fillHours(dialog)
    const date = within(dialog).getByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '01/01/2027')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    expect(within(dialog).getByText("La date doit être dans l'exercice, du 01/01/2026 au 31/12/2026.")).toBeInTheDocument()
    expect(date).toHaveFocus()
  })

  it('keeps the dialog and every value after a server refusal, in a role=alert, and enables the button again', async () => {
    renderPage(overview())
    serve((url, method) => (url === '/api/volunteer-contributions' && method === 'POST' ? json({ error: "L'exercice 2026 est clôturé." }, 409) : undefined))
    const dialog = await openDialog()
    await fillHours(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("L'exercice 2026 est clôturé.")
    expect(within(dialog).getByLabelText("Nombre d'heures")).toHaveValue('120')
    expect(within(dialog).getByLabelText('Source du taux')).toHaveValue('SMIC horaire brut 2026')
    expect(within(dialog).getByRole('button', { name: 'Valoriser' })).toBeEnabled()
    expect(within(dialog).getByRole('alert')).toHaveFocus()
  })

  it('answers with the fallback message when the server gives none', async () => {
    renderPage(overview())
    serve((url, method) => (url === '/api/volunteer-contributions' && method === 'POST' ? json({}, 500) : undefined))
    const dialog = await openDialog()
    await fillHours(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Valoriser' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("La contribution n'a pas été valorisée. Réessayez dans un instant.")
  })

  it('sends one request on a double click', async () => {
    renderPage(overview())
    let release: () => void = () => {}
    serve((url, method) =>
      url === '/api/volunteer-contributions' && method === 'POST' ? new Promise<Response>((resolve) => { release = () => resolve(json({ entryId: 'e9', amountCents: 180_000 }, 201)) }) : undefined,
    )
    const dialog = await openDialog()
    await fillHours(dialog)
    const button = within(dialog).getByRole('button', { name: 'Valoriser' })
    await userEvent.dblClick(button)
    expect(state.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('leaving the dialog', () => {
  it('closes at once when nothing was typed', async () => {
    renderPage(overview())
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText('Abandonner cette contribution ?')).toBeNull()
  })

  it.each([
    ['Escape', async () => userEvent.keyboard('{Escape}')],
    ['Annuler', async () => userEvent.click(screen.getByRole('button', { name: 'Annuler' }))],
  ])('asks before dropping what was typed (%s), keeps it on Continuer la saisie and drops it on Abandonner', async (_name, leave) => {
    renderPage(overview())
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByLabelText("Nombre d'heures"), '12')
    await leave()
    const confirm = await screen.findByRole('alertdialog', { name: 'Abandonner cette contribution\u00a0?' })
    expect(within(confirm).getByText('Ce que vous avez saisi sera perdu.')).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Continuer la saisie' }))
    expect(within(await screen.findByRole('dialog', { name: 'Valoriser une contribution' })).getByLabelText("Nombre d'heures")).toHaveValue('12')
    await leave()
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Abandonner' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Valoriser' })).toHaveFocus()
  })
})
