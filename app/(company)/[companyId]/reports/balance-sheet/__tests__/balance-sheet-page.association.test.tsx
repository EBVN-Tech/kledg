/**
 * Bilan page of an association (règlement ANC 2018-06, art. 421-1: the
 * balance sheet shows the previous fiscal year, Net only on the actif;
 * art. 131-3: excédent and déficit). A company keeps its page. fetch is mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ companyId: 'c1' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/c1/reports/balance-sheet',
}))
vi.mock('@/components/features/onboarding/reports-empty-hint', () => ({ ReportsEmptyHint: () => null }))
vi.mock('@/components/features/reports/layout-notice', () => ({ LayoutNotice: () => null }))

import BalanceSheetPage from '../page'

const line = (id: string, lineLabel: string, net: number, extra: Record<string, unknown> = {}) => ({
  id,
  lineLabel,
  net,
  value: net,
  accounts: [{ code: id }],
  ...extra,
})

interface SheetOptions {
  immo: { brut: number; amort: number; net: number }
  resultLine: number
  netResult: number
  zeroLine?: number
}

/** A statement of the association layout: one actif line with Brut/Amortissement, a result line found by resultLineId. */
function sheet({ immo, resultLine, netResult, zeroLine = 0 }: SheetOptions) {
  return {
    fiscalYearId: 'fy',
    actif: {
      lines: [
        line('immo', 'Immobilisations corporelles', immo.net, { brut: immo.brut, amortissements: immo.amort }),
        line('zero', 'Stocks', zeroLine, { brut: zeroLine, amortissements: 0 }),
      ],
      brutTotal: immo.brut,
      amortissementsTotal: immo.amort,
    },
    passif: {
      lines: [
        line('fp', 'Fonds propres sans droit de reprise', 5000),
        // No form code: the page finds this line by resultLineId
        line('res', "Excédent ou déficit de l'exercice", resultLine, { formCode: undefined }),
        line('coded', 'Report à nouveau', 100, { formCode: 'DD' }),
      ],
    },
    actifTotal: immo.net + zeroLine,
    passifTotal: 5000 + resultLine + 100,
    netResult,
    resultLineId: 'res',
    warnings: [],
  }
}

const YEARS = [
  { id: 'fy-2025', year: 2025, startDate: '2025-01-01', endDate: '2025-12-31' },
  { id: 'fy-2026', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
]

let legalType: string | null
let years: typeof YEARS
let sheets: Record<string, unknown>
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
  sheets = {
    'fy-2026': sheet({ immo: { brut: 1000, amort: 200, net: 800 }, resultLine: 1200, netResult: 1200 }),
    'fy-2025': sheet({ immo: { brut: 900, amort: 100, net: 700 }, resultLine: -300, netResult: -300 }),
  }
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/api/companies/c1') {
      if (companyDelay) await companyDelay
      return companyStatus === 200 ? respond(200, { id: 'c1', name: 'Les Amis du Quai', legalType }) : respond(companyStatus, { error: 'boom' })
    }
    if (url.pathname === '/api/companies/c1/fiscal-years') return respond(200, years)
    if (url.pathname === '/api/companies/c1/balance-sheet') {
      const id = url.searchParams.get('fiscalYearId') ?? ''
      const status = statuses[id] ?? 200
      return status === 200 ? respond(200, sheets[id]) : respond(status, { error: 'boom' })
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

const balanceSheetCalls = () =>
  fetchMock.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname === '/api/companies/c1/balance-sheet')
    .map((url) => url.searchParams.get('fiscalYearId'))

const headersOf = (table: HTMLElement) => within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim())
const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent?.replace(/[\u00a0\u202f]/g, ' ').trim())
const rowOf = (table: HTMLElement, label: string | RegExp) => within(table).getByText(label).closest('tr') as HTMLElement

