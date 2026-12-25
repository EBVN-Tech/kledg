import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TransactionsDataTable } from '../transactions-data-table'
import type { BankTransaction } from '../transactions-types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock('@/components/features/justificatifs/justificatif-preview-dialog', () => ({ JustificatifPreviewDialog: () => null }))
vi.mock('@/components/features/accounting/entry-preview-dialog', () => ({ EntryPreviewDialog: () => null }))

function tx(id: string, day: string, amount: number, side: 'debit' | 'credit', extra: Partial<BankTransaction> = {}): BankTransaction {
  return {
    id,
    amount,
    date: `${day}T00:00:00.000Z`,
    label: `Libellé ${id}`,
    reference: null,
    side,
    reconciled: false,
    counterpartyName: `Contrepartie ${id}`,
    operationType: 'transfer',
    bankAccount: { id: 'ba', name: 'compte-principal', displayName: 'Compte principal', iban: null },
    ...extra,
  }
}

const page1 = [tx('t1', '2026-03-01', 100.1, 'credit'), tx('t2', '2026-03-02', 0.2, 'debit', { reconciled: true })]
const page2 = [tx('t3', '2026-03-03', 1000, 'credit')]

/** Text of the cell of `column` (header text) in the row of `rowName`. */
function cell(rowName: string, column: string) {
  const table = screen.getByRole('table')
  const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent)
  const row = within(table).getByText(rowName).closest('tr')!
  return within(row).getAllByRole('cell')[headers.indexOf(column)].textContent
}

