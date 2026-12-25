/**
 * Expense report editor, trips of a volunteer (KL-137): the trip is paid at
 * the association's rate of its year (plan Q25), so the editor hides fiscal
 * power and electric, names the rate it applies, refuses a year without a
 * rate with the sentence the server uses, and never counts a trip by the
 * salaried scale. The rates come from the editor's own request, made only
 * once a Bénévole is the claimant.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { ExpenseReportEditor, emptyExpenseLine, type ExpenseFormValues } from '../expense-report-editor'
import { missingRateMessage } from '@/lib/expense-reports/volunteer-mileage-rate-rules'

/** Text of an element with every kind of space made plain. */
const plain = (element: HTMLElement) => (element.textContent ?? '').replace(/[\s\u00a0\u202f]+/g, ' ').trim()

/**
 * The editor listens for focus and visibility from an effect, which may still be
 * pending when the refusal shows: run it before sending the event, or it is lost.
 */
const runPendingEffects = () => act(async () => {})

const SOURCE = 'décision du bureau du 12/01/2026'
const CLAIMANTS = [
  { id: 'v1', name: 'Camille Martin', kind: 'VOLUNTEER', auxiliaryAccountNumber: 'B00001' },
  { id: 'e1', name: 'Dominique Petit', kind: 'EMPLOYEE', auxiliaryAccountNumber: 'S00001' },
]
const rate = (year: number, vehicleClass: 'CAR' | 'TWO_WHEELER', rateMilli: number, source = SOURCE) => ({ year, vehicleClass, rateMilli, rate: rateMilli / 1000, source })
const RATES_2026 = { years: [{ year: 2026, rates: [rate(2026, 'CAR', 335)] }] }

const initial = (claimantId: string, lines: ExpenseFormValues['lines']): ExpenseFormValues => ({ claimantId, label: '', periodStart: '2026-01-01', periodEnd: '2026-12-31', lines })
const tripLine = (over: Partial<ExpenseFormValues['lines'][number]> = {}) => ({ ...emptyExpenseLine('MILEAGE', '2026-03-10'), label: 'Paris, Lyon', distanceKm: '120', ...over })

