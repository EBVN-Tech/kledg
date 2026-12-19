/**
 * Detail of a volunteer's expense report: the « Abandon de frais » card (the
 * treasurer downloads the declaration, attaches the signed copy and records
 * the waiver), the « Abandons enregistrés » history, the « Abandonnée »
 * status and the amount waived (UX spec of KL-139, criteria 5 to 8 of KL-10).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const access = vi.hoisted(() => ({ granted: null as Set<string> | null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/features/companies/company-access', () => ({
  useCompanyAccess: () => ({
    can: (request: Record<string, string[]>) => Object.entries(request).every(([resource, actions]) => actions.every((a) => !access.granted || access.granted.has(`${resource}:${a}`))),
    denied: (what: string) => `Votre rôle ne permet pas de ${what}`,
  }),
  AccessNotice: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

import { ExpenseReportDetailView, type ExpenseReportDetailData } from '../expense-report-detail'

const TODAY = '2026-12-19'
const REPORT_URL = '/api/expense-reports/ndf-1'

interface Waiver {
  id: string
  amountCents: number
  date: string
  entryId: string
  entryNumber: string
  declarationFileId: string
}
interface WaiverList {
  remainingCents: number
  waivers: Waiver[]
  warnings: string[]
}

const MILEAGE_WARNING = 'Kledg ne connaît pas de barème officiel des bénévoles\u00a0: vérifiez les indemnités kilométriques de la note'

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
    claimant: { id: 'cl-1', name: 'Marie Dupont', kind: 'VOLUNTEER', auxiliaryAccountNumber: 'B00001', accountCode: null },
    totalInclTaxCents: 10_000,
    recoverableVatCents: 0,
    totalExpenseCents: 10_000,
    waivedCents: 0,
    vatByRate: [],
    letteringCode: null,
    entry: { id: 'e-1', entryNumber: '2026-0391', status: 'validated' },
    mileageBaselines: {},
    lines: [],
    ...over,
  }
}

const waiver = (over: Partial<Waiver> = {}): Waiver => ({ id: 'w-1', amountCents: 3_000, date: '2026-03-12', entryId: 'e-w1', entryNumber: '2026-0412', declarationFileId: 'f-1', ...over })

interface Server {
  report?: ExpenseReportDetailData
  waivers?: WaiverList | 'fail' | 'pending'
  /** Answer of the POST; by default a 201 that records the waiver and updates the report. */
  post?: (form: FormData) => Response
}

/** A fake server: the report and its waivers change when a waiver is recorded. */
function serve(server: Server = {}) {
  let current = server.report ?? report()
  let list: WaiverList = server.waivers && typeof server.waivers === 'object' ? server.waivers : { remainingCents: 10_000, waivers: [], warnings: [] }
  const posts: FormData[] = []
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      urls.push(`${method} ${url}`)
      if (url === `${REPORT_URL}/waivers` && method === 'POST') {
        const form = init?.body as FormData
        posts.push(form)
        if (server.post) return server.post(form)
        const cents = Math.round(Number(form.get('amount')) * 100)
        list = { ...list, remainingCents: list.remainingCents - cents, waivers: [...list.waivers, waiver({ amountCents: cents, date: String(form.get('date')) })] }
        const waived = current.waivedCents + cents
        current = { ...current, waivedCents: waived, status: waived >= current.totalInclTaxCents ? 'abandoned' : current.status }
        return new Response(JSON.stringify({ ...list.waivers.at(-1), letteringCode: null, letteringPending: null }), { status: 201 })
      }
      if (url === `${REPORT_URL}/waivers`) {
        if (server.waivers === 'pending') return new Promise<Response>(() => {})
        if (server.waivers === 'fail') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
        return new Response(JSON.stringify(list))
      }
      if (url === REPORT_URL) return new Response(JSON.stringify(current))
      if (url === `${REPORT_URL}/reimbursement`) return new Response(JSON.stringify({ candidates: [] }))
      return new Response(JSON.stringify({}), { status: 404 })
    }),
  )
  return { posts, urls }
}

const PDF = () => new File(['%PDF-1.4'], 'declaration-signee.pdf', { type: 'application/pdf' })

function renderDetail() {
  return render(<ExpenseReportDetailView companyId="co-1" reportId="ndf-1" />)
}

const fileInput = (container: HTMLElement) => container.querySelector('input[type="file"]') as HTMLInputElement
const cardOf = (name: string) => screen.queryByRole('heading', { name })