describe('TransactionsDataTable', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows French dates, signed amounts and a running balance in cents that continues across pages', () => {
    const { rerender } = render(<TransactionsDataTable data={page1} balanceBefore={1000} hasMore onLoadMore={vi.fn()} />)
    expect(cell('Contrepartie t1', 'Date')).toBe('01/03/2026')
    expect(cell('Contrepartie t1', 'Montant')).toMatch(/^\+100,10\s€$/)
    expect(cell('Contrepartie t2', 'Montant')).toMatch(/^-0,20\s€$/)
    // 1000 + 100.10 - 0.20, exact
    expect(cell('Contrepartie t2', 'Solde')).toMatch(/^1\s099,90\s€$/)
    expect(cell('Contrepartie t1', 'Catégorie')).toBe('Virement')
    expect(screen.getByText(/2 transactions affichées, la suite se charge en descendant/)).toBeInTheDocument()

    rerender(<TransactionsDataTable data={[...page1, ...page2]} balanceBefore={1000} hasMore={false} onLoadMore={vi.fn()} />)
    expect(cell('Contrepartie t3', 'Solde')).toMatch(/^2\s099,90\s€$/)
    const footer = screen.getByText('Total').closest('tr')!
    expect(footer.textContent).toMatch(/\+1\s099,90\s€/)
    expect(screen.queryByRole('button', { name: 'Charger plus' })).not.toBeInTheDocument()
  })

  it('offers to attach a receipt on a company page, to the transaction of the row, and reads the list again', async () => {
    const refresh = vi.fn()
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input) =>
      String(input).endsWith('/attach') ? Response.json({ destination: 'kledg' }) : Response.json({ receipt: { id: 'r9', status: 'staged' } }, { status: 201 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<TransactionsDataTable data={[tx('t1', '2026-03-01', 12, 'debit', { bankAccount: { id: 'ba', name: 'pro', displayName: null, iban: null, bankConnection: { provider: 'PONTO' } } })]} companyId="c1" onRefresh={refresh} />)
    expect(cell('Contrepartie t1', 'Pièces')).toBe('Joindre')
    await userEvent.click(screen.getByRole('button', { name: 'Joindre un justificatif à la transaction Contrepartie t1' }))
    await userEvent.upload(screen.getByTestId('attach-receipt-input'), new File(['%PDF-1.7'], 'ticket.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual(['/api/receipts/staged', '/api/receipts/staged/r9/attach'])
    expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toEqual({ transactionId: 't1' })
  })

  it('offers no attach outside a company page (the group view)', () => {
    render(<TransactionsDataTable data={page1} showCompanyColumn />)
    expect(screen.queryByRole('button', { name: /Joindre un justificatif/ })).toBeNull()
  })

  it('names every control in French', () => {
    render(<TransactionsDataTable data={page1} />)
    expect(screen.getByRole('checkbox', { name: 'Sélectionner toutes les transactions affichées' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Sélectionner la transaction Contrepartie t1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actions sur la transaction Contrepartie t1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Colonnes' })).toBeInTheDocument()
    expect(screen.getByText('Non rapprochée')).toBeInTheDocument()
    expect(screen.getByText('Rapprochée')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Rows per page|Open menu|Select all|View/)
  })

  it('shows skeleton rows, the empty message and a retry on error', async () => {
    const { rerender } = render(<TransactionsDataTable data={[]} loading />)
    expect(document.querySelectorAll('[data-slot="table-skeleton"]').length).toBeGreaterThan(0)

    rerender(<TransactionsDataTable data={[]} empty="Aucune transaction ne correspond aux filtres." />)
    expect(screen.getByText('Aucune transaction ne correspond aux filtres.')).toBeInTheDocument()

    const onRetry = vi.fn()
    rerender(<TransactionsDataTable data={[]} error="Exercice introuvable" onRetry={onRetry} />)
    expect(screen.getByText('Exercice introuvable')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('reconciles the selected unreconciled transactions in one request', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ reconciled: 1, failed: 0 })))
    vi.stubGlobal('fetch', fetchMock)
    const onRefresh = vi.fn()
    const user = userEvent.setup()
    render(<TransactionsDataTable data={page1} onRefresh={onRefresh} companyId="c1" />)

    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner toutes les transactions affichées' }))
    expect(screen.getByText('2 transactions sélectionnées')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Rapprocher (1)' }))

    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/transactions/bulk-reconcile')
    expect(JSON.parse(init.body as string)).toEqual({ transactionIds: ['t1'] })
  })

  describe('when a bulk action leaves lines out', () => {
    const HELLOASSO = 'Ligne HelloAsso : supprimée, elle reviendrait à la prochaine synchronisation.'
    const RECONCILED = 'Transaction rapprochée : annulez d’abord le rapprochement.'
    const lines = [
      tx('h1', '2026-03-01', 10, 'credit'),
      tx('h2', '2026-03-02', 20, 'credit'),
      tx('r1', '2026-03-03', 30, 'credit', { reconciled: true }),
      tx('ok', '2026-03-04', 40, 'credit'),
    ]
    const refused = (ids: string[], error: string) => ids.map((transactionId) => ({ transactionId, error }))

    /** Answers every bulk request with `body`. */
    function answer(body: unknown, init?: ResponseInit) {
      const fetchMock = vi.fn(async () => Response.json(body, init))
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }

    async function tick(user: ReturnType<typeof userEvent.setup>, ...ids: string[]) {
      for (const id of ids) await user.click(screen.getByRole('checkbox', { name: `Sélectionner la transaction Contrepartie ${id}` }))
    }

    async function remove(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: /^Supprimer \(/ }))
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }))
    }

    it('says why one line was not deleted, in the words of the server, without any toast', async () => {
      answer({ deleted: 0, failed: 1, errors: refused(['h1'], HELLOASSO) })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1')
      await remove(user)

      const alert = await screen.findByRole('alert')
      expect(within(alert).getByText("1 transaction n'a pas été supprimée")).toBeInTheDocument()
      expect(within(alert).getByText(HELLOASSO)).toBeInTheDocument()
      expect(alert.textContent).toBe(`1 transaction n'a pas été supprimée${HELLOASSO}`)
      expect(toast.success).not.toHaveBeenCalled()
      expect(toast.warning).not.toHaveBeenCalled()
    })

    it('shows each distinct reason once with its number of lines, and how many lines were deleted', async () => {
      answer({ deleted: 1, failed: 3, errors: [...refused(['h1', 'h2'], HELLOASSO), ...refused(['r1'], RECONCILED)] })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1', 'h2', 'r1', 'ok')
      await remove(user)

      const alert = await screen.findByRole('alert')
      expect(within(alert).getByText("3 transactions n'ont pas été supprimées")).toBeInTheDocument()
      const reasons = within(within(alert).getByRole('region', { name: 'Raisons' })).getAllByRole('listitem')
      expect(reasons.map((reason) => reason.textContent)).toEqual([`2 transactions${HELLOASSO}`, `1 transaction${RECONCILED}`])
      expect(within(alert).getByText('1 transaction a été supprimée.')).toBeInTheDocument()
      expect(toast.success).not.toHaveBeenCalled()
      expect(toast.warning).not.toHaveBeenCalled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it.each([
      {
        action: /^Rapprocher \(/,
        body: { reconciled: 2, failed: 1, errors: refused(['h1'], HELLOASSO) },
        title: "1 transaction n'a pas été rapprochée",
        processed: '2 transactions ont été rapprochées.',
      },
      {
        action: /^Annuler le rapprochement \(/,
        body: { unreconciled: 1, failed: 2, errors: refused(['r1', 'h1'], HELLOASSO) },
        title: "Le rapprochement de 2 transactions n'a pas été annulé",
        processed: 'Le rapprochement de 1 transaction a été annulé.',
      },
    ])('says "$title" with its own last line', async ({ action, body, title, processed }) => {
      answer(body)
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1', 'h2', 'r1', 'ok')
      await user.click(screen.getByRole('button', { name: action }))

      const alert = await screen.findByRole('alert')
      expect(within(alert).getByText(title)).toBeInTheDocument()
      expect(within(alert).getByText(processed)).toBeInTheDocument()
      expect(within(alert).getByText(HELLOASSO)).toBeInTheDocument()
      expect(toast.success).not.toHaveBeenCalled()
    })

    const ticked = () =>
      lines.map((t) => t.id).filter((id) => screen.getByRole('checkbox', { name: `Sélectionner la transaction Contrepartie ${id}` }).getAttribute('aria-checked') === 'true')

    it('keeps exactly the refused lines ticked once the list is read again', async () => {
      // h2 is refused, h1 and ok are reconciled, r1 is ticked but never sent
      const fetchMock = answer({ reconciled: 2, failed: 1, errors: refused(['h2'], HELLOASSO) })
      const user = userEvent.setup()
      const onRefresh = vi.fn()
      const { rerender } = render(<TransactionsDataTable data={lines} companyId="c1" onRefresh={onRefresh} />)

      await tick(user, 'h1', 'h2', 'r1', 'ok')
      await user.click(screen.getByRole('button', { name: 'Rapprocher (3)' }))
      await waitFor(() => expect(onRefresh).toHaveBeenCalled())
      expect(fetchMock).toHaveBeenCalledOnce()

      rerender(<TransactionsDataTable data={[]} loading companyId="c1" onRefresh={onRefresh} />)
      rerender(<TransactionsDataTable data={lines} companyId="c1" onRefresh={onRefresh} />)

      expect(ticked()).toEqual(['h2'])
      expect(screen.getByRole('button', { name: 'Rapprocher (1)' })).toBeEnabled()
    })

    it('keeps the message while the list loads, ends empty or fails', async () => {
      answer({ deleted: 0, failed: 1, errors: refused(['h1'], HELLOASSO) })
      const user = userEvent.setup()
      const { rerender } = render(<TransactionsDataTable data={lines} companyId="c1" />)
      await tick(user, 'h1')
      await remove(user)
      await screen.findByText(HELLOASSO)

      rerender(<TransactionsDataTable data={[]} loading companyId="c1" />)
      expect(screen.getByRole('alert')).toHaveTextContent(HELLOASSO)
      rerender(<TransactionsDataTable data={[]} empty="Aucune transaction." companyId="c1" />)
      expect(screen.getByRole('alert')).toHaveTextContent(HELLOASSO)
      rerender(<TransactionsDataTable data={[]} error="Exercice introuvable" companyId="c1" />)
      expect(screen.getByText('Exercice introuvable')).toBeInTheDocument()
      expect(screen.getByText(HELLOASSO)).toBeInTheDocument()
    })

    it('removes the previous message as soon as another bulk action starts', async () => {
      answer({ deleted: 0, failed: 1, errors: refused(['h1'], HELLOASSO) })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)
      await tick(user, 'h1')
      await remove(user)
      await screen.findByText(HELLOASSO)

      // The next request never answers: the message is gone while it runs
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
      await user.click(screen.getByRole('button', { name: 'Rapprocher (1)' }))

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('warns that an unreadable answer is unknown, reads the list again and keeps the selection', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>proxy</html>', { status: 200 })))
      const user = userEvent.setup()
      const onRefresh = vi.fn()
      render(<TransactionsDataTable data={lines} companyId="c1" onRefresh={onRefresh} />)

      await tick(user, 'h1', 'ok')
      await remove(user)

      await waitFor(() => expect(onRefresh).toHaveBeenCalled())
      expect(toast.warning).toHaveBeenCalledWith("Kledg n'a pas pu lire la réponse du serveur. Vérifiez la liste avant de recommencer.")
      expect(toast.success).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(ticked()).toEqual(['h1', 'ok'])
    })

    it('keeps the dialog and the selection when the request is refused', async () => {
      answer({ error: 'Accès refusé' }, { status: 403 })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1')
      await remove(user)

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Accès refusé'))
      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
      expect(screen.queryByText('1 transaction n\'a pas été supprimée')).not.toBeInTheDocument()
    })

    /** Lets the closing dialog give the focus back before reading it. */
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

    it('gives the message the focus after a toolbar action', async () => {
      answer({ reconciled: 0, failed: 1, errors: refused(['h1'], HELLOASSO) })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1')
      await user.click(screen.getByRole('button', { name: 'Rapprocher (1)' }))

      const alert = await screen.findByRole('alert')
      await settled()
      expect(alert).toHaveFocus()
      expect(alert).toHaveClass('scroll-mt-20')
    })

    it('gives the message the focus once the dialog of « Supprimer » is closed', async () => {
      answer({ deleted: 0, failed: 1, errors: refused(['h1'], HELLOASSO) })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1')
      await remove(user)

      const alert = await screen.findByRole('alert')
      await settled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(alert).toHaveFocus()
    })

    it('reaches the reasons then « Masquer le message » by Tab, which hides it and goes back to the selection', async () => {
      answer({ deleted: 0, failed: 2, errors: [...refused(['h1'], HELLOASSO), ...refused(['r1'], RECONCILED)] })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)
      await tick(user, 'h1', 'r1')
      await remove(user)
      const alert = await screen.findByRole('alert')
      await settled()

      await user.tab()
      expect(within(alert).getByRole('region', { name: 'Raisons' })).toHaveFocus()
      await user.tab()
      const hide = within(alert).getByRole('button', { name: 'Masquer le message' })
      expect(hide).toHaveFocus()
      expect(hide).toHaveAttribute('title', 'Masquer le message')
      await user.keyboard('{Enter}')

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByText('2 transactions sélectionnées')).toHaveFocus()
      expect(ticked()).toEqual(['h1', 'r1'])
    })

    it('wraps the title and scrolls a hundred reasons apart from the title and the last line', async () => {
      const entries = Array.from({ length: 100 }, (_, i) => ({ transactionId: `e${i}`, error: `Écriture ${i} validée` }))
      answer({ unreconciled: 1, failed: 100, errors: entries })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'r1')
      await user.click(screen.getByRole('button', { name: 'Annuler le rapprochement (1)' }))

      const title = await screen.findByText("Le rapprochement de 100 transactions n'a pas été annulé")
      expect(title).toHaveClass('line-clamp-none')
      const reasons = screen.getByRole('region', { name: 'Raisons' })
      expect(within(reasons).getAllByRole('listitem')).toHaveLength(100)
      expect(reasons).toHaveClass('max-h-60', 'overflow-y-auto')
      expect(reasons).not.toContainElement(title)
      expect(reasons).not.toContainElement(screen.getByText('Le rapprochement de 1 transaction a été annulé.'))
    })

    it('behaves as a full success when the answer carries no error', async () => {
      answer({ deleted: 2, failed: 0 })
      const user = userEvent.setup()
      render(<TransactionsDataTable data={lines} companyId="c1" />)

      await tick(user, 'h1', 'ok')
      await remove(user)

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 transactions supprimées'))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByText(/Cochez des transactions/)).toBeInTheDocument()
    })
  })

  describe('on phones and small tablets', () => {
    /** matchMedia answering the compact layout query (below 1024px). */
    function compactScreen() {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query.includes('max-width'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })),
      )
    }

    it('lists each transaction as a block with its amount, balance, status and actions, without a table', () => {
      compactScreen()
      render(<TransactionsDataTable data={page1} balanceBefore={1000} />)
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      const items = within(screen.getByRole('list', { name: 'Transactions' })).getAllByRole('listitem')
      expect(items).toHaveLength(2)
      expect(items[0].textContent).toMatch(/Contrepartie t1/)
      expect(items[0].textContent).toMatch(/\+100,10\s€/)
      expect(items[0].textContent).toMatch(/01\/03\/2026/)
      expect(items[1].textContent).toMatch(/Solde 1\s099,90\s€/)
      expect(within(items[1]).getByText('Rapprochée')).toBeInTheDocument()
      expect(within(items[0]).getByRole('button', { name: 'Actions sur la transaction Contrepartie t1' })).toBeInTheDocument()
      // The column menu only makes sense for the table
      expect(screen.queryByRole('button', { name: 'Colonnes' })).not.toBeInTheDocument()
    })

    it('keeps the bulk actions in a bar at the bottom once rows are selected', async () => {
      compactScreen()
      const user = userEvent.setup()
      render(<TransactionsDataTable data={page1} companyId="c1" />)
      expect(screen.queryByRole('region', { name: 'Actions sur la sélection' })).not.toBeInTheDocument()

      await user.click(screen.getByRole('checkbox', { name: 'Sélectionner la transaction Contrepartie t1' }))
      const bar = screen.getByRole('region', { name: 'Actions sur la sélection' })
      expect(within(bar).getByRole('button', { name: 'Rapprocher (1)' })).toBeInTheDocument()
      expect(within(bar).getByRole('button', { name: /Supprimer \(1\)/ })).toBeInTheDocument()
      expect(bar.className).toMatch(/safe-area-inset-bottom/)
    })
  })
})