describe('balance sheet page of an association', () => {
  it('shows N-1 after the N columns, Net only on the actif (art. 421-1)', async () => {
    render(<BalanceSheetPage />)
    const actif = await screen.findByRole('table', { name: 'Actif' })
    const passif = screen.getByRole('table', { name: 'Passif' })

    expect(headersOf(actif)).toEqual(['Libellé', 'Brut', 'Amortissement', 'Exercice N', 'Exercice N-1'])
    expect(headersOf(passif)).toEqual(['Libellé', 'Exercice N', 'Exercice N-1'])
    // N: Brut, Amortissement, Net; N-1: the net of 2025 (900 - 100 = 700), no Brut for N-1
    expect(cellsOf(rowOf(actif, 'Immobilisations corporelles')).slice(1)).toEqual(['1 000,00 €', '200,00 €', '800,00 €', '700,00 €'])
    expect(cellsOf(rowOf(passif, 'Fonds propres sans droit de reprise')).slice(1)).toEqual(['5 000,00 €', '5 000,00 €'])
    expect(balanceSheetCalls()).toEqual(expect.arrayContaining(['fy-2026', 'fy-2025']))
  })

  it('says which years N and N-1 are, with their periods', async () => {
    render(<BalanceSheetPage />)
    await screen.findByRole('table', { name: 'Actif' })
    // A no-break space before each colon, as elsewhere in the app
    expect(document.getElementById('bs-periods')?.textContent).toContain(
      'Exercice N\u00a0: 2026 (du 01/01/2026 au 31/12/2026). Exercice N-1\u00a0: 2025 (du 01/01/2025 au 31/12/2025).',
    )
    expect(screen.getByText(/Exercice N-1\s: montants nets d.amortissements \(règlement ANC 2018-06, art\. 421-1\)\./)).toBeInTheDocument()
  })

  it('shows an empty N-1 column, and sends no request for it, on the first fiscal year', async () => {
    years = [YEARS[1]]
    render(<BalanceSheetPage />)
    const passif = await screen.findByRole('table', { name: 'Passif' })

    expect(headersOf(passif)).toEqual(['Libellé', 'Exercice N', 'Exercice N-1'])
    expect(cellsOf(rowOf(passif, 'Fonds propres sans droit de reprise')).slice(1)).toEqual(['5 000,00 €', ''])
    expect(document.getElementById('bs-periods')?.textContent).toContain(
      'Exercice N-1\u00a0: aucun exercice précédent, la colonne reste vide.',
    )
    expect(balanceSheetCalls()).toEqual(['fy-2026'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps N and tells that N-1 is unavailable, then replays only the N-1 request', async () => {
    statuses['fy-2025'] = 500
    const user = userEvent.setup()
    render(<BalanceSheetPage />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Exercice N-1 indisponible')).toBeInTheDocument()
    expect(alert).toHaveTextContent("Les montants de l'exercice N-1 n'ont pas pu être chargés. Les montants de l'exercice N restent affichés.")
    const passif = screen.getByRole('table', { name: 'Passif' })
    expect(cellsOf(rowOf(passif, 'Fonds propres sans droit de reprise')).slice(1)).toEqual(['5 000,00 €', ''])

    statuses['fy-2025'] = 200
    const before = balanceSheetCalls()
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(cellsOf(rowOf(screen.getByRole('table', { name: 'Passif' }), 'Fonds propres sans droit de reprise')).slice(1)).toEqual(['5 000,00 €', '5 000,00 €']))
    expect(balanceSheetCalls().slice(before.length)).toEqual(['fy-2025'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('has no Variante control and prints no form code', async () => {
    render(<BalanceSheetPage />)
    await screen.findByRole('table', { name: 'Passif' })
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Variante' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Code' })).not.toBeInTheDocument()
    expect(screen.queryByText('DD')).not.toBeInTheDocument()
  })

  it('names the result and the pending allocation with excédent and déficit, found by resultLineId', async () => {
    // 1 200,00 for the year and a deficit of 300,00 of 2025 not allocated yet: the line holds 900,00
    sheets['fy-2026'] = sheet({ immo: { brut: 1000, amort: 200, net: 800 }, resultLine: 900, netResult: 1200 })
    render(<BalanceSheetPage />)
    const note = await screen.findByText(/en instance d.affectation \(compte 12\)/)
    expect(note.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toBe(
      "Excédent de l'exercice : 1 200,00 €, et déficit antérieur de 300,00 € en instance d'affectation (compte 12), inclus sur la ligne.",
    )
    expect(document.body.textContent).not.toMatch(/bénéfice|perte/i)
  })

  it('says déficit for a negative year and excédent for an earlier surplus', async () => {
    // -200,00 for the year and 500,00 of 2025 still in 12: the line holds 300,00
    sheets['fy-2026'] = sheet({ immo: { brut: 1000, amort: 200, net: 800 }, resultLine: 300, netResult: -200 })
    render(<BalanceSheetPage />)
    const note = await screen.findByText(/en instance d.affectation \(compte 12\)/)
    expect(note.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toBe(
      "Déficit de l'exercice : 200,00 €, et excédent antérieur de 500,00 € en instance d'affectation (compte 12), inclus sur la ligne.",
    )
  })

  it('says excédent ou déficit when the year is at zero', async () => {
    sheets['fy-2026'] = sheet({ immo: { brut: 1000, amort: 200, net: 800 }, resultLine: 300, netResult: 0 })
    render(<BalanceSheetPage />)
    const note = await screen.findByText(/en instance d.affectation \(compte 12\)/)
    expect(note.textContent?.replace(/[\u00a0\u202f]/g, ' ')).toBe(
      "Excédent ou déficit de l'exercice : 0,00 €, et excédent antérieur de 300,00 € en instance d'affectation (compte 12), inclus sur la ligne.",
    )
  })

  it('shows no pending allocation notice when the layout has no result line', async () => {
    sheets['fy-2026'] = { ...(sheets['fy-2026'] as object), resultLineId: undefined }
    render(<BalanceSheetPage />)
    await screen.findByRole('table', { name: 'Passif' })
    expect(screen.queryByText(/en instance d.affectation/)).not.toBeInTheDocument()
  })

  it('speaks of the association and of excédent ou déficit in its descriptions', async () => {
    render(<BalanceSheetPage />)
    await screen.findByRole('table', { name: 'Passif' })
    expect(screen.getByText("Ce que l'association possède (actif) et ce qu'elle doit (passif) à la clôture de l'exercice.")).toBeInTheDocument()
    expect(document.body.textContent).toContain('un exercice clôturé présente son excédent ou son déficit réel sur la ligne')
  })

  it('keeps a line that is zero in N and not in N-1 when hiding the zero lines', async () => {
    sheets['fy-2025'] = sheet({ immo: { brut: 900, amort: 100, net: 700 }, resultLine: -300, netResult: -300, zeroLine: 250 })
    render(<BalanceSheetPage />)
    const actif = await screen.findByRole('table', { name: 'Actif' })
    // "Stocks" is 0,00 € in 2026 and 250,00 € in 2025: kept; the switch counts only lines at zero in both years
    expect(within(actif).getByText('Stocks')).toBeInTheDocument()
  })

  it('hides a line that is zero in N and in N-1', async () => {
    render(<BalanceSheetPage />)
    const actif = await screen.findByRole('table', { name: 'Actif' })
    expect(within(actif).queryByText('Stocks')).not.toBeInTheDocument()
  })

  it('keeps the Tab order Exercice, Actualiser, Masquer les lignes à zéro, with no variant stop', async () => {
    const user = userEvent.setup()
    render(<BalanceSheetPage />)
    await screen.findByRole('table', { name: 'Passif' })
    screen.getByRole('combobox', { name: 'Exercice' }).focus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Actualiser' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('switch', { name: 'Masquer les lignes à zéro' })).toHaveFocus()
  })

  it('says the legal type is unavailable, instead of showing the company screen, and replays only that request', async () => {
    companyStatus = 500
    const user = userEvent.setup()
    render(<BalanceSheetPage />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Forme juridique indisponible')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Passif' })).not.toBeInTheDocument()
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()

    companyStatus = 200
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('table', { name: 'Passif' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getAllByRole('columnheader', { name: 'Exercice N-1' }).length).toBeGreaterThan(0)
  })

  it('shows the skeleton, never the company layout, until the legal type is known', async () => {
    let release: () => void = () => {}
    companyDelay = new Promise<void>((resolve) => {
      release = resolve
    })
    render(<BalanceSheetPage />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByLabelText('Chargement du bilan')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
    expect(screen.queryByText(/Ce que la société possède/)).not.toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Actif' })).not.toBeInTheDocument()

    release()
    expect(await screen.findByRole('table', { name: 'Actif' })).toBeInTheDocument()
    expect(screen.queryByText('Variante')).not.toBeInTheDocument()
  })
})

describe('balance sheet page of a company', () => {
  it('has no N-1 column, keeps the Variante selector, the form codes and its words', async () => {
    legalType = 'SAS'
    render(<BalanceSheetPage />)
    const passif = await screen.findByRole('table', { name: 'Passif' })

    expect(headersOf(passif)).toEqual(['Code', 'Libellé', 'Net'])
    expect(screen.queryByText('Exercice N-1')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Variante' })).toBeInTheDocument()
    expect(screen.getByText('DD')).toBeInTheDocument()
    expect(screen.getByText("Ce que la société possède (actif) et ce qu'elle doit (passif) à la clôture de l'exercice.")).toBeInTheDocument()
    // Only the year shown is requested: N-1 is an association feature
    expect(balanceSheetCalls()).toEqual(['fy-2026'])
  })
})