describe('ExpenseReportEditor, volunteer trips', () => {
  const fetchMock = vi.fn()
  let ratesBody: unknown
  let ratesStatus: number

  const ratesRequests = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/expense-reports/volunteer-mileage-rates'))

  beforeEach(() => {
    ratesBody = RATES_2026
    ratesStatus = 200
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/expense-claimants')) return new Response(JSON.stringify({ claimants: CLAIMANTS }))
      if (url.startsWith('/api/expense-category-rules')) return new Response(JSON.stringify({ rules: [] }))
      if (url.startsWith('/api/expense-reports/volunteer-mileage-rates')) return new Response(JSON.stringify(ratesBody), { status: ratesStatus })
      if (url === '/api/expense-reports' && init?.method === 'POST') return new Response(JSON.stringify({ id: 'ndf-1' }), { status: 201 })
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('hides fiscal power and electric for a volunteer, and brings them back, with what was typed, for another claimant', async () => {
    const user = userEvent.setup()
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('e1', [tripLine({ fiscalPower: '5' })])} />)
    await waitFor(() => expect(screen.getByLabelText(/Puissance \(CV\)/)).toHaveValue('5'))
    expect(screen.getByLabelText(/Véhicule électrique/)).toBeInTheDocument()

    await user.click(screen.getByRole('combobox', { name: 'Bénéficiaire' }))
    await user.click(await screen.findByRole('option', { name: /Camille Martin/ }))
    await waitFor(() => expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull())
    expect(screen.queryByLabelText(/Véhicule électrique/)).toBeNull()

    await user.click(screen.getByRole('combobox', { name: 'Bénéficiaire' }))
    await user.click(await screen.findByRole('option', { name: /Dominique Petit/ }))
    expect(await screen.findByLabelText(/Puissance \(CV\)/)).toHaveValue('5')
    expect(screen.getByLabelText(/Véhicule électrique/)).toBeInTheDocument()
  })

  it('never blocks a volunteer trip on the fiscal power: it is saved with fiscalPower null and electric false', async () => {
    const user = userEvent.setup()
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine({ electric: true, fiscalPower: '' })])} />)
    await waitFor(() => expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull())
    await screen.findByText(/Indemnité 40,20/)
    await user.click(screen.getByRole('button', { name: 'Enregistrer la note de frais' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/c1/expense-reports/ndf-1'))
    const [, init] = fetchMock.mock.calls.find(([url, request]) => url === '/api/expense-reports' && request?.method === 'POST') as [string, RequestInit]
    const body = JSON.parse(init.body as string) as { claimantId: string; lines: Array<Record<string, unknown>> }
    expect(body.claimantId).toBe('v1')
    expect(body.lines[0]).toMatchObject({ kind: 'MILEAGE', vehicleType: 'CAR', fiscalPower: null, electric: false, distanceKm: 120 })
    expect(screen.queryByText('Puissance fiscale requise')).toBeNull()
  })

  it('names the rate and pays 120 km by car at 0,335 €/km 40,20 €, which is the total owed', async () => {
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} />)
    const outcome = await screen.findByText(/Indemnité 40,20/)
    expect(plain(outcome)).toBe(`Indemnité 40,20 €, 120 km × 0,335 € / km (barème des bénévoles 2026, voiture, source : ${SOURCE})`)
    expect(plain(screen.getByTestId('total-owed'))).toBe('40,20 €')
    expect(screen.getByText(/Pas de puissance fiscale : le barème des bénévoles est un taux au km/)).toBeInTheDocument()
  })

  it('pays a moto and a moped at the two-wheeler rate, half up (7 km at 0,335 is 2,35 €)', async () => {
    ratesBody = { years: [{ year: 2026, rates: [rate(2026, 'CAR', 100), rate(2026, 'TWO_WHEELER', 335)] }] }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine({ vehicleType: 'MOTORCYCLE', distanceKm: '7' }), tripLine({ vehicleType: 'MOPED', distanceKm: '20' })])} />)
    await screen.findByText(/Indemnité 2,35/)
    const [moto, moped] = screen.getAllByTestId('line-outcome')
    expect(plain(moto)).toContain('deux-roues')
    expect(plain(moped)).toContain('Indemnité 6,70 €, 20 km × 0,335 € / km')
  })

  it('shows the rate, not an amount, until a distance is typed', async () => {
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine({ distanceKm: '' })])} />)
    const outcome = await screen.findByText(/Barème des bénévoles 2026, voiture/)
    expect(plain(outcome)).toBe(`Barème des bénévoles 2026, voiture : 0,335 € / km (source : ${SOURCE}).`)
    expect(plain(outcome)).not.toContain('0,00')
  })

  it('does not speak of the km already counted nor of a power class for a volunteer trip', async () => {
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} mileageBaselines={{ '2026:CAR:5:t': 4_900 }} />)
    const outcome = await screen.findByText(/Indemnité 40,20/)
    expect(plain(outcome)).not.toMatch(/déjà comptés|CV/)
  })

  it('refuses a year without a rate with the server sentence, and a link to the settings that opens a new tab', async () => {
    ratesBody = { years: [{ year: 2025, rates: [rate(2025, 'CAR', 300)] }] }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine(), tripLine({ vehicleType: 'MOTORCYCLE' })])} />)
    await waitFor(() => expect(screen.getAllByTestId('line-outcome')[0]).toHaveTextContent('Aucun taux au km des bénévoles'))
    const [car, moto] = screen.getAllByTestId('line-outcome')
    expect(plain(car)).toContain(missingRateMessage(2026, 'CAR'))
    expect(plain(moto)).toContain(missingRateMessage(2026, 'TWO_WHEELER'))
    expect(car.querySelector('.text-destructive')).not.toBeNull()
    const link = within(car).getByRole('link', { name: /Saisir le barème/ })
    expect(link).toHaveAttribute('href', '/c1/expense-reports/settings')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link).toHaveAccessibleName('Saisir le barème, s’ouvre dans un nouvel onglet')
  })

  it('reloads the rates when the tab becomes visible again, keeps the typed lines, and turns the refusal into the amount', async () => {
    ratesBody = { years: [] }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine({ label: 'Visite chez Martin' })])} />)
    await waitFor(() => expect(screen.getByTestId('line-outcome')).toHaveTextContent('Aucun taux au km'))
    expect(ratesRequests()).toHaveLength(1)

    ratesBody = RATES_2026
    await runPendingEffects()
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(screen.getByTestId('line-outcome')).toHaveTextContent('Indemnité 40,20'))
    expect(ratesRequests()).toHaveLength(2)
    expect(screen.getByDisplayValue('Visite chez Martin')).toBeInTheDocument()
  })

  it('says it is computing while the rates load, without flashing a refusal', async () => {
    let release: (response: Response) => void = () => undefined
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/expense-claimants')) return new Response(JSON.stringify({ claimants: CLAIMANTS }))
      if (url.startsWith('/api/expense-category-rules')) return new Response(JSON.stringify({ rules: [] }))
      if (url.startsWith('/api/expense-reports/volunteer-mileage-rates')) return new Promise<Response>((resolve) => (release = resolve))
      return new Response('{}', { status: 404 })
    })
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} />)
    expect(await screen.findByText('Indemnité en cours de calcul…')).toBeInTheDocument()
    expect(screen.queryByText(/Aucun taux au km/)).toBeNull()
    release(new Response(JSON.stringify(RATES_2026)))
    await screen.findByText(/Indemnité 40,20/)
  })

  it('shows one alert with Réessayer when the rates fail, says the trips are not computed, and still lets the user save', async () => {
    const user = userEvent.setup()
    ratesStatus = 500
    ratesBody = { error: 'boom' }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Le barème des bénévoles n’a pas pu être chargé : l’indemnité des trajets n’est pas calculée.')
    expect(screen.getByTestId('line-outcome')).toHaveTextContent('Indemnité non calculée.')
    expect(screen.getByText('Les totaux ne comptent pas encore les trajets dont l’indemnité n’est pas calculée.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enregistrer la note de frais' })).toBeEnabled()

    ratesStatus = 200
    ratesBody = RATES_2026
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    await screen.findByText(/Indemnité 40,20/)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(ratesRequests()).toHaveLength(2)
    expect(screen.queryByText(/Les totaux ne comptent pas encore/)).toBeNull()
  })

  it('shows a skeleton and no « Puissance requise » while the claimants of a saved report load, then the volunteer layout', async () => {
    let release: (response: Response) => void = () => undefined
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/expense-claimants')) return new Promise<Response>((resolve) => (release = resolve))
      if (url.startsWith('/api/expense-category-rules')) return new Response(JSON.stringify({ rules: [] }))
      if (url.startsWith('/api/expense-reports/volunteer-mileage-rates')) return new Response(JSON.stringify(RATES_2026))
      return new Response('{}', { status: 404 })
    })
    render(<ExpenseReportEditor companyId="c1" reportId="r1" canManage initial={initial('v1', [tripLine({ fiscalPower: '' })])} />)
    expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull()
    expect(screen.getByTestId('trip-claimant-skeleton')).toBeInTheDocument()
    expect(screen.getByTestId('line-outcome')).toHaveTextContent('Indemnité en cours de calcul…')
    release(new Response(JSON.stringify({ claimants: CLAIMANTS })))
    await screen.findByText(/Indemnité 40,20/)
    expect(screen.queryByTestId('trip-claimant-skeleton')).toBeNull()
    expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull()
  })

  it('keeps a saved volunteer report out of the salaried layout when the data does not load, says so, and loads it on retry', async () => {
    const user = userEvent.setup()
    let rulesFail = true
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/expense-claimants')) return new Response(JSON.stringify({ claimants: CLAIMANTS }))
      if (url.startsWith('/api/expense-category-rules')) return rulesFail ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ rules: [] }))
      if (url.startsWith('/api/expense-reports/volunteer-mileage-rates')) return new Response(JSON.stringify(RATES_2026))
      return new Response('{}', { status: 404 })
    })
    render(<ExpenseReportEditor companyId="c1" reportId="r1" canManage initial={initial('v1', [tripLine({ fiscalPower: '' })])} />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Les bénéficiaires n’ont pas pu être chargés : le calcul des trajets attend la qualité du bénéficiaire.')
    expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull()
    expect(screen.queryByLabelText(/Véhicule électrique/)).toBeNull()
    expect(screen.getByTestId('line-outcome')).toHaveTextContent('Indemnité non calculée.')
    expect(ratesRequests()).toHaveLength(0)

    rulesFail = false
    await user.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    await screen.findByText(/Indemnité 40,20/)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByLabelText(/Puissance \(CV\)/)).toBeNull()
  })

  it('does not stop the save of a saved volunteer report on the fiscal power while the data does not load', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/expense-claimants')) return new Response(JSON.stringify({ claimants: CLAIMANTS }))
      if (url.startsWith('/api/expense-category-rules')) return new Response('{}', { status: 500 })
      if (url === '/api/expense-reports/r1' && init?.method === 'PATCH') return new Response(JSON.stringify({ id: 'r1' }))
      return new Response('{}', { status: 404 })
    })
    render(<ExpenseReportEditor companyId="c1" reportId="r1" canManage initial={initial('v1', [tripLine({ fiscalPower: '' })])} />)
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/c1/expense-reports/r1'))
    const [, init] = fetchMock.mock.calls.find(([url, request]) => url === '/api/expense-reports/r1' && request?.method === 'PATCH') as [string, RequestInit]
    expect((JSON.parse(init.body as string) as { lines: Array<Record<string, unknown>> }).lines[0]).toMatchObject({ fiscalPower: null, electric: false })
    expect(screen.queryByText('Puissance fiscale requise')).toBeNull()
  })

  it('also reloads the rates when the window gets the focus again while a trip lacks a rate', async () => {
    ratesBody = { years: [] }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} />)
    await waitFor(() => expect(screen.getByTestId('line-outcome')).toHaveTextContent('Aucun taux au km'))
    expect(ratesRequests()).toHaveLength(1)
    ratesBody = RATES_2026
    await runPendingEffects()
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(screen.getByTestId('line-outcome')).toHaveTextContent('Indemnité 40,20'))
    expect(ratesRequests()).toHaveLength(2)
  })

  it('keeps the layout of a salaried claimant\'s saved report once the claimants load', async () => {
    render(<ExpenseReportEditor companyId="c1" reportId="r1" canManage initial={initial('e1', [tripLine({ fiscalPower: '5' })])} />)
    expect(await screen.findByLabelText(/Puissance \(CV\)/)).toHaveValue('5')
    await waitFor(() => expect(screen.queryByTestId('trip-claimant-skeleton')).toBeNull())
    expect(screen.getByTestId('line-outcome')).toHaveTextContent('barème 2026, 5 CV')
  })

  it('reads the rates of 2025 and 2026 in one request, shows 0,5 as 0,50 € / km, and wraps a 255 character source', async () => {
    const source = 'x'.repeat(255)
    ratesBody = { years: [{ year: 2026, rates: [rate(2026, 'CAR', 335)] }, { year: 2025, rates: [rate(2025, 'CAR', 500, source)] }] }
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine({ date: '2025-12-20' }), tripLine()])} />)
    await screen.findByText(/barème des bénévoles 2026/)
    const [first, second] = screen.getAllByTestId('line-outcome')
    expect(plain(first)).toContain(`120 km × 0,50 € / km (barème des bénévoles 2025, voiture, source : ${source})`)
    expect(plain(first)).toContain('Indemnité 60,00 €')
    expect(plain(second)).toContain('0,335 € / km')
    expect(first.className).toContain('break-words')
    expect(ratesRequests()).toHaveLength(1)
  })

  it('does not ask for the rates for a salaried claimant, for « Moi » or for a user who cannot manage', async () => {
    const { unmount } = render(<ExpenseReportEditor companyId="c1" canManage initial={initial('e1', [tripLine({ fiscalPower: '5' })])} />)
    await screen.findByLabelText(/Puissance \(CV\)/)
    unmount()
    const me = render(<ExpenseReportEditor companyId="c1" canManage initial={initial('', [tripLine({ fiscalPower: '5' })])} />)
    await screen.findByRole('combobox', { name: 'Bénéficiaire' })
    me.unmount()
    render(<ExpenseReportEditor companyId="c1" canManage={false} initial={initial('', [tripLine({ fiscalPower: '5' })])} />)
    await screen.findByLabelText(/Puissance \(CV\)/)
    expect(ratesRequests()).toHaveLength(0)
  })

  it('shows what a volunteer line does not need in the reading order: the hint is read with « Véhicule »', async () => {
    render(<ExpenseReportEditor companyId="c1" canManage initial={initial('v1', [tripLine()])} />)
    await screen.findByText(/Indemnité 40,20/)
    const vehicle = screen.getByRole('combobox', { name: 'Véhicule' })
    const hint = document.getElementById(vehicle.getAttribute('aria-describedby') as string)
    expect(hint).toHaveTextContent('Pas de puissance fiscale')
  })
})