beforeEach(() => {
  access.granted = null
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('« Abandon de frais » card: when it shows', () => {
  it('shows for a posted volunteer report, not lettered, with a remaining amount', async () => {
    serve()
    renderDetail()
    expect(await screen.findByRole('heading', { name: /Abandon de frais/ })).toBeInTheDocument()
    expect(await screen.findByText(/Reste dû\s*:\s*100,00\s*€/)).toBeInTheDocument()
  })

  it('does not show for an employee claimant, and asks nothing about waivers', async () => {
    const { urls } = serve({ report: report({ claimant: { id: 'cl-2', name: 'Paul Salarié', kind: 'EMPLOYEE', auxiliaryAccountNumber: 'S00001', accountCode: null } }) })
    renderDetail()
    await screen.findByText(/Note de frais NDF-2026-0007/)
    expect(cardOf('Abandon de frais')).toBeNull()
    expect(urls.some((u) => u.endsWith('/waivers'))).toBe(false)
  })

  it('does not show for a report already reimbursed', async () => {
    serve({ report: report({ status: 'reimbursed', letteringCode: 'AB' }) })
    renderDetail()
    await screen.findByText(/Note de frais NDF-2026-0007/)
    expect(cardOf('Abandon de frais')).toBeNull()
  })

  it('does not show for a report fully waived', async () => {
    serve({ report: report({ status: 'abandoned', waivedCents: 10_000 }), waivers: { remainingCents: 0, waivers: [waiver({ amountCents: 10_000 })], warnings: [] } })
    renderDetail()
    expect(await screen.findByRole('heading', { name: 'Abandons enregistrés' })).toBeInTheDocument()
    expect(cardOf('Abandon de frais')).toBeNull()
  })

  it('shows only the note « Validez d’abord l’écriture… » and no form while the entry is a draft', async () => {
    serve({ report: report({ entry: { id: 'e-1', entryNumber: '2026-0391', status: 'draft' } }) })
    renderDetail()
    expect(await screen.findByText('Validez d’abord l’écriture de la note dans Écritures pour enregistrer un abandon.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Enregistrer l’abandon' })).toBeNull()
  })

  it('shows the access notice and no form to a member who cannot record a waiver', async () => {
    access.granted = new Set(['expenses:validate', 'entries:create'])
    serve()
    renderDetail()
    expect(await screen.findByText('Votre rôle ne permet pas de enregistrer un abandon de frais')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Enregistrer l’abandon' })).toBeNull()
  })

  it('shows a load failure with « Réessayer » and no form', async () => {
    serve({ waivers: 'fail' })
    renderDetail()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Les abandons de frais ne se sont pas chargés. Réessayez.')
    expect(within(alert).getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Enregistrer l’abandon' })).toBeNull()
  })

  it('shows a busy skeleton while the waivers load', async () => {
    serve({ waivers: 'pending' })
    const { container } = renderDetail()
    await screen.findByText(/Note de frais NDF-2026-0007/)
    await waitFor(() => expect(container.querySelector('[aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull())
  })
})

describe('« Abandon de frais » card: the form', () => {
  it('prefills the amount with the remaining amount and the date with today', async () => {
    serve({ waivers: { remainingCents: 7_000, waivers: [waiver()], warnings: [] }, report: report({ waivedCents: 3_000 }) })
    renderDetail()
    expect(await screen.findByLabelText(/Montant abandonné/)).toHaveValue('70,00')
    expect(screen.getByLabelText(/Date de l’abandon/)).toHaveValue('19/12/2026')
  })

  it('points the download link at the declaration for the typed amount, and replaces it by a disabled button when the amount is invalid', async () => {
    serve()
    const user = userEvent.setup()
    renderDetail()
    const amount = await screen.findByLabelText(/Montant abandonné/)
    expect(screen.getByRole('link', { name: 'Télécharger la déclaration' })).toHaveAttribute('href', `${REPORT_URL}/waiver-declaration?amount=100.00`)

    await user.clear(amount)
    await user.type(amount, '30,5')
    const link = screen.getByRole('link', { name: 'Télécharger la déclaration' })
    expect(link).toHaveAttribute('href', `${REPORT_URL}/waiver-declaration?amount=30.50`)
    expect(link).toHaveAttribute('target', '_blank')

    await user.clear(amount)
    await user.type(amount, 'abc')
    expect(screen.queryByRole('link', { name: 'Télécharger la déclaration' })).toBeNull()
    const disabled = screen.getByRole('button', { name: 'Télécharger la déclaration' })
    expect(disabled).toBeDisabled()
    expect(disabled).toHaveAccessibleDescription('Saisissez un montant valide pour générer la déclaration.')
  })

  it('disables « Enregistrer l’abandon » without a file, says why, and enables it with one', async () => {
    serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    const submit = await screen.findByRole('button', { name: 'Enregistrer l’abandon' })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription('Joignez la déclaration signée pour enregistrer l’abandon.')
    await user.upload(fileInput(container), PDF())
    expect(submit).toBeEnabled()
    expect(screen.getByText('declaration-signee.pdf')).toBeInTheDocument()
  })

  it('shows the warnings of the list above the form as a note, and none when there is no warning', async () => {
    serve({ waivers: { remainingCents: 10_000, waivers: [], warnings: [MILEAGE_WARNING] } })
    const { unmount } = renderDetail()
    const warning = await screen.findByText(/barème officiel des bénévoles/)
    expect(warning.closest('[role="note"]')).not.toBeNull()
    // Above the form
    expect(warning.compareDocumentPosition(screen.getByLabelText(/Montant abandonné/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    vi.unstubAllGlobals()

    serve()
    renderDetail()
    await screen.findByRole('button', { name: 'Enregistrer l’abandon' })
    expect(screen.queryByText(/barème officiel des bénévoles/)).toBeNull()
  })

  it('names every control and follows the documented tab order', async () => {
    serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    const amount = await screen.findByLabelText(/Montant abandonné/)
    await user.upload(fileInput(container), PDF())
    const order = [amount, screen.getByLabelText(/Date de l’abandon/), screen.getByRole('link', { name: 'Télécharger la déclaration' }), screen.getByLabelText(/Déclaration signée/), screen.getByRole('button', { name: 'Enregistrer l’abandon' })]
    amount.focus()
    expect(amount).toHaveAttribute('aria-required', 'true')
    for (const next of order.slice(1)) {
      await user.tab()
      // The date field has its calendar button right after it
      if (document.activeElement !== next && document.activeElement?.tagName === 'BUTTON' && next !== order[4]) await user.tab()
      expect(document.activeElement).toBe(next)
    }
  })

  it('refuses an amount of 0, above the remainder, an empty date or a file above 5 Mo, under the field, and sends nothing', async () => {
    const { posts } = serve({ waivers: { remainingCents: 7_000, waivers: [waiver()], warnings: [] }, report: report({ waivedCents: 3_000 }) })
    const user = userEvent.setup()
    const { container } = renderDetail()
    const amount = await screen.findByLabelText(/Montant abandonné/)
    await user.upload(fileInput(container), PDF())
    const submit = screen.getByRole('button', { name: 'Enregistrer l’abandon' })

    await user.clear(amount)
    await user.type(amount, '0')
    await user.click(submit)
    expect(await screen.findByText('Saisissez un montant d’au moins 0,01 €.')).toBeInTheDocument()
    expect(amount).toHaveAttribute('aria-invalid', 'true')

    await user.clear(amount)
    await user.type(amount, '70,01')
    await user.click(submit)
    expect(await screen.findByText('Le montant dépasse le reste dû (70,00 €).')).toBeInTheDocument()

    await user.clear(amount)
    await user.type(amount, '70')
    const date = screen.getByLabelText(/Date de l’abandon/)
    await user.clear(date)
    await user.click(submit)
    expect(date).toHaveAttribute('aria-invalid', 'true')

    await user.type(date, '19/12/2026')
    const big = PDF()
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 })
    await user.upload(fileInput(container), big)
    await user.click(submit)
    expect(await screen.findByText(/Fichier trop volumineux \(5 Mo au plus\)/)).toBeInTheDocument()

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(posts).toHaveLength(0)
  })
})

describe('« Abandon de frais » card: validation on change', () => {
  it('clears the error of a field, and its aria-invalid, as soon as the user corrects it', async () => {
    const { posts } = serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    const amount = await screen.findByLabelText(/Montant abandonné/)
    await user.upload(fileInput(container), PDF())
    await user.clear(amount)
    await user.type(amount, '100,01')
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’abandon' }))
    expect(await screen.findByText('Le montant dépasse le reste dû (100,00 €).')).toBeInTheDocument()
    expect(amount).toHaveAttribute('aria-invalid', 'true')

    await user.clear(amount)
    await user.type(amount, '0')
    expect(screen.queryByText('Le montant dépasse le reste dû (100,00 €).')).toBeNull()
    expect(screen.getByText('Saisissez un montant d’au moins 0,01 €.')).toBeInTheDocument()

    await user.clear(amount)
    await user.type(amount, '70')
    expect(screen.queryByText(/Saisissez un montant|dépasse le reste dû/)).toBeNull()
    expect(amount).not.toHaveAttribute('aria-invalid', 'true')
    expect(posts).toHaveLength(0)
  })

  it('clears the file error when another file is chosen', async () => {
    serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    await screen.findByLabelText(/Montant abandonné/)
    const big = PDF()
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 })
    await user.upload(fileInput(container), big)
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’abandon' }))
    expect(await screen.findByText(/Fichier trop volumineux \(5 Mo au plus\)/)).toBeInTheDocument()
    await user.upload(fileInput(container), PDF())
    expect(screen.queryByText(/Fichier trop volumineux/)).toBeNull()
  })
})

describe('« Abandon de frais » card: recording', () => {
  async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, container: HTMLElement, amountText = '30') {
    const amount = await screen.findByLabelText(/Montant abandonné/)
    await user.clear(amount)
    await user.type(amount, amountText)
    await user.upload(fileInput(container), PDF())
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’abandon' }))
  }

  it('asks to confirm with the amount, gives « Annuler » the initial focus and sends nothing when cancelled', async () => {
    const { posts } = serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/Enregistrer l’abandon de 30,00 €/)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('L’abandon est définitif : il crée une écriture validée (30,00 € en don à l’association, compte 75412) qui ne peut être ni modifiée ni supprimée.')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Annuler' })).toHaveFocus())
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    expect(posts).toHaveLength(0)
    expect(screen.getByLabelText(/Montant abandonné/)).toHaveValue('30')
  })

  it('posts the amount, the date and the declaration as multipart once confirmed', async () => {
    const { posts } = serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const form = posts[0]
    expect(form.get('amount')).toBe('30.00')
    expect(form.get('date')).toBe(TODAY)
    const file = form.get('declaration') as File
    expect(file.name).toBe('declaration-signee.pdf')
    expect(file.type).toBe('application/pdf')
  })

  it('keeps the typed amount, date and chosen file and shows the message in an alert when the server refuses', async () => {
    serve({ post: () => new Response(JSON.stringify({ error: 'La date de l’abandon est dans un exercice clôturé.' }), { status: 409 }) })
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container)
    const submit = screen.getByRole('button', { name: 'Enregistrer l’abandon' })
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('La date de l’abandon est dans un exercice clôturé.')
    expect(screen.getByLabelText(/Montant abandonné/)).toHaveValue('30')
    expect(screen.getByLabelText(/Date de l’abandon/)).toHaveValue('19/12/2026')
    expect(screen.getByText('declaration-signee.pdf')).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
    expect(submit).toBeEnabled()
  })

  it('says the waiver was not recorded when the network fails', async () => {
    serve()
    const fetchMock = vi.mocked(fetch)
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container)
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('Failed to fetch')
    })
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('L’abandon n’a pas été enregistré. Réessayez.')
  })

  it('resets the form, toasts and reloads the card and the header after a partial waiver, the status staying « Comptabilisée »', async () => {
    serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Abandon de 30,00 € enregistré'))
    // Header: the usual badge and the amount waived
    expect(await screen.findByText(/Montant abandonné\s*:\s*30,00\s*€/)).toBeInTheDocument()
    expect(screen.getByText('Comptabilisée')).toBeInTheDocument()
    // Card reloaded: what remains, form reset (amount prefilled again, no file)
    expect((await screen.findAllByText(/Reste dû\s*:\s*70,00\s*€/)).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.getByLabelText(/Montant abandonné/)).toHaveValue('70,00'))
    expect(screen.getByRole('button', { name: 'Enregistrer l’abandon' })).toBeDisabled()
    expect(screen.getByText('Aucun fichier choisi')).toBeInTheDocument()
    // History
    expect(screen.getByRole('heading', { name: 'Abandons enregistrés' })).toBeInTheDocument()
  })

  it('resets the form right after the POST, without waiting for the waivers to reload', async () => {
    // The list never changes: only the form itself can reset
    serve({ post: () => new Response(JSON.stringify({ ...waiver(), letteringCode: null, letteringPending: null }), { status: 201 }) })
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container, '30')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Abandon de 30,00 € enregistré'))
    await waitFor(() => expect(screen.getByLabelText(/Montant abandonné/)).toHaveValue('70,00'))
    expect(screen.getByText('Aucun fichier choisi')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enregistrer l’abandon' })).toBeDisabled()
  })

  it('makes the form disappear and the status read « Abandonnée » once the waivers make the whole report', async () => {
    serve()
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container, '100')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    await waitFor(() => expect(cardOf('Abandon de frais')).toBeNull())
    expect(screen.getAllByText('Abandonnée').length).toBeGreaterThan(0)
    expect(await screen.findByText('Note entièrement abandonnée.')).toBeInTheDocument()
  })

  it('warns with the lettering message when the waiver is recorded but the report could not be lettered', async () => {
    serve({
      post: () => new Response(JSON.stringify({ ...waiver({ amountCents: 10_000 }), letteringCode: null, letteringPending: 'Les lignes sont dans deux exercices.' }), { status: 201 }),
    })
    const user = userEvent.setup()
    const { container } = renderDetail()
    await fillAndSubmit(user, container, '100')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Enregistrer l’abandon' }))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Abandon enregistré. La note n’a pas pu être lettrée\u00a0: Les lignes sont dans deux exercices.'))
  })
})

