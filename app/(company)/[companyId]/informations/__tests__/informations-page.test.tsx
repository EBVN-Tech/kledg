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
