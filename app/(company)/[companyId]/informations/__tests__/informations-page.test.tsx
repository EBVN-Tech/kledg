/**
 * Informations page: the RNA number of an association (optional, "W" + 9
 * digits) is edited under the legal form, like the SIREN. fetch is mocked; the
 * body sent to PATCH /api/companies/:id is asserted.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ companyId: 'c1' }),
  useRouter: () => router,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }))
// Cards with their own data loading are out of this page's scope here
vi.mock('@/components/features/companies/shareholders-management', () => ({ ShareholdersManagement: () => null }))
vi.mock('@/components/features/companies/persons-privacy-card', () => ({ PersonsPrivacyCard: () => null }))
vi.mock('@/components/features/companies/establishments-management', () => ({ EstablishmentsManagement: () => null }))
vi.mock('@/components/features/companies/tax-regime-history', () => ({ TaxRegimeHistory: () => null }))
vi.mock('@/components/features/companies/vat-on-debits-card', () => ({ VatOnDebitsCard: () => null }))
vi.mock('@/components/features/deadlines/deadline-settings-card', () => ({ DeadlineSettingsCard: () => null }))
vi.mock('@/components/features/invoices/invoice-numbering-card', () => ({ InvoiceNumberingCard: () => null }))
vi.mock('@/components/features/accounting/account-combobox', () => ({ AccountCombobox: () => null }))

import { CompanyAccessProvider } from '@/components/features/companies/company-access'
import CompanyInformationsPage from '../page'

const base = {
  id: 'c1',
  name: 'EBVN',
  slug: 'ebvn',
  siren: '732829320',
  closingDay: 31,
  closingMonth: 12,
  legalType: 'ASSOCIATION',
  rna: 'W123456789',
}

const fetchMock = vi.fn<typeof fetch>()
let company: Record<string, unknown>

beforeEach(() => {
  company = { ...base }
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input)
    if (init?.method === 'PATCH') return Response.json({ ...company, ...JSON.parse(String(init.body)) })
    if (url === '/api/companies/c1') return Response.json(company)
    if (url === '/api/companies') return Response.json([{ id: 'c1', name: 'EBVN' }])
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
  vi.clearAllMocks()
})

function patchBody() {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
  return call ? JSON.parse(String(call[1]?.body)) : undefined
}

/** The page has a save button in its header and one in the unsaved changes bar: the bar's is the last. */
function saveButton() {
  return screen.getAllByRole('button', { name: /Enregistrer/ }).at(-1)!
}

async function chooseForm(user: ReturnType<typeof userEvent.setup>, option: RegExp) {
  await user.click(await screen.findByRole('combobox', { name: 'Forme juridique' }))
  await user.click(await screen.findByRole('option', { name: option }))
}

describe('Informations page, RNA number', () => {
  it('shows the saved RNA of an association under the legal form', async () => {
    render(<CompanyInformationsPage />)
    expect(await screen.findByLabelText('Numéro RNA')).toHaveValue('W123456789')
    expect(screen.getByRole('combobox', { name: 'Forme juridique' })).toHaveTextContent('Association')
  })

  it('has no RNA field for a company', async () => {
    company = { ...base, legalType: 'SAS', rna: null }
    render(<CompanyInformationsPage />)
    await screen.findByRole('combobox', { name: 'Forme juridique' })
    expect(screen.queryByLabelText(/Numéro RNA/)).toBeNull()
  })

  it('refuses a malformed RNA and saves nothing', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const input = await screen.findByLabelText('Numéro RNA')
    await user.clear(input)
    await user.type(input, 'W12345678')
    await user.click(saveButton())
    expect(await screen.findByText('Le numéro RNA commence par W suivi de 9 chiffres.')).toBeInTheDocument()
    expect(patchBody()).toBeUndefined()
  })

  it('saves the normalized RNA, and null once it is emptied', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const input = await screen.findByLabelText('Numéro RNA')
    await user.clear(input)
    await user.type(input, 'w751 234 567')
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ rna: 'W751234567' }))

    fetchMock.mockClear()
    await user.clear(screen.getByLabelText('Numéro RNA'))
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ rna: null }))
  })

  it('hides the field and sends rna null when the form changes, keeping the typed value if it changes back', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await screen.findByLabelText('Numéro RNA')
    await chooseForm(user, /^SAS /)
    expect(screen.queryByLabelText(/Numéro RNA/)).toBeNull()
    await chooseForm(user, /^Association$/)
    expect(screen.getByLabelText('Numéro RNA')).toHaveValue('W123456789')
    await chooseForm(user, /^SAS /)
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ legalType: 'SAS', rna: null }))
  })

  it('sends no rna for a company that never had one', async () => {
    company = { ...base, legalType: 'SAS', rna: null }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await chooseForm(user, /^SARL /)
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ legalType: 'SARL' }))
    expect(patchBody()).not.toHaveProperty('rna')
  })
})