describe('« Abandons enregistrés » history and header', () => {
  const history = { remainingCents: 7_000, waivers: [waiver()], warnings: [] }

  it('lists date, amount, entry link and declaration link of each waiver, with what remains', async () => {
    serve({ report: report({ waivedCents: 3_000 }), waivers: history })
    renderDetail()
    const heading = await screen.findByRole('heading', { name: 'Abandons enregistrés' })
    const card = heading.closest('[data-slot="card"]') as HTMLElement
    expect(card).toHaveTextContent('Définitifs : chacun a créé une écriture validée.')
    const entry = within(card).getAllByRole('link', { name: /2026-0412/ })[0]
    expect(entry).toHaveAttribute('href', '/co-1/entries/e-w1')
    const declaration = within(card).getAllByRole('link', { name: 'Voir la déclaration signée de l’abandon du 12/03/2026' })[0]
    expect(declaration).toHaveAttribute('href', `${REPORT_URL}/waivers/w-1/declaration`)
    expect(declaration).toHaveAttribute('target', '_blank')
    expect(declaration).toHaveAttribute('rel', 'noopener noreferrer')
    expect(within(card).getAllByText(/30,00\s*€/).length).toBeGreaterThan(0)
    expect(card).toHaveTextContent(/Reste dû\s*:\s*70,00\s*€/)
  })

  it('is absent without a waiver', async () => {
    serve()
    renderDetail()
    await screen.findByRole('button', { name: 'Enregistrer l’abandon' })
    expect(cardOf('Abandons enregistrés')).toBeNull()
  })

  it('reads « Note entièrement abandonnée » in the footer of a fully waived report', async () => {
    serve({ report: report({ status: 'abandoned', waivedCents: 10_000 }), waivers: { remainingCents: 0, waivers: [waiver({ amountCents: 10_000 })], warnings: [] } })
    renderDetail()
    expect(await screen.findByText('Note entièrement abandonnée.')).toBeInTheDocument()
  })

  it('shows the note with the link to Lettrage for a fully waived report that is not lettered, and not for a lettered one', async () => {
    const waived = { report: report({ status: 'abandoned', waivedCents: 10_000 }), waivers: { remainingCents: 0, waivers: [waiver({ amountCents: 10_000 })], warnings: [] } }
    serve(waived)
    const { unmount } = renderDetail()
    const note = await screen.findByText(/Tous les frais sont abandonnés, mais la note n’est pas lettrée/)
    expect(note.closest('[role="note"]')).not.toBeNull()
    expect(within(note.closest('[role="note"]') as HTMLElement).getByRole('link', { name: 'dans Lettrage' })).toHaveAttribute('href', '/co-1/lettering')
    unmount()
    vi.unstubAllGlobals()

    serve({ ...waived, report: report({ status: 'abandoned', waivedCents: 10_000, letteringCode: 'AB' }) })
    renderDetail()
    await screen.findByText('Note entièrement abandonnée.')
    expect(screen.queryByText(/Tous les frais sont abandonnés/)).toBeNull()
  })

  it('shows nothing about waivers in the header of a report without one', async () => {
    serve()
    renderDetail()
    await screen.findByRole('button', { name: 'Enregistrer l’abandon' })
    expect(screen.queryByText(/Montant abandonné\s*:/)).toBeNull()
    await act(async () => {})
  })
})
