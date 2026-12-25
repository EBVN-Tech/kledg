/**
 * The dialog of a resource received from abroad (UX spec of KL-245): the
 * mentions of the décret n° 2021-1812 art. 4, the natures offered with and
 * without an entry, the States the API accepts for the contributor, the field
 * errors and the body sent to the API.
 */

import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { toast } from 'sonner'
import { amountTooLargeMessage } from '@/lib/utils/money'
import { FY26, GIFT, LENDING, choose, chooseState, dialog, installFetch, json, named, plain, radio, renderWithAccess, serve, writes } from './test-support'
import { ResourceDialog, type DialogRequest } from '../resource-dialog'

installFetch()

const ENTRY = { id: 'e1', number: '2026-00042', status: 'validated' } as const
/** "Ajouter" on the page: an advantage in kind without entry. */
const FROM_PAGE: DialogRequest = { record: null, entry: null, prefill: { date: '', amountCents: null }, maxCents: null }
/** "Ajouter" on an entry: its date and what is left on it. */
const FROM_ENTRY: DialogRequest = { record: null, entry: ENTRY, prefill: { date: '2026-03-10', amountCents: 50_000 }, maxCents: 50_000 }

function open(request: DialogRequest) {
  const onOpenChange = vi.fn()
  const onSaved = vi.fn()
  renderWithAccess(
    <ResourceDialog companyId="co1" fiscalYear={FY26} request={request} open onOpenChange={onOpenChange} onSaved={onSaved} returnFocus={() => {}} />,
  )
  return { onOpenChange, onSaved, user: userEvent.setup() }
}

const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
const field = (label: string) => within(dialog()).getByRole('textbox', { name: named(label) })
const periodEnd = () => within(dialog()).getByRole('textbox', { name: /^Fin de la période/ })
const combobox = (label: string) => within(dialog()).getByRole('combobox', { name: named(label) })
const optionNames = () => screen.getAllByRole('option').map((o) => plain(o.textContent))

async function fillMoneyGift() {
  await userEvent.click(radio('Autre personne morale'))
  await chooseState('Suisse')
  await choose('Nature', 'Don')
  await userEvent.click(radio('Direct'))
  await choose('Mode de paiement', 'Virement bancaire')
}

describe('natures offered', () => {
  it('offers only the five advantages in kind from the page, with the note and its link', async () => {
    const { user } = open(FROM_PAGE)
    expect(within(dialog()).getByText(named("Une somme d'argent ou un apport en fonds propres s'enregistre depuis son écriture : ouvrez l'écriture, puis « Ajouter » dans la carte « Ressource de l'étranger »."))).toBeInTheDocument()
    expect(within(dialog()).getByRole('link', { name: 'Voir les écritures' })).toHaveAttribute('href', '/co1/entries')
    expect(dialog()).toHaveAccessibleName('Ajouter un avantage en nature')
    await user.click(combobox('Nature'))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(optionNames()).toEqual([
      'Mise à disposition de personnel à titre gratuit',
      'Libéralité ou mise à disposition de biens immobiliers',
      'Don, libéralité ou mise à disposition de biens mobiliers',
      'Fourniture gratuite de services',
      'Autre avantage en nature',
    ])
  })

  it('offers the fourteen natures in three groups from an entry', async () => {
    const { user } = open(FROM_ENTRY)
    expect(dialog()).toHaveAccessibleName("Ajouter une ressource de l'étranger")
    expect(within(dialog()).getByText('Écriture n° 2026-00042.')).toBeInTheDocument()
    expect(within(dialog()).queryByRole('link', { name: 'Voir les écritures' })).toBeNull()
    await user.click(combobox('Nature'))
    expect(await screen.findAllByRole('option')).toHaveLength(14)
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-labelledby') && plain(document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent))).toEqual(
      expect.arrayContaining(["Somme d'argent", 'Avantage en nature', 'Fonds propres']),
    )
  })

  it('says that a resource of a draft entry counts once it is validated', () => {
    open({ ...FROM_ENTRY, entry: { id: 'e3', number: 'BR-3', status: 'draft' } })
    expect(within(dialog()).getByText(named('Écriture en brouillon : la ressource comptera une fois l\'écriture validée.'))).toBeInTheDocument()
  })
})