describe('Informations page, capital card', () => {
  const capital = { totalShares: 1000, shareNominalValue: '10' }

  it('renders no capital card nor capital field for an association', async () => {
    company = { ...base, ...capital }
    render(<CompanyInformationsPage />)
    await screen.findByLabelText('Numéro RNA')
    expect(screen.queryByText('Capital social')).toBeNull()
    expect(screen.queryByLabelText('Nombre total de parts')).toBeNull()
    expect(screen.queryByLabelText(/Valeur nominale/)).toBeNull()
    expect(screen.queryByLabelText(/Capital social total/)).toBeNull()
  })

  it('shows the capital card of a company', async () => {
    company = { ...base, ...capital, legalType: 'SAS', rna: null }
    render(<CompanyInformationsPage />)
    expect(await screen.findByText('Capital social')).toBeInTheDocument()
    expect(screen.getByLabelText('Nombre total de parts')).toHaveValue(1000)
  })

  it('sends no capital field when saving an association', async () => {
    company = { ...base, ...capital }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const input = await screen.findByLabelText('Numéro RNA')
    await user.clear(input)
    await user.type(input, 'W751234567')
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ rna: 'W751234567' }))
    expect(patchBody()).not.toHaveProperty('totalShares')
    expect(patchBody()).not.toHaveProperty('shareNominalValue')
    expect(patchBody()).not.toHaveProperty('shareCapital')
  })

  it('still sends the capital of a company', async () => {
    company = { ...base, ...capital, legalType: 'SAS', rna: null }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const input = await screen.findByLabelText('Nombre total de parts')
    await user.clear(input)
    await user.type(input, '2000')
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ totalShares: 2000, shareNominalValue: 10, shareCapital: 20000 }))
  })

  it('hides the card when the form changes to Association and shows it again with the typed values', async () => {
    company = { ...base, ...capital, legalType: 'SAS', rna: null }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const input = await screen.findByLabelText('Nombre total de parts')
    await user.clear(input)
    await user.type(input, '2000')
    await chooseForm(user, /^Association$/)
    expect(screen.queryByText('Capital social')).toBeNull()
    expect(screen.queryByLabelText('Nombre total de parts')).toBeNull()
    await chooseForm(user, /^SAS /)
    expect(screen.getByText('Capital social')).toBeInTheDocument()
    expect(screen.getByLabelText('Nombre total de parts')).toHaveValue(2000)
  })
})

