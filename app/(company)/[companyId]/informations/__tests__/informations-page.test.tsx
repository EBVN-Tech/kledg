/**
 * Informations page: the RNA number of an association (optional, "W" + 9
 * digits) is edited under the legal form, like the SIREN. fetch is mocked; the
 * body sent to PATCH /api/companies/:id is asserted.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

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
  const FIELD = 'Exercice d\'un culte'
  const CULTUELLE = 'Association cultuelle (loi de 1905)'
  const MIXED = 'Association loi 1901 qui exerce aussi un culte (loi de 1907)'
  const NOTICE = 'Kledg ne présente pas encore les activités cultuelles séparément dans les états (ANC 2018-06 art. 531-2).'

  const field = () => screen.findByRole('combobox', { name: FIELD })

  async function chooseRegime(user: ReturnType<typeof userEvent.setup>, option: string) {
    await user.click(await field())
    await user.click(await screen.findByRole('option', { name: option }))
  }

  it('offers an association without a regime the three choices, "Aucun" selected', async () => {
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    expect(await field()).toHaveTextContent('Aucun')
    await user.click(await field())
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Aucun', CULTUELLE, MIXED])
  })

  it('shows no regime field for a company', async () => {
    company = { ...base, legalType: 'SAS', rna: null }
    render(<CompanyInformationsPage />)
    expect(await screen.findByRole('combobox', { name: 'Forme juridique' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: FIELD })).toBeNull()
  })

  it('saves the chosen regime, shows it after a reload, and saves null for "Aucun"', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        company = { ...company, ...JSON.parse(String(init.body)) }
        return Response.json(company)
      }
      return Response.json(String(input) === '/api/companies/c1' ? company : [])
    })
    const user = userEvent.setup()
    const first = render(<CompanyInformationsPage />)
    await chooseRegime(user, CULTUELLE)
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ worshipRegime: 'law-1905' }))
    first.unmount()

    fetchMock.mockClear()
    render(<CompanyInformationsPage />)
    expect(await field()).toHaveTextContent(CULTUELLE)
    await chooseRegime(user, 'Aucun')
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ worshipRegime: null }))
  })

  it('says for the 1907 regime only that worship activities are not presented separately', async () => {
    company = { ...base, worshipRegime: 'law-1907' }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    expect(await field()).toHaveAccessibleDescription(NOTICE)
    for (const other of [CULTUELLE, 'Aucun']) {
      await chooseRegime(user, other)
      expect(screen.queryByText(NOTICE)).toBeNull()
    }
  })

  it('clears the regime when the form leaves Association', async () => {
    company = { ...base, worshipRegime: 'law-1907' }
    const user = userEvent.setup()
    render(<CompanyInformationsPage />)
    await field()
    await chooseForm(user, /^SAS /)
    expect(screen.queryByRole('combobox', { name: FIELD })).toBeNull()
    await chooseForm(user, /^Association$/)
    expect(await field()).toHaveTextContent('Aucun')
    await chooseForm(user, /^SAS /)
    await user.click(saveButton())
    await waitFor(() => expect(patchBody()).toMatchObject({ legalType: 'SAS', worshipRegime: null }))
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
})
