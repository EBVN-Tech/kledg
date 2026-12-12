/**
 * Fiscal years page: the dates it proposes for a new fiscal year, and the
 * closing flow (simulation first, then the definitive closing). fetch is
 * mocked; the requests the page sends are asserted.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  useParams: () => ({ companyId: 'c1' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/c1/fiscal-years',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { toast } from 'sonner'
import FiscalYearsPage from '../page'

interface Company {
  name: string
  closingDay: number | null
  closingMonth: number | null
  foundationDate: string | null
  legalType?: string
  fiscalYears: Array<{ id: string; year: number; startDate: string; endDate: string; isClosed: boolean; closingDay: number | null; closingMonth: number | null }>
}

type Reply = { status?: number; body: unknown }
let company: Company
let replies: Record<string, Reply>
let fetchMock: ReturnType<typeof vi.fn>

function json(reply: Reply) {
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  // Date only: the year proposed by default is the current one (2026, a common year)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-04T10:00:00Z'))
  replies = {}
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const key = `${method} ${url}`
    if (replies[key]) return json(replies[key])
    if (key === 'GET /api/companies/c1') return json({ body: company })
    if (url.startsWith('/api/companies/c1/opening-balances')) return json({ body: { needed: false } })
    return json({ status: 404, body: { error: `unexpected ${key}` } })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const fy2025 = { id: 'fy-2025', year: 2025, startDate: '2025-01-01T00:00:00.000Z', endDate: '2025-12-31T00:00:00.000Z', isClosed: false, closingDay: 31, closingMonth: 12 }

function sentBody(method: string, url: string) {
  const call = fetchMock.mock.calls.find(([input, init]) => String(input) === url && (init?.method ?? 'GET') === method)
  return call ? JSON.parse(String(call[1]?.body)) : undefined
}

async function createWithDefaults() {
  const user = userEvent.setup()
  render(<FiscalYearsPage />)
  await user.click((await screen.findAllByRole('button', { name: /Ajouter un exercice/ }))[0])
  const dialog = await screen.findByRole('dialog')
  await user.click(within(dialog).getByRole('button', { name: 'Créer' }))
  await waitFor(() => expect(sentBody('POST', '/api/companies/c1/fiscal-years')).toBeDefined())
  return sentBody('POST', '/api/companies/c1/fiscal-years')
}

describe('fiscal years page: dates proposed for a new fiscal year', () => {
  it('proposes the calendar year for a 31 December closing (Code de commerce art. L123-12: 12-month fiscal year)', async () => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: '2020-05-01T00:00:00.000Z', fiscalYears: [fy2025] }
    expect(await createWithDefaults()).toEqual({ year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' })
  })

  it('runs from the day after the previous closing to the closing day for a 30 June closing', async () => {
    company = { name: 'Atelier', closingDay: 30, closingMonth: 6, foundationDate: null, fiscalYears: [fy2025] }
    expect(await createWithDefaults()).toEqual({ year: 2026, startDate: '2025-07-01', endDate: '2026-06-30' })
  })

  it('clamps a 29 February closing to 28 February in a common year, never 1 March', async () => {
    company = { name: 'Atelier', closingDay: 29, closingMonth: 2, foundationDate: null, fiscalYears: [fy2025] }
    expect(await createWithDefaults()).toEqual({ year: 2026, startDate: '2025-03-01', endDate: '2026-02-28' })
  })

  it('starts the first fiscal year at the foundation date of the company', async () => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: '2026-03-15T00:00:00.000Z', fiscalYears: [] }
    expect(await createWithDefaults()).toEqual({ year: 2026, startDate: '2026-03-15', endDate: '2026-12-31' })
  })

  it('shows the error of the API and keeps the dialog open', async () => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [fy2025] }
    replies['POST /api/companies/c1/fiscal-years'] = { status: 409, body: { error: "Un exercice pour l'année 2026 existe déjà" } }
    await createWithDefaults()
    expect(await screen.findByText("Un exercice pour l'année 2026 existe déjà")).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('fiscal years page: closing', () => {
  beforeEach(() => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [fy2025] }
  })

  it('shows the simulation, then closes and reports the result', async () => {
    replies['GET /api/companies/c1/fiscal-years/fy-2025/close/simulate'] = {
      body: {
        warnings: ['2 écritures en brouillon seront ignorées'],
        nextFiscalYear: { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
        closingEntries: { result: { amount: 1500, accountCode: '120', accountLabel: 'Résultat de l’exercice (bénéfice)' }, incomeStatement: { accountsToClose: 3 } },
        accountsToCreate: 0,
        accountsPreview: [],
        openingEntries: { entryCount: 1, totalLines: 2, accountsWithBalance: 2, totalDebit: 1500, totalCredit: 1500, preview: [] },
      },
    }
    replies['POST /api/companies/c1/fiscal-years/fy-2025/close'] = { body: { result: 1500 } }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)
    await user.click((await screen.findAllByRole('button', { name: 'Clôturer' }))[0])

    const dialog = await screen.findByRole('alertdialog')
    // PCG art. 1211-12: the result goes to 120 (profit) until the shareholders allocate it
    expect(await within(dialog).findByText(/porté au compte/)).toHaveTextContent('120')
    expect(within(dialog).getByText('2 écritures en brouillon seront ignorées')).toBeInTheDocument()
    expect(within(dialog).getByText(/1 écriture d'ouverture de 2 lignes, pour 2 comptes de bilan/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Confirmer la clôture' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Exercice clôturé : résultat de 1 500,00 €'))
    expect(fetchMock.mock.calls.some(([u, init]) => String(u) === '/api/companies/c1/fiscal-years/fy-2025/close' && init?.method === 'POST')).toBe(true)
  })

  it('lists what blocks the closing when the simulation refuses it', async () => {
    replies['GET /api/companies/c1/fiscal-years/fy-2025/close/simulate'] = {
      status: 400,
      body: { error: 'Clôture impossible', details: ["L'écriture 12 n'est pas équilibrée", 'Le compte 471 a un solde'] },
    }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)
    await user.click((await screen.findAllByRole('button', { name: 'Clôturer' }))[0])
    const dialog = await screen.findByRole('alertdialog')
    expect(await within(dialog).findByText('Ces points bloquent la clôture', { exact: false })).toBeInTheDocument()
    expect(within(dialog).getByText("L'écriture 12 n'est pas équilibrée")).toBeInTheDocument()
    expect(within(dialog).getByText('Le compte 471 a un solde')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Confirmer la clôture' })).toBeDisabled()
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).endsWith('/close') && init?.method === 'POST')).toBe(false)
  })
})

describe('fiscal years page: result allocation of an association', () => {
  it('keeps the allocation action and opens the dialog of an association with its excédent', async () => {
    company = { name: 'Les Amis du Quai', legalType: 'ASSOCIATION', closingDay: 31, closingMonth: 12, foundationDate: '2020-05-01T00:00:00.000Z', fiscalYears: [fy2025] }
    replies['GET /api/companies/c1/fiscal-years/fy-2025/result-allocation?otherReserves=0'] = {
      body: {
        plan: {
          result: 1500,
          legalReserveRequired: false,
          legalReserve: 0,
          distributable: 0,
          dividends: 0,
          otherReserves: 0,
          priorLossesCleared: 0,
          retainedEarnings: 1500,
          lines: [],
          errors: [],
        },
      },
    }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)

    const action = (await screen.findAllByRole('button', { name: 'Affecter le résultat 2024' }))[0]
    await user.click(action)

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Excédent à affecter (120)')).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Réserves pour projet de l'entité (1068)")).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Dividendes')).not.toBeInTheDocument()
  })
})

describe('fiscal years page: closing of an association (ANC 2018-06 art. 131-3: excédent, déficit)', () => {
  const plain = (text: string | null | undefined) => (text ?? '').replace(/[  ]/g, ' ')
  const simulation = (amount: number, accountCode: string) => ({
    warnings: [],
    nextFiscalYear: { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
    // The service still returns the PCG label (bénéfice, perte): the page words it for an association
    closingEntries: {
      result: { amount, accountCode, accountLabel: accountCode === '129' ? "Résultat de l'exercice - perte" : "Résultat de l'exercice - bénéfice" },
      incomeStatement: { accountsToClose: 3 },
    },
    accountsToCreate: 0,
    accountsPreview: [],
    openingEntries: { entryCount: 1, totalLines: 2, accountsWithBalance: 2, totalDebit: 100, totalCredit: 100, preview: [] },
  })

  async function closeWith(amount: number, accountCode: string) {
    company = { name: 'Les Amis du Quai', legalType: 'ASSOCIATION', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [fy2025] }
    replies['GET /api/companies/c1/fiscal-years/fy-2025/close/simulate'] = { body: simulation(amount, accountCode) }
    replies['POST /api/companies/c1/fiscal-years/fy-2025/close'] = { body: { result: amount } }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)
    await user.click((await screen.findAllByRole('button', { name: 'Clôturer' }))[0])
    const dialog = await screen.findByRole('alertdialog')
    await within(dialog).findByText(/en attente d.affectation/)
    return { user, dialog }
  }

  const confirm = async ({ user, dialog }: Awaited<ReturnType<typeof closeWith>>) => {
    await user.click(within(dialog).getByRole('button', { name: 'Confirmer la clôture' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    return plain(vi.mocked(toast.success).mock.calls.at(-1)?.[0] as string)
  }

  it('says excédent in the simulation and the toast for a surplus', async () => {
    const flow = await closeWith(1200, '120')
    expect(within(flow.dialog).getByRole('heading', { name: "Excédent de l'exercice" })).toBeInTheDocument()
    expect(plain(within(flow.dialog).getByText(/porté au compte/).textContent)).toBe(
      "1 200,00 € porté au compte 120 (Résultat de l'exercice - excédent), en attente d'affectation par l'assemblée générale.",
    )
    expect(await confirm(flow)).toBe('Exercice clôturé : excédent de 1 200,00 €')
  })

  it('says déficit in the simulation and the toast for a deficit, the amount without sign', async () => {
    const flow = await closeWith(-300, '129')
    expect(within(flow.dialog).getByRole('heading', { name: "Déficit de l'exercice" })).toBeInTheDocument()
    expect(plain(within(flow.dialog).getByText(/porté au compte/).textContent)).toBe(
      "300,00 € porté au compte 129 (Résultat de l'exercice - déficit), en attente d'affectation par l'assemblée générale.",
    )
    expect(await confirm(flow)).toBe('Exercice clôturé : déficit de 300,00 €')
  })

  it('says excédent ou déficit for a zero result', async () => {
    const flow = await closeWith(0, '120')
    expect(within(flow.dialog).getByRole('heading', { name: "Excédent ou déficit de l'exercice" })).toBeInTheDocument()
    expect(await confirm(flow)).toBe('Exercice clôturé : excédent ou déficit nul')
  })

  it('describes the closing in the association words and never says bénéfice, perte or associés', async () => {
    const { dialog } = await closeWith(1200, '120')
    expect(plain(dialog.textContent)).toContain("La clôture solde les comptes de charges et de produits dans l'excédent ou le déficit (compte 120 ou 129, journal CL)")
    expect(plain(document.body.textContent)).not.toMatch(/bénéfice|perte|associés/i)
  })

  it('keeps the company words on the closing of a company', async () => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [fy2025] }
    replies['GET /api/companies/c1/fiscal-years/fy-2025/close/simulate'] = { body: simulation(1500, '120') }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)
    await user.click((await screen.findAllByRole('button', { name: 'Clôturer' }))[0])
    const dialog = await screen.findByRole('alertdialog')
    expect(await within(dialog).findByRole('heading', { name: "Résultat de l'exercice" })).toBeInTheDocument()
    expect(plain(dialog.textContent)).toContain('en attente d\'affectation par les associés.')
    expect(plain(dialog.textContent)).toContain('dans le résultat (compte 120 ou 129, journal CL)')
  })
})

describe('fiscal years page: nouns of the page', () => {
  it('says association where the page says société for a company', async () => {
    company = { name: 'Les Amis du Quai', legalType: 'ASSOCIATION', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [] }
    render(<FiscalYearsPage />)
    expect(await screen.findByText(/sur laquelle l'association arrête ses comptes/)).toBeInTheDocument()
    expect(screen.getByText('Aucun exercice pour cette association')).toBeInTheDocument()
    expect(screen.getByText(/Pour une association créée en cours d'année/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/société/)
  })

  it('keeps société for a company', async () => {
    company = { name: 'Atelier', closingDay: 31, closingMonth: 12, foundationDate: null, fiscalYears: [] }
    render(<FiscalYearsPage />)
    expect(await screen.findByText(/sur laquelle la société arrête ses comptes/)).toBeInTheDocument()
    expect(screen.getByText('Aucun exercice pour cette société')).toBeInTheDocument()
    expect(screen.getByText(/Pour une société créée en cours d'année/)).toBeInTheDocument()
  })

  it('says l\'association in the form hint and the dialog of a new fiscal year', async () => {
    company = { name: '', legalType: 'ASSOCIATION', closingDay: 31, closingMonth: 12, foundationDate: '2020-05-01T00:00:00.000Z', fiscalYears: [] }
    const user = userEvent.setup()
    render(<FiscalYearsPage />)
    await user.click((await screen.findAllByRole('button', { name: /Ajouter un exercice/ }))[0])
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/pour l'association\s*$/)).toBeInTheDocument()
    expect(within(dialog).getByText(/la date de création de l'association est utilisée automatiquement/)).toBeInTheDocument()
  })
})
