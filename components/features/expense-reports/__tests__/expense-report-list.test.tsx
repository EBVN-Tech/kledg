/**
 * List of expense reports: a fully waived report reads « Abandonnée », a
 * report with a waiver shows « Montant abandonné » under its amount (table
 * and phone cards), and the status filter offers « Abandonnées » after
 * « Remboursées » (UX spec of KL-139).
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({ can: () => true, denied: (what: string) => `Votre rôle ne permet pas de ${what}` }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

import { ExpenseReportList } from '../expense-report-list'

const report = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  number: 'NDF-2026-0007',
  label: null,
  periodStart: '2026-03-01',
  periodEnd: '2026-03-31',
  status: 'posted',
  claimant: { id: 'c1', name: 'Marie Dupont', kind: 'VOLUNTEER' },
  totalInclTaxCents: 10_000,
  recoverableVatCents: 0,
  waivedCents: 0,
  lineCount: 2,
  ...over,
})

function serve(items: unknown[]) {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return new Response(JSON.stringify({ items, nextCursor: null }), { status: 200 })
    }),
  )
  return urls
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('ExpenseReportList waivers', () => {
  it('shows the « Abandonnée » badge of a fully waived report', async () => {
    serve([report({ id: 'r5', number: 'NDF-2026-0005', status: 'abandoned', totalInclTaxCents: 4_500, waivedCents: 4_500 })])
    render(<ExpenseReportList companyId="co-1" mine={false} />)
    expect((await screen.findAllByText('Abandonnée')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Comptabilisée')).toBeNull()
  })

  it('shows « Montant abandonné » under the amount of a report with a waiver, in the table and in the phone cards', async () => {
    serve([report({ waivedCents: 3_000 }), report({ id: 'r2', number: 'NDF-2026-0008' })])
    render(<ExpenseReportList companyId="co-1" mine={false} />)
    const notes = await screen.findAllByText(/Montant abandonné\s*:\s*30,00\s*€/)
    // One in the phone card, one in the table row
    expect(notes).toHaveLength(2)
    expect(screen.getAllByText(/Montant abandonné/)).toHaveLength(2)
    expect(screen.getAllByText('Comptabilisée')).toHaveLength(4)
  })

  it('offers the filter « Abandonnées » after « Remboursées » and sends it to the list', async () => {
    const urls = serve([])
    const user = userEvent.setup()
    render(<ExpenseReportList companyId="co-1" mine={false} />)
    await user.click(await screen.findByRole('combobox', { name: 'Statut' }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options.slice(-2)).toEqual(['Remboursées', 'Abandonnées'])
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Abandonnées' }))
    await waitFor(() => expect(urls.some((u) => u.includes('status=abandoned'))).toBe(true))
  })
})