describe('what the dialog starts with', () => {
  it('preselects no contributor, State, nature, channel nor payment method, and prefills the date and amount of the entry', async () => {
    open(FROM_ENTRY)
    for (const each of within(dialog()).getAllByRole('radio')) expect(each).not.toBeChecked()
    expect(combobox('État du contributeur')).toHaveValue('')
    expect(plain(combobox('Nature').textContent)).toBe('Choisir une nature')
    expect(field('Date')).toHaveValue('10/03/2026')
    expect(field('Montant')).toHaveValue('500,00')
    expect(within(dialog()).getByText(named('500,00 € au maximum sur cette écriture.'))).toBeInTheDocument()
    await choose('Nature', 'Don')
    expect(plain(combobox('Mode de paiement').textContent)).toBe('Choisir un mode de paiement')
  })

  it('focuses the first field, and names each radio group and describes Direct and Indirect', async () => {
    open(FROM_PAGE)
    await waitFor(() => expect(radio('État ou autre collectivité publique')).toHaveFocus())
    expect(within(dialog()).getByRole('radiogroup', { name: 'Personnalité juridique' })).toBeInTheDocument()
    expect(within(dialog()).getByRole('radiogroup', { name: 'Direct ou indirect' })).toBeInTheDocument()
    expect(radio('Direct')).toHaveAccessibleDescription("Le contributeur étranger l'a versée ou fournie lui-même à l'association.")
    expect(radio('Indirect')).toHaveAccessibleDescription("Elle est passée par un intermédiaire, et l'association ne pouvait pas ignorer sa véritable origine.")
  })

  it('shows the payment method for money and own funds only, the end of the period for a resource in kind only', async () => {
    open(FROM_ENTRY)
    const paymentMethod = () => within(dialog()).queryByRole('combobox', { name: /Mode de paiement/ })
    const endField = () => within(dialog()).queryByRole('textbox', { name: /Fin de la période/ })
    expect(paymentMethod()).toBeNull()
    expect(endField()).toBeNull()
    await choose('Nature', 'Don')
    expect(paymentMethod()).not.toBeNull()
    expect(endField()).toBeNull()
    await choose('Nature', 'Autre avantage en nature')
    expect(paymentMethod()).toBeNull()
    expect(endField()).not.toBeNull()
    expect(field('Valeur')).toBeInTheDocument()
    await choose('Nature', 'Apport en fonds propres avec ou sans droit de reprise')
    expect(within(dialog()).getByRole('combobox', { name: /Mode de paiement/ })).toBeInTheDocument()
    expect(within(dialog()).getByText('(facultatif)')).toBeInTheDocument()
  })
})

describe('payment method of own funds', () => {
  it('keeps « Non précisé » shown in the closed list once chosen, and drops it when another method is picked', async () => {
    const { user } = open(FROM_ENTRY)
    await choose('Nature', 'Apport en fonds propres avec ou sans droit de reprise')
    const list = () => within(dialog()).getByRole('combobox', { name: /^Mode de paiement/ })
    const pick = async (option: string) => {
      await user.click(list())
      await user.click(await screen.findByRole('option', { name: option }))
    }
    expect(plain(list().textContent)).toBe('Choisir un mode de paiement')
    await pick('Non précisé')
    expect(plain(list().textContent)).toBe('Non précisé')
    await pick('Chèque')
    expect(plain(list().textContent)).toBe('Chèque')
  })
})

