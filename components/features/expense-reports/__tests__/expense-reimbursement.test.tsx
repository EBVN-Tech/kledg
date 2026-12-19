/**
 * Detail of an expense report: the « Remboursement » card works on the amount
 * the API says is still owed (`amountCents`: the report minus its waivers),
 * never on the total of the report (UX spec of KL-140, criterion 7 of KL-10).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({ can: () => true, denied: (what: string) => `Votre rôle ne permet pas de ${what}` }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

import { ExpenseReportDetailView, type ExpenseReportDetailData } from '../expense-report-detail'

const REPORT_URL = '/api/expense-reports/ndf-1'

interface Candidate {
  entryLineId: string
  entryNumber: string
  date: string
  description: string
  amountCents: number
  exact: boolean
}

type Claimant = ExpenseReportDetailData['claimant']
const VOLUNTEER: Claimant = { id: 'cl-1', name: 'Marie Dupont', kind: 'VOLUNTEER', auxiliaryAccountNumber: 'B00001', accountCode: null }
const EMPLOYEE: Claimant = { id: 'cl-2', name: 'Paul Salarié', kind: 'EMPLOYEE', auxiliaryAccountNumber: 'S00001', accountCode: null }

function report(over: Partial<ExpenseReportDetailData> = {}): ExpenseReportDetailData {
  return {
    id: 'ndf-1',
    number: 'NDF-2026-0007',
    label: null,
    periodStart: '2026-03-01',
    periodEnd: '2026-03-31',
    status: 'posted',
    storedStatus: 'VALIDATED',
    own: false,
    selfValidated: false,
    ownValidation: null,
    returnNote: null,
    vatExempt: false,
    claimant: VOLUNTEER,
    totalInclTaxCents: 10_000,
    recoverableVatCents: 0,
    totalExpenseCents: 10_000,
    waivedCents: 3_000,
    vatByRate: [],
    letteringCode: null,
    entry: { id: 'e-1', entryNumber: '2026-0391', status: 'validated' },
    mileageBaselines: {},
    lines: [],
    ...over,
  }
}

const payment = (cents: number, over: Partial<Candidate> = {}): Candidate => ({
  entryLineId: `l-${cents}`,
  entryNumber: `2026-${cents}`,
  date: '2026-04-12',
  description: 'Virement Marie Dupont',
  amountCents: cents,
  exact: false,
  ...over,
})

interface Server {
  report?: ExpenseReportDetailData
  /** Answer of GET .../reimbursement; 'fail' rejects the request, 'pending' never answers. */
  reimbursement?: { amountCents: number; candidates: Candidate[] } | 'fail' | 'pending'
  /** Answer of POST .../reimbursement. */
  post?: () => Response
}