describe('Informations page, worship regime', () => {
  const GROUP = 'Régime de culte'
  const NONE = 'Aucun'
  const CULTUELLE = 'Association cultuelle (loi de 1905)'
  const MIXED = 'Association loi 1901 qui exerce aussi un culte (loi de 1907)'
  const HINT = "D'après les statuts de l'association. Laissez «\u00a0Aucun\u00a0» si elle n'exerce pas de culte."
  const NOTE =
    'Le règlement ANC 2018-06 (art. 531-2) demande de présenter à part les activités cultuelles dans les comptes. Kledg ne le fait pas encore\u00a0: préparez cette présentation en dehors de Kledg.'
  const UNSAVED = 'Modifications non enregistrées'

  const group = () => screen.findByRole('radiogroup', { name: GROUP })
  const radio = (name: string) => screen.getByRole('radio', { name })
  /** The text content, no-break spaces kept (the default normalizer turns them into spaces). */
  const exact = (text: string) => (_: string, element: Element | null) => element?.tagName === 'P' && element.textContent === text

  /** PATCH stores the body, so that a reload reads it back. */
  function persist() {
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        company = { ...company, ...JSON.parse(String(init.body)) }
        return Response.json(company)
      }
      return Response.json(String(input) === '/api/companies/c1' ? company : [])
    })
  }

  async function save(user: ReturnType<typeof userEvent.setup>) {
    fetchMock.mockClear()
    await user.click(saveButton())
    await waitFor(() => expect(screen.queryByText(UNSAVED)).toBeNull())
  }

  it('offers an association without a regime exactly three choices, "Aucun" checked, without a note', async () => {
    render(<CompanyInformationsPage />)
    await group()
    expect(screen.getAllByRole('radio')).toEqual([radio(NONE), radio(CULTUELLE), radio(MIXED)])
    expect(radio(NONE)).toBeChecked()
    expect(screen.queryByText(exact(NOTE))).toBeNull()
  })

  it.each([
    ['law-1905', CULTUELLE],
    ['law-1907', MIXED],
  ])('loads the stored regime %s with its choice checked', async (worshipRegime, choice) => {
    company = { ...base, worshipRegime }
    render(<CompanyInformationsPage />)
    await group()
    expect(radio(choice)).toBeChecked()
  })

  it.each([['SAS'], [null]])('shows no regime field for the legal form %s', async (legalType) => {
    company = { ...base, legalType, rna: null }
    render(<CompanyInformationsPage />)
    expect(await screen.findByRole('combobox', { name: 'Forme juridique' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: GROUP })).toBeNull()
    expect(screen.queryByText(GROUP)).toBeNull()
  })

  it('saves the chosen regime and null for "Aucun", the choice staying checked, also after a reload', async () => {
    persist()
    const user = userEvent.setup()
    const first = render(<CompanyInformationsPage />)
    await group()
    await user.click(radio(CULTUELLE))
    await save(user)
    expect(patchBody()).toMatchObject({ worshipRegime: 'law-1905' })
    expect(radio(CULTUELLE)).toBeChecked()

    first.unmount()
    render(<CompanyInformationsPage />)
    await group()
    expect(radio(CULTUELLE)).toBeChecked()
    await user.click(radio(NONE))
    await save(user)
    expect(patchBody()).toMatchObject({ worshipRegime: null })
    expect(radio(NONE)).toBeChecked()
  })

  it('shows the note as soon as 1907 is chosen, in a live region already there, and for no other choice', async () => {
    const user = userEvent.setup()
    const { container } = render(<CompanyInformationsPage />)
    await group()
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).toBeEmptyDOMElement()
    await user.click(radio(MIXED))
    expect(screen.getByRole('note')).toHaveTextContent(NOTE.replace('\u00a0', ' '))
    expect(live).toContainElement(screen.getByText(exact(NOTE)))
    for (const other of [CULTUELLE, NONE]) {
      await user.click(radio(other))
      expect(screen.queryByText(exact(NOTE))).toBeNull()
    }
  })

  it('leaves no unsaved bar after choosing 1907 then "Aucun" again', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await group()
    await user.click(radio(MIXED))
    expect(screen.getByText(UNSAVED)).toBeInTheDocument()
    await user.click(radio(NONE))
    await waitFor(() => expect(screen.queryByText(UNSAVED)).toBeNull())
  })

  it('keeps the choice while the form changes and back, and never sends a regime when saving as SAS', async () => {
    company = { ...base, worshipRegime: 'law-1907' }
    persist()
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await group()
    await chooseForm(user, /^SAS /)
    expect(screen.queryByRole('radiogroup', { name: GROUP })).toBeNull()
    expect(screen.queryByText(exact(NOTE))).toBeNull()
    await chooseForm(user, /^Association$/)
    expect(radio(MIXED)).toBeChecked()

    await chooseForm(user, /^SAS /)
    await save(user)
    expect(patchBody()).toMatchObject({ legalType: 'SAS', worshipRegime: null })
    // Cleared by the save: coming back later shows "Aucun"
    await chooseForm(user, /^Association$/)
    expect(radio(NONE)).toBeChecked()
  })

  it('sends no regime for a company that never had one', async () => {
    company = { ...base, legalType: 'SAS', rna: null, worshipRegime: null }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await chooseForm(user, /^SARL /)
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ legalType: 'SARL' }))
    expect(patchBody()).not.toHaveProperty('worshipRegime')
  })

  it('shows the server message of a refused save and keeps the choice and the unsaved bar', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') return Response.json({ error: 'Régime de culte inconnu.' }, { status: 400 })
      return Response.json(String(input) === '/api/companies/c1' ? company : [])
    })
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await group()
    await user.click(radio(CULTUELLE))
    await user.click(saveButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Régime de culte inconnu.'))
    expect(radio(CULTUELLE)).toBeChecked()
    expect(screen.getByText(UNSAVED)).toBeInTheDocument()
  })

  it('shows the stored choice with the three radios disabled without settings:update', async () => {
    company = { ...base, worshipRegime: 'law-1905' }
    render(
      <CompanyAccessProvider value={{ granted: {}, roleLabel: 'Lecture seule' }}>
        <CompanyInformationsPage />
      </CompanyAccessProvider>,
    )
    await group()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    for (const choice of screen.getAllByRole('radio')) expect(choice).toBeDisabled()
    expect(radio(CULTUELLE)).toBeChecked()
  })

  it('is reached by Tab between the RNA and the sector, moves with the arrows and selects on a click on the text', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await group()
    await user.click(screen.getByLabelText('Numéro RNA'))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Aide\u00a0: Régime de culte' })).toHaveFocus()
    await user.tab()
    expect(radio(NONE)).toHaveFocus()
    await user.keyboard('{ArrowDown>}')
    await waitFor(() => expect(radio(CULTUELLE)).toBeChecked())
    await user.keyboard('{/ArrowDown}')
    await user.tab()
    expect(screen.getByRole('button', { name: /Secteur d'activité/ })).toHaveFocus()
    await user.click(screen.getByText(MIXED))
    expect(radio(MIXED)).toBeChecked()
  })

  it('names the group, describes it with the hint and the 1907 note, and names each radio by its choice alone', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    const field = await group()
    expect(field).toHaveAccessibleName(GROUP)
    expect(field).toHaveAccessibleDescription(HINT.replace(/\u00a0/g, ' '))
    expect(radio(NONE)).toHaveAccessibleName(NONE)
    expect(radio(NONE)).toHaveAccessibleDescription('')
    expect(radio(CULTUELLE)).toHaveAccessibleName(CULTUELLE)
    expect(radio(CULTUELLE)).toHaveAccessibleDescription("L'exercice d'un culte est son seul objet.")
    expect(radio(MIXED)).toHaveAccessibleName(MIXED)
    expect(radio(MIXED)).toHaveAccessibleDescription("Le culte est une de ses activités, à côté d'autres.")
    await user.click(radio(MIXED))
    expect(field).toHaveAccessibleDescription(`${HINT} ${NOTE}`.replace(/\u00a0/g, ' '))
  })
})
