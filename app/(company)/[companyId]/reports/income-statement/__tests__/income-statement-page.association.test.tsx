/**
 * Compte de résultat page of an association (règlement ANC 2018-06, art.
 * 422-1: the income statement shows the previous fiscal year; art. 131-3:
 * excédent, déficit). A company keeps its page. fetch is mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ companyId: 'c1' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/c1/reports/income-statement',
}))
vi.mock('@/components/features/onboarding/reports-empty-hint', () => ({ ReportsEmptyHint: () => null }))
vi.mock('@/components/features/reports/layout-notice', () => ({ LayoutNotice: () => null }))

import IncomeStatementPage from '../page'

const NBSP = '\u00a0'

function statement(produits: number, charges: number, extra: { zeroProduct?: number } = {}) {
  return {
    companyId: 'c1',
    fiscalYearId: 'fy',
    reportVariant: 'complete',
    produits: {
      lines: [
        { id: 'p1', lineLabel: 'Cotisations', value: produits, formCode: 'FR' },
        { id: 'p0', lineLabel: 'Dons manuels', value: extra.zeroProduct ?? 0, formCode: 'FS' },
        { id: 'r1', lineLabel: "1. RESULTAT D'EXPLOITATION (I - II)", value: produits - charges, formCode: 'GG' },
        { id: 'r9', lineLabel: 'EXCEDENT OU DEFICIT', value: produits - charges, formCode: 'HN' },
      ],
    },
    charges: { lines: [{ id: 'c1', lineLabel: 'Autres achats et charges externes', value: charges, formCode: 'FW' }] },
    totalProduits: produits,
    totalCharges: charges,
    netResult: produits - charges,
    warnings: [],
  }
}

const YEARS = [
  { id: 'fy-2025', year: 2025, startDate: '2025-01-01', endDate: '2025-12-31' },
  { id: 'fy-2026', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
]

let legalType: string
let years: typeof YEARS
let statements: Record<string, unknown>
let statuses: Record<string, number>
let companyDelay: Promise<void> | null
let companyStatus: number
let fetchMock: ReturnType<typeof vi.fn>
const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  legalType = 'ASSOCIATION'
  years = YEARS
  statuses = {}
  companyDelay = null
  companyStatus = 200
  statements = { 'fy-2026': statement(5000, 3800), 'fy-2025': statement(2000, 2300) }
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/api/companies/c1') {
      if (companyDelay) await companyDelay
      return companyStatus === 200 ? respond(200, { id: 'c1', name: 'Les Amis du Quai', legalType }) : respond(companyStatus, { error: 'boom' })
    }
    if (url.pathname === '/api/companies/c1/fiscal-years') return respond(200, years)
    if (url.pathname === '/api/companies/c1/income-statement') {
      const id = url.searchParams.get('fiscalYearId') ?? ''
      const status = statuses[id] ?? 200
      return status === 200 ? respond(200, statements[id]) : respond(status, { error: 'boom' })
    }
    return respond(404, { error: 'unexpected' })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const statementCalls = () =>
  fetchMock.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname === '/api/companies/c1/income-statement')
    .map((url) => url.searchParams.get('fiscalYearId'))

const headersOf = (table: HTMLElement) => within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim())
const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent?.replace(/[\u00a0\u202f]/g, ' ').trim())
const rowOf = (table: HTMLElement, label: string | RegExp) => within(table).getByText(label).closest('tr') as HTMLElement

describe('income statement page of an association', () => {
  it('shows Exercice N and Exercice N-1 on Produits and Charges, the footers carry the N-1 totals', async () => {
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })
    const charges = screen.getByRole('table', { name: 'Charges' })

    expect(headersOf(produits)).toEqual(['Libellé', 'Exercice N', 'Exercice N-1'])
    expect(headersOf(charges)).toEqual(['Libellé', 'Exercice N', 'Exercice N-1'])
    expect(cellsOf(rowOf(produits, 'Cotisations')).slice(1)).toEqual(['5 000,00 €', '2 000,00 €'])
    expect(cellsOf(rowOf(charges, 'Autres achats et charges externes')).slice(1)).toEqual(['3 800,00 €', '2 300,00 €'])
    expect(cellsOf(rowOf(produits, 'Total produits')).slice(1)).toEqual(['5 000,00 €', '2 000,00 €'])
    expect(cellsOf(rowOf(charges, 'Total charges')).slice(1)).toEqual(['3 800,00 €', '2 300,00 €'])
  })

  it('shows an empty N-1 column, says why, and sends no request for it, on the first fiscal year', async () => {
    years = [YEARS[1]]
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })

    expect(cellsOf(rowOf(produits, 'Cotisations')).slice(1)).toEqual(['5 000,00 €', ''])
    expect(document.getElementById('is-periods')?.textContent).toContain(
      `Exercice N-1${NBSP}: aucun exercice précédent, la colonne reste vide.`,
    )
    expect(statementCalls()).toEqual(['fy-2026'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps N and tells that N-1 is unavailable, then replays only the N-1 request', async () => {
    statuses['fy-2025'] = 500
    const user = userEvent.setup()
    render(<IncomeStatementPage />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Exercice N-1 indisponible')).toBeInTheDocument()
    expect(cellsOf(rowOf(screen.getByRole('table', { name: 'Produits' }), 'Cotisations')).slice(1)).toEqual(['5 000,00 €', ''])
    // The result card does not leave the N-1 figure unexplained
    expect(screen.getByText('Indisponible')).toBeInTheDocument()

    statuses['fy-2025'] = 200
    const before = statementCalls()
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() =>
      expect(cellsOf(rowOf(screen.getByRole('table', { name: 'Produits' }), 'Cotisations')).slice(1)).toEqual(['5 000,00 €', '2 000,00 €']),
    )
    expect(statementCalls().slice(before.length)).toEqual(['fy-2025'])
  })

  it('has no Variante control and prints no form code', async () => {
    render(<IncomeStatementPage />)
    await screen.findByRole('table', { name: 'Produits' })
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Code' })).not.toBeInTheDocument()
    expect(screen.queryByText('FR')).not.toBeInTheDocument()
    expect(screen.queryByText('HN')).not.toBeInTheDocument()
  })

  it('renders the intermediate results and EXCEDENT OU DEFICIT as total rows', async () => {
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })
    expect(rowOf(produits, "1. RESULTAT D'EXPLOITATION (I - II)")).toHaveAttribute('data-kind', 'total')
    expect(rowOf(produits, 'EXCEDENT OU DEFICIT')).toHaveAttribute('data-kind', 'total')
    expect(rowOf(produits, 'Cotisations')).toHaveAttribute('data-kind', 'line')
  })

  it('sums up N and N-1 in a card titled Excédent ou déficit, with the word under each non-zero amount', async () => {
    render(<IncomeStatementPage />)
    await screen.findByRole('table', { name: 'Produits' })
    const card = screen.getByText('Excédent ou déficit', { selector: '[data-slot="card-title"]' }).closest('[data-slot="card"]') as HTMLElement
    const n = within(card).getByText('Exercice N').parentElement as HTMLElement
    const previous = within(card).getByText('Exercice N-1').parentElement as HTMLElement
    // 5 000 - 3 800 = 1 200 (excédent); 2 000 - 2 300 = -300 (déficit)
    expect(n.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toBe('Exercice N1 200,00 €Excédent')
    expect(previous.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toBe('Exercice N-1(300,00) €Déficit')
    expect(screen.queryByText('Résultat net')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/bénéfice|perte/i)
  })

  it('says Aucun exercice précédent in the result card on the first fiscal year, and no word under a zero result', async () => {
    years = [YEARS[1]]
    statements['fy-2026'] = statement(3800, 3800)
    render(<IncomeStatementPage />)
    await screen.findByRole('table', { name: 'Produits' })
    const card = screen.getByText('Excédent ou déficit', { selector: '[data-slot="card-title"]' }).closest('[data-slot="card"]') as HTMLElement
    expect(within(card).getByText('Aucun exercice précédent')).toBeInTheDocument()
    expect(within(card).queryByText('Excédent')).not.toBeInTheDocument()
    expect(within(card).queryByText('Déficit')).not.toBeInTheDocument()
  })

  it('speaks of excédent ou déficit in its descriptions', async () => {
    render(<IncomeStatementPage />)
    await screen.findByRole('table', { name: 'Produits' })
    expect(screen.getByText("Les produits et les charges de l'exercice, et l'excédent ou le déficit qui en découle.")).toBeInTheDocument()
    expect(document.body.textContent).toContain('un exercice clôturé présente son excédent ou son déficit réel.')
  })

  it('keeps a line that is zero in N and not in N-1 when hiding the zero lines', async () => {
    statements['fy-2025'] = statement(2000, 2300, { zeroProduct: 40 })
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })
    expect(within(produits).getByText('Dons manuels')).toBeInTheDocument()
  })

  it('hides a line that is zero in N and in N-1', async () => {
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })
    expect(within(produits).queryByText('Dons manuels')).not.toBeInTheDocument()
  })

  it('says the legal type is unavailable, instead of showing the company screen, and replays only that request', async () => {
    companyStatus = 500
    const user = userEvent.setup()
    render(<IncomeStatementPage />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Forme juridique indisponible')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Produits' })).not.toBeInTheDocument()
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()

    companyStatus = 200
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('table', { name: 'Produits' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getAllByRole('columnheader', { name: 'Exercice N-1' }).length).toBeGreaterThan(0)
  })

  it('shows the skeleton, never the company layout, until the legal type is known', async () => {
    let release: () => void = () => {}
    companyDelay = new Promise<void>((resolve) => {
      release = resolve
    })
    render(<IncomeStatementPage />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByLabelText('Chargement du compte de résultat')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Produits' })).not.toBeInTheDocument()

    release()
    expect(await screen.findByRole('table', { name: 'Produits' })).toBeInTheDocument()
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
  })
})

describe('income statement page of a company', () => {
  it('has no N-1 column, keeps the Variante selector, the form codes and its words', async () => {
    legalType = 'SAS'
    render(<IncomeStatementPage />)
    const produits = await screen.findByRole('table', { name: 'Produits' })

    expect(headersOf(produits)).toEqual(['Code', 'Libellé', 'Montant'])
    expect(screen.queryByText('Exercice N-1')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Variante' })).toBeInTheDocument()
    expect(screen.getByText('FR')).toBeInTheDocument()
    expect(screen.getByText('Résultat net')).toBeInTheDocument()
    expect(screen.getByText("Les produits et les charges de l'exercice, et le résultat qui en découle.")).toBeInTheDocument()
    expect(statementCalls()).toEqual(['fy-2026'])
  })
})