/** A fake server; the waivers list stays empty (the waiver cards are not under test). */
function serve(server: Server = {}) {
  const current = server.report ?? report()
  const calls: string[] = []
  let loads = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${url}`)
      if (url === REPORT_URL) return new Response(JSON.stringify(current))
      if (url === `${REPORT_URL}/waivers`) return new Response(JSON.stringify({ remainingCents: 0, waivers: [], warnings: [] }))
      if (url === `${REPORT_URL}/reimbursement` && method === 'POST') return server.post ? server.post() : new Response(JSON.stringify({ code: 'AA' }))
      if (url === `${REPORT_URL}/reimbursement`) {
        loads += 1
        const answer = server.reimbursement ?? { amountCents: 7_000, candidates: [payment(7_000, { exact: true })] }
        if (answer === 'pending') return new Promise<Response>(() => {})
        if (answer === 'fail') throw new TypeError('Failed to fetch')
        return new Response(JSON.stringify({ ...answer, lettered: false }))
      }
      return new Response(JSON.stringify({}), { status: 404 })
    }),
  )
  return { calls, loads: () => loads }
}

function renderDetail() {
  return render(<ExpenseReportDetailView companyId="co-1" reportId="ndf-1" />)
}

const reimbursementCard = () => screen.getByRole('heading', { name: 'Remboursement' }).closest('[data-slot="card"]') as HTMLElement
const letterButton = () => screen.getByRole('button', { name: 'Lettrer avec le remboursement' })
/** The paragraph whose whole text (amounts included) matches, inside the card. */
const line = (pattern: RegExp) => within(reimbursementCard()).queryByText((_, element) => element?.tagName === 'P' && pattern.test(element.textContent ?? ''))

const REMAINING = /^Reste dû\s*:\s*70,00\s*€\s*\(note de 100,00\s*€, moins 30,00\s*€ abandonnés\)\.$/
const SELECTION = (selected: string, owed: string) => new RegExp(`^Sélection ${selected}\\s*€ sur le reste dû de ${owed}\\s*€$`)
const HINT = /^La sélection doit faire exactement 70,00\s*€\.$/
const ORDER = 'Une fois la note remboursée, elle ne peut plus être abandonnée.'

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('« Remboursement » card, report partly waived', () => {
  it('shows what is owed and enables the button on the 70,00 € payment, disables it on the 100,00 € one', async () => {
    serve({ reimbursement: { amountCents: 7_000, candidates: [payment(7_000, { exact: true }), payment(10_000)] } })
    const user = userEvent.setup()
    renderDetail()

    await waitFor(() => expect(line(REMAINING)).toBeInTheDocument())
    expect(line(SELECTION('70,00', '70,00'))).toBeInTheDocument()
    expect(letterButton()).toBeEnabled()

    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-7000' }))
    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-10000' }))
    expect(line(SELECTION('100,00', '70,00'))).toBeInTheDocument()
    expect(letterButton()).toBeDisabled()
  })

  it('compares the selection with the amount returned by the API, never with the total of the report', async () => {
    serve({ report: report({ totalInclTaxCents: 12_000, waivedCents: 5_000 }), reimbursement: { amountCents: 7_000, candidates: [payment(7_000, { exact: true }), payment(12_000)] } })
    const user = userEvent.setup()
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())

    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-7000' }))
    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-12000' }))
    expect(letterButton()).toBeDisabled()
  })

  it('shows « La sélection doit faire exactement 70,00 €. » for a selection above 0 that differs, and the disabled button points to it', async () => {
    serve({ reimbursement: { amountCents: 7_000, candidates: [payment(7_000, { exact: true }), payment(5_000)] } })
    const user = userEvent.setup()
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    // A matching selection: no hint
    expect(line(HINT)).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-7000' }))
    // An empty selection: no hint either
    expect(line(HINT)).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-5000' }))
    const hint = line(HINT)
    expect(hint).toBeInTheDocument()
    expect(letterButton()).toBeDisabled()
    expect(letterButton()).toHaveAttribute('aria-describedby', hint?.id)
    // The selection and the hint share one polite live region
    expect(hint?.parentElement).toHaveAttribute('aria-live', 'polite')
    expect(line(SELECTION('50,00', '70,00'))?.parentElement).toBe(hint?.parentElement)
  })

  it('words the description and the empty text with the remaining and the waived amounts', async () => {
    serve({ reimbursement: { amountCents: 7_000, candidates: [] } })
    renderDetail()
    const card = within(await screen.findByRole('heading', { name: 'Remboursement' }).then(reimbursementCard))
    expect(await card.findByText(/Aucun virement rapproché de 70,00\s*€ ou moins au débit du compte du bénéficiaire pour l’instant\. Le reste dû tient compte des 30,00\s*€ abandonnés\s*: rapprochez le virement de 70,00\s*€ avec ce compte, puis revenez ici\./)).toBeInTheDocument()
    expect(card.getByText(/Choisissez le virement rapproché qui rembourse le reste dû de la note\s*: Kledg lettre la ligne du bénéficiaire, les abandons et ce virement ensemble, et la note devient remboursée\./)).toBeInTheDocument()
  })

  it('keeps « Validez d’abord l’écriture… » after the waived description while the entry is a draft', async () => {
    serve({ report: report({ entry: { id: 'e-1', entryNumber: '2026-0391', status: 'draft' } }) })
    renderDetail()
    expect(await screen.findByText(/et la note devient remboursée\. Validez d’abord l’écriture de la note dans Écritures\./)).toBeInTheDocument()
  })

  it('shows 12 345,67 € and 0,01 € as amounts that never wrap inside the figure', async () => {
    serve({
      report: report({ totalInclTaxCents: 1_234_568, waivedCents: 1 }),
      reimbursement: { amountCents: 1_234_567, candidates: [payment(1_234_567, { exact: true }), payment(1)] },
    })
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    const amounts = Array.from(reimbursementCard().querySelectorAll('[data-slot="amount"]'))
    for (const expected of [/^12\s345,67\s€$/, /^0,01\s€$/]) {
      const found = amounts.filter((a) => expected.test(a.textContent ?? ''))
      expect(found.length, String(expected)).toBeGreaterThan(0)
      expect(found.every((a) => a.className.includes('whitespace-nowrap'))).toBe(true)
    }
  })
})

describe('« Remboursement » card, order line', () => {
  it('reminds a volunteer report with waivers that a reimbursed note can no longer be waived', async () => {
    serve()
    renderDetail()
    expect(await within(await screen.findByRole('heading', { name: 'Remboursement' }).then(reimbursementCard)).findByText(ORDER)).toBeInTheDocument()
  })

  it('shows no such line for another kind of claimant', async () => {
    serve({ report: report({ claimant: EMPLOYEE, waivedCents: 0 }), reimbursement: { amountCents: 10_000, candidates: [payment(10_000, { exact: true })] } })
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    expect(within(reimbursementCard()).queryByText(ORDER)).toBeNull()
  })
})

describe('« Remboursement » card, report without waiver', () => {
  const plain = () => report({ waivedCents: 0, claimant: EMPLOYEE })

  it('keeps the current description, empty text and « Sélection X sur Y » (Y read from the API)', async () => {
    serve({ report: plain(), reimbursement: { amountCents: 10_000, candidates: [] } })
    renderDetail()
    const card = within(await screen.findByRole('heading', { name: 'Remboursement' }).then(reimbursementCard))
    expect(await card.findByText('Aucun virement rapproché au débit du compte du bénéficiaire pour l’instant. Rapprochez la transaction bancaire du remboursement avec ce compte, puis revenez ici.')).toBeInTheDocument()
    expect(card.getByText('Choisissez le virement rapproché qui rembourse la note : Kledg lettre la ligne du bénéficiaire avec lui, et la note devient remboursée.')).toBeInTheDocument()
    expect(card.getByText(/^Sélection 0,00\s*€ sur 100,00\s*€$/, { selector: 'p' })).toBeInTheDocument()
    expect(card.queryByText(/Reste dû/)).toBeNull()
  })

  it('letters on the exact payment', async () => {
    const { calls } = serve({ report: plain(), reimbursement: { amountCents: 10_000, candidates: [payment(10_000, { exact: true })] } })
    const user = userEvent.setup()
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    await user.click(letterButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note de frais lettrée avec son remboursement'))
    expect(calls).toContain(`POST ${REPORT_URL}/reimbursement`)
  })
})

describe('« Remboursement » card, loading and failure', () => {
  it('shows a skeleton, no amount and a disabled button before the API answers', async () => {
    serve({ reimbursement: 'pending' })
    renderDetail()
    await screen.findByRole('heading', { name: 'Remboursement' })
    const card = reimbursementCard()
    expect(card.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    expect(within(card).queryByText(/Reste dû/)).toBeNull()
    expect(within(card).queryByText(/Sélection/)).toBeNull()
    expect(letterButton()).toBeDisabled()
  })

  it('shows an alert with « Réessayer » and no button when the load fails, then loads on retry', async () => {
    const { loads } = serve({ reimbursement: 'fail' })
    const user = userEvent.setup()
    renderDetail()
    const alert = await within(await screen.findByRole('heading', { name: 'Remboursement' }).then(reimbursementCard)).findByRole('alert')
    expect(alert).toHaveTextContent('Le remboursement ne s’est pas chargé. Réessayez.')
    expect(screen.queryByRole('button', { name: 'Lettrer avec le remboursement' })).toBeNull()
    expect(within(reimbursementCard()).queryByText(/Sélection/)).toBeNull()

    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(loads()).toBe(2))
  })
})

describe('« Remboursement » card, refusal and keyboard', () => {
  it('shows the message of a refused POST in a toast and keeps the selection', async () => {
    serve({ post: () => new Response(JSON.stringify({ error: 'Les virements choisis font 100,00 €, le reste dû est de 70,00 €' }), { status: 400 }) })
    const user = userEvent.setup()
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    await user.click(letterButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Les virements choisis font 100,00 €, le reste dû est de 70,00 €'))
    expect(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-7000' })).toBeChecked()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('reaches each checkbox then the button by Tab, in list order', async () => {
    serve({ reimbursement: { amountCents: 7_000, candidates: [payment(7_000, { exact: true }), payment(5_000)] } })
    const user = userEvent.setup()
    renderDetail()
    await waitFor(() => expect(letterButton()).toBeEnabled())
    screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-7000' }).focus()
    await user.tab()
    expect(screen.getByRole('checkbox', { name: 'Virement du 2026-04-12, écriture n° 2026-5000' })).toHaveFocus()
    await user.tab()
    expect(letterButton()).toHaveFocus()
  })
})

describe('« Remboursement » card, when it is absent', () => {
  it('is absent for a report waived in full', async () => {
    const { calls } = serve({ report: report({ status: 'abandoned', waivedCents: 10_000 }) })
    renderDetail()
    await screen.findByText('Abandonnée')
    expect(screen.queryByRole('heading', { name: 'Remboursement' })).toBeNull()
    expect(calls.some((c) => c.endsWith('/reimbursement'))).toBe(false)
  })

  it('is absent for a report already reimbursed', async () => {
    serve({ report: report({ status: 'reimbursed', letteringCode: 'AA' }) })
    renderDetail()
    await screen.findByText('Remboursée')
    expect(screen.queryByRole('heading', { name: 'Remboursement' })).toBeNull()
  })
})