describe('States offered', () => {
  const offered = async (kind: string | null) => {
    open(FROM_PAGE)
    if (kind) await userEvent.click(radio(kind))
    await userEvent.click(combobox('État du contributeur'))
    await screen.findByRole('option', { name: 'Suisse' })
    return optionNames()
  }

  it.each([null, 'État ou autre collectivité publique', 'Autre personne morale', 'Personne physique'])('never offers France nor La Réunion (%s)', async (kind) => {
    const names = await offered(kind)
    expect(names).not.toContain('France')
    expect(names).not.toContain('La Réunion')
    expect(names).toContain('Suisse')
  })

  it('offers Polynésie française to a natural person', async () => {
    expect(await offered('Personne physique')).toContain('Polynésie française')
  })

  it('does not offer Polynésie française to a legal person', async () => {
    expect(await offered('Autre personne morale')).not.toContain('Polynésie française')
  })

  it('shows the refusal at once, and keeps the State, when the contributor makes it invalid', async () => {
    open(FROM_PAGE)
    await userEvent.click(radio('Personne physique'))
    await chooseState('Polynésie française')
    await userEvent.click(radio('Autre personne morale'))
    const message = "Ce territoire relève de la République française : une collectivité publique ou une personne morale qui y est établie n'est pas étrangère."
    expect(within(dialog()).getByText(named(message))).toBeInTheDocument()
    expect(combobox('État du contributeur')).toHaveValue('Polynésie française')
    expect(within(dialog()).getByRole('group', { name: 'État du contributeur' })).toHaveAccessibleDescription(expect.stringContaining('Ce territoire relève'))
    expect(writes()).toEqual([])
  })

  it('finds États-Unis from « etats », and Escape closes the list but not the dialog', async () => {
    const { user, onOpenChange } = open(FROM_PAGE)
    await user.click(combobox('État du contributeur'))
    await user.type(combobox('État du contributeur'), 'etats')
    expect(await screen.findByRole('option', { name: 'États-Unis' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Suisse' })).toBeNull()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
    expect(dialog()).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('field errors', () => {
  /** The message is under its control and linked to it. */
  const described = (control: HTMLElement, message: string) => expect(control).toHaveAccessibleDescription(expect.stringContaining(message))

  it('asks for every mention left empty, links each message to its field and focuses the first one', async () => {
    open(FROM_PAGE)
    await save()
    described(within(dialog()).getByRole('radiogroup', { name: 'Personnalité juridique' }), 'Choisissez la personnalité juridique du contributeur.')
    described(within(dialog()).getByRole('group', { name: 'État du contributeur' }), "Indiquez l'État du contributeur.")
    described(combobox('Nature'), 'Choisissez la nature de la ressource.')
    described(within(dialog()).getByRole('radiogroup', { name: 'Direct ou indirect' }), 'Indiquez si la ressource est directe ou indirecte.')
    described(field('Date'), 'Indiquez la date de la ressource.')
    described(field('Montant'), 'Saisissez un montant supérieur à zéro, avec deux décimales au maximum.')
    expect(radio('État ou autre collectivité publique')).toHaveFocus()
    expect(writes()).toEqual([])
  })

  it('focuses the State when it is the first mention missing', async () => {
    open(FROM_PAGE)
    await userEvent.click(radio('Autre personne morale'))
    await save()
    await waitFor(() => expect(combobox('État du contributeur')).toHaveFocus())
  })

  it('asks for the payment method of money beside the other empty mentions', async () => {
    open(FROM_ENTRY)
    await choose('Nature', 'Don')
    await save()
    described(combobox('Mode de paiement'), "Indiquez le mode de paiement d'une ressource en numéraire.")
  })

  it('refuses a date outside the fiscal year', async () => {
    open(FROM_ENTRY)
    await fillMoneyGift()
    await userEvent.clear(field('Date'))
    await userEvent.type(field('Date'), '31/12/2025')
    await save()
    described(field('Date'), "La date doit être dans l'exercice, du 01/01/2026 au 31/12/2026.")
    expect(field('Date')).toHaveFocus()
    expect(writes()).toEqual([])
  })

  it('refuses an end of period before the date', async () => {
    open(FROM_ENTRY)
    await choose('Nature', 'Autre avantage en nature')
    await userEvent.click(radio('Autre personne morale'))
    await chooseState('Suisse')
    await userEvent.click(radio('Direct'))
    await userEvent.type(periodEnd(), '09/03/2026')
    await save()
    described(periodEnd(), 'La fin de la période ne peut pas précéder la date de la ressource.')
    expect(writes()).toEqual([])
  })

  it('refuses an end of period typed as something else than a date instead of dropping it', async () => {
    open(FROM_ENTRY)
    await choose('Nature', 'Autre avantage en nature')
    await userEvent.click(radio('Autre personne morale'))
    await chooseState('Suisse')
    await userEvent.click(radio('Direct'))
    await userEvent.type(periodEnd(), '31/02')
    await save()
    described(periodEnd(), 'Date invalide')
    expect(writes()).toEqual([])
  })

  it.each([
    ['0', 'Saisissez un montant supérieur à zéro, avec deux décimales au maximum.'],
    ['99999999999999', amountTooLargeMessage()],
    ['500,01', "Le montant dépasse ce qu'il reste à enregistrer sur cette écriture : 500,00 € au maximum."],
  ])('refuses the amount %s', async (typed, message) => {
    open(FROM_ENTRY)
    await fillMoneyGift()
    await userEvent.clear(field('Montant'))
    await userEvent.type(field('Montant'), typed)
    await save()
    expect(plain(within(dialog()).getByText((text) => plain(text).startsWith(plain(message))).textContent)).toContain(plain(message))
    expect(field('Montant')).toHaveFocus()
    expect(writes()).toEqual([])
  })
})

describe('saving', () => {
  it('records a gift on its entry, says so and closes', async () => {
    serve((url, method) => (url === '/api/foreign-resources' && method === 'POST' ? json({ id: 'r9' }, 201) : undefined))
    const { onOpenChange, onSaved } = open(FROM_ENTRY)
    await fillMoneyGift()
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(writes()).toEqual([
      {
        url: '/api/foreign-resources',
        method: 'POST',
        body: {
          companyId: 'co1', fiscalYearId: 'fy26', entryId: 'e1', country: 'CH', contributorKind: 'legal_person',
          nature: 'cash_gift', channel: 'direct', paymentMethod: 'transfer', date: '2026-03-10', periodEnd: null, amount: '500.00',
        },
      },
    ])
    expect(toast.success).toHaveBeenCalledWith("Ressource de l'étranger enregistrée")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('sends no payment method when a money record becomes a resource in kind', async () => {
    serve((url, method) => (method === 'PATCH' ? json({ id: 'r1' }) : undefined))
    const { onSaved } = open({ record: GIFT, entry: ENTRY, maxCents: null })
    expect(dialog()).toHaveAccessibleName("Modifier la ressource de l'étranger")
    await choose('Nature', 'Autre avantage en nature')
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(writes()[0]).toMatchObject({ url: '/api/foreign-resources/r1', body: { nature: 'kind_other', paymentMethod: null, periodEnd: null, amount: '500.00' } })
    expect(toast.success).toHaveBeenCalledWith("Ressource de l'étranger modifiée")
  })

  it('sends no end of period when a resource in kind becomes money', async () => {
    serve((url, method) => (method === 'PATCH' ? json({ id: 'r2' }) : undefined))
    const { onSaved } = open({ record: { ...LENDING, entry: { ...ENTRY, reversed: false } }, entry: ENTRY, maxCents: null })
    await choose('Nature', 'Prêt')
    await choose('Mode de paiement', 'Chèque')
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(writes()[0]).toMatchObject({ body: { nature: 'cash_loan', paymentMethod: 'cheque', periodEnd: null } })
  })

  it('offers a record without entry the advantages in kind only, plus its own funds nature', async () => {
    const { user } = open({ record: { ...LENDING, nature: 'equity', periodEnd: null }, entry: null, maxCents: null })
    await user.click(combobox('Nature'))
    expect(await screen.findAllByRole('option')).toHaveLength(6)
  })

  it('keeps the dialog and its values on a refusal of the API, and focuses its message', async () => {
    serve((url, method) => (method === 'POST' ? json({ error: 'Base indisponible' }, 500) : undefined))
    const { onOpenChange } = open(FROM_ENTRY)
    await fillMoneyGift()
    await save()
    const alert = await within(dialog()).findByText('Base indisponible')
    await waitFor(() => expect(alert.closest('[role="alert"]')).toHaveFocus())
    expect(combobox('État du contributeur')).toHaveValue('Suisse')
    expect(field('Montant')).toHaveValue('500,00')
    expect(radio('Direct')).toBeChecked()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('says in French that the record was not saved when the server cannot be reached', async () => {
    serve((url, method) => (method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : undefined))
    open(FROM_ENTRY)
    await fillMoneyGift()
    await save()
    expect(await within(dialog()).findByText("La ressource n'a pas été enregistrée. Réessayez dans un instant.")).toBeInTheDocument()
    expect(within(dialog()).queryByText('Failed to fetch')).toBeNull()
  })

  it('forgets the unreadable end of a period once the nature has no period', async () => {
    serve((url, method) => (method === 'POST' ? json({ id: 'r9' }, 201) : undefined))
    const { onSaved } = open(FROM_ENTRY)
    await choose('Nature', 'Autre avantage en nature')
    await userEvent.type(periodEnd(), '31/02')
    await choose('Nature', 'Don')
    await choose('Nature', 'Autre avantage en nature')
    await userEvent.click(radio('Autre personne morale'))
    await chooseState('Suisse')
    await userEvent.click(radio('Direct'))
    await save()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(writes()[0].body).toMatchObject({ periodEnd: null })
  })

  it('sends one request on a double click', async () => {
    serve((url, method) => (method === 'POST' ? new Promise<Response>(() => {}) : undefined))
    const { user } = open(FROM_ENTRY)
    await fillMoneyGift()
    await user.dblClick(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(writes()).toHaveLength(1)
    expect(within(dialog()).getByRole('button', { name: /Enregistrer/ })).toBeDisabled()
    expect(field('Montant')).toBeDisabled()
  })
})

describe('leaving', () => {
  const question = () => screen.queryByRole('alertdialog', { name: named('Abandonner cette saisie ?') })

  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['Annuler', () => userEvent.click(within(dialog()).getByRole('button', { name: 'Annuler' }))],
    ['the overlay', () => userEvent.click(document.querySelector('[data-slot="dialog-overlay"]') as Element)],
  ])('closes an untouched prefilled form at once (%s)', async (_way, leave) => {
    const { onOpenChange } = open(FROM_ENTRY)
    await leave()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(question()).toBeNull()
  })

  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['Annuler', () => userEvent.click(within(dialog()).getByRole('button', { name: 'Annuler' }))],
    ['the overlay', () => userEvent.click(document.querySelector('[data-slot="dialog-overlay"]') as Element)],
  ])('asks before leaving a changed form (%s)', async (_way, leave) => {
    const { onOpenChange } = open(FROM_ENTRY)
    await userEvent.click(radio('Direct'))
    await leave()
    expect(await screen.findByRole('alertdialog', { name: named('Abandonner cette saisie ?') })).toBeInTheDocument()
    expect(screen.getByText('Ce que vous avez saisi sera perdu.')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Abandonner' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
