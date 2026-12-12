import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ResultAllocationDialog } from '../result-allocation-dialog'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const COMPANY = 'co-1'
const FY = { id: 'fy-2025', year: 2025, startDate: '2025-01-01', endDate: '2025-12-31' }
const BASE = `/api/companies/${COMPANY}/fiscal-years/${FY.id}/result-allocation`

const norm = (s: string | null | undefined) => (s ?? '').replace(/[  ]/g, ' ')

interface Plan {
  result: number
  legalReserveRequired: boolean
  legalReserve: number
  distributable: number
  dividends: number
  otherReserves: number
  statutoryReserves?: number
  fromReserves?: number
  maxDistribution?: number | null
  priorLossesCleared: number
  retainedEarnings: number
  lines: Array<{ code: string; debit: number; credit: number }>
  errors: string[]
}

/**
 * Plan the server returns (lib/accounting/result-allocation) for a profit of
 * 20 000 EUR in a SARL with capital 10 000 EUR and no legal reserve yet:
 * Code de commerce art. L232-10 takes 5 % of the profit (1 000 EUR, below the
 * 10 % of capital ceiling); the distributable profit (art. L232-11) is
 * 20 000 - 1 000 = 19 000 EUR; the rest goes to report à nouveau.
 */
function planFor(dividends: number, otherReserves: number, overrides: Partial<Plan> = {}): Plan {
  const retained = 19000 - dividends - otherReserves
  return {
    result: 20000,
    legalReserveRequired: true,
    legalReserve: 1000,
    distributable: 19000,
    dividends,
    otherReserves,
    priorLossesCleared: 0,
    retainedEarnings: retained,
    lines: [],
    errors: retained < 0 ? ['Les dividendes et réserves dépassent le bénéfice distribuable (19 000,00 €).'] : [],
    ...overrides,
  }
}

const json = (data: unknown, ok = true): Response =>
  ({ ok, status: ok ? 200 : 400, json: async () => data }) as unknown as Response

let fetchMock: ReturnType<typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>

function installFetch(
  opts: { plan?: (d: number, o: number) => Plan; post?: Response; planResponse?: (call: number) => Response } = {}
) {
  let planCalls = 0
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input.toString(), 'http://localhost')
    if (url.pathname === BASE && init?.method === 'POST') return opts.post ?? json({ entryNumber: 'OD-42' })
    if (url.pathname === BASE) {
      planCalls += 1
      if (opts.planResponse) return opts.planResponse(planCalls)
      const d = Number(url.searchParams.get('dividends'))
      const o = Number(url.searchParams.get('otherReserves'))
      return json({ plan: (opts.plan ?? planFor)(d, o) })
    }
    return json({}, false)
  })
  vi.stubGlobal('fetch', fetchMock)
}

function renderDialog(overrides: { legalType?: string | null } = {}) {
  const legalType = 'legalType' in overrides ? overrides.legalType : 'SARL'
  const onOpenChange = vi.fn()
  const onDone = vi.fn()
  render(<ResultAllocationDialog companyId={COMPANY} legalType={legalType} fiscalYear={FY} open onOpenChange={onOpenChange} onDone={onDone} />)
  return { onOpenChange, onDone, user: userEvent.setup() }
}

/** Amount fields start at "0,00": clear them before typing, as a user does. */
async function retype(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  const field = screen.getByLabelText(label)
  expect(field).toHaveValue('0,00')
  await user.clear(field)
  await user.type(field, text)
}

/** The "label  amount" rows of the plan summary. */
function summaryRow(label: RegExp): string {
  return norm(within(screen.getByRole('status')).getByText(label).parentElement?.textContent)
}

describe('ResultAllocationDialog', () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockReset()
    vi.mocked(toast.error).mockReset()
  })
  afterEach(() => vi.unstubAllGlobals())

  it("previews the allocation of the previous year's profit, legal reserve first", async () => {
    installFetch()
    renderDialog()

    expect(screen.getByRole('heading', { name: 'Affecter le résultat 2024' })).toBeInTheDocument()
    expect(await screen.findByText('Bénéfice à affecter (120)')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}?dividends=0&otherReserves=0`, expect.anything())
    expect(summaryRow(/^Bénéfice à affecter/)).toBe('Bénéfice à affecter (120)20 000,00 €')
    expect(summaryRow(/^Réserve légale/)).toBe('Réserve légale (1061)1 000,00 €')
    expect(summaryRow(/^Dividendes \(457\)/)).toBe('Dividendes (457)0,00 €')
    expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (110)19 000,00 €')
    expect(norm(screen.getByText(/Bénéfice distribuable/).textContent)).toBe('Bénéfice distribuable : 19 000,00 €')
    // The general meeting defaults to 30 June of the open year.
    expect(screen.getByLabelText("Date de l'assemblée")).toHaveValue('30/06/2025')
  })

  it('recomputes the plan with the dividends in euros and books the allocation', async () => {
    installFetch()
    const { onOpenChange, onDone, user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')

    await retype(user, 'Dividendes', '12 000,50')
    await waitFor(() => expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (110)6 999,50 €'))
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}?dividends=12000.5&otherReserves=0`, expect.anything())

    await retype(user, 'Autres réserves', '2000')
    await waitFor(() => expect(summaryRow(/^Autres réserves \(1068\)/)).toBe('Autres réserves (1068)2 000,00 €'))

    await user.click(screen.getByRole('button', { name: 'Affecter le résultat' }))

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(post[0]).toBe(BASE)
    expect(JSON.parse(String(post[1]?.body))).toEqual({ date: '2025-06-30', dividends: 12000.5, otherReserves: 2000 })
    expect(toast.success).toHaveBeenCalledWith('Résultat affecté : écriture n° OD-42')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('blocks the booking while the plan has errors', async () => {
    installFetch()
    const { user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')

    await retype(user, 'Dividendes', '25000')

    expect(
      await screen.findByText('Les dividendes et réserves dépassent le bénéfice distribuable (19 000,00 €).')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
  })

  it('blocks the booking while an amount is not a number', async () => {
    installFetch()
    const { user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')
    await retype(user, 'Dividendes', 'abc')
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
  })

  it('says when the legal reserve does not apply to the legal form, and shows prior losses cleared', async () => {
    installFetch({
      plan: () =>
        planFor(0, 0, { legalReserveRequired: false, legalReserve: 0, priorLossesCleared: 3000, retainedEarnings: 17000 }),
    })
    renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')
    expect(summaryRow(/^Réserve légale/)).toBe('Réserve légale (1061) : non obligatoire pour cette forme0,00 €')
    expect(summaryRow(/^Apurement du report/)).toBe('Apurement du report à nouveau débiteur (119)3 000,00 €')
  })

  it('carries a loss forward to 119', async () => {
    installFetch({
      plan: () => ({
        ...planFor(0, 0),
        result: -4500,
        legalReserve: 0,
        distributable: 0,
        retainedEarnings: -4500,
      }),
    })
    renderDialog()
    expect(await screen.findByText('Perte à reporter (129)')).toBeInTheDocument()
    expect(summaryRow(/^Perte à reporter/)).toBe('Perte à reporter (129)-4 500,00 €')
    expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (119)-4 500,00 €')
    expect(screen.queryByText(/Réserve légale \(1061\)/)).not.toBeInTheDocument()
  })

  it('shows only the explanation when there is no result to allocate', async () => {
    installFetch({
      plan: () => ({ ...planFor(0, 0), result: 0, errors: ["Le résultat de l'exercice 2024 est nul : rien à affecter."] }),
    })
    renderDialog()
    expect(await screen.findByText("Le résultat de l'exercice 2024 est nul : rien à affecter.")).toBeInTheDocument()
    expect(screen.queryByText(/Report à nouveau/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
  })

  it('shows the API error and keeps the dialog open', async () => {
    installFetch({ post: json({ error: 'Le résultat 2024 est déjà affecté.' }, false) })
    const { onDone, onOpenChange, user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')

    await user.click(screen.getByRole('button', { name: 'Affecter le résultat' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Le résultat 2024 est déjà affecté.'))
    expect(onDone).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
  it('asks the statutory reserves and a distribution drawn on the other reserves, and shows the equity limit (C. com. L232-11)', async () => {
    installFetch({ plan: (d, o) => planFor(d, o, { statutoryReserves: 500, fromReserves: 3000, maxDistribution: 25000 }) })
    const { user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')
    await retype(user, 'Réserves statutaires', '500')
    await retype(user, 'Distribution prélevée sur les autres réserves', '3000')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${BASE}?dividends=0&otherReserves=0&statutoryReserves=500&fromReserves=3000`, expect.anything()))
    expect(summaryRow(/^Réserves statutaires \(1063\)/)).toBe('Réserves statutaires (1063)500,00 €')
    expect(summaryRow(/^Distribution prélevée sur les autres réserves \(1068/)).toBe('Distribution prélevée sur les autres réserves (1068 vers 457)3 000,00 €')
    expect(norm(screen.getByText(/Distribution maximale/).textContent)).toMatch(/art\. L\. 232-11, al\. 3\) : 25 000,00 €$/)
    await user.click(screen.getByRole('button', { name: 'Affecter le résultat' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]?.body))).toEqual({ date: '2025-06-30', dividends: 0, otherReserves: 0, statutoryReserves: 500, fromReserves: 3000 })
  })

  it('says when the plan cannot be computed, blocks the booking and computes again on Réessayer', async () => {
    installFetch({ planResponse: (call) => (call === 1 ? json({}, false) : json({ plan: planFor(0, 0) })) })
    const { user } = renderDialog()

    expect(await screen.findByText("Impossible de calculer l'affectation. Vérifiez votre connexion puis réessayez.")).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
    expect(screen.queryByText('Bénéfice à affecter (120)')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByText('Bénéfice à affecter (120)')).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeEnabled()
  })

  it('does not keep a stale plan bookable when a later request fails, and keeps the typed values', async () => {
    installFetch({ planResponse: (call) => (call === 1 ? json({ plan: planFor(0, 0) }) : Promise.reject(new TypeError('network')) as never) })
    const { user } = renderDialog()
    await screen.findByText('Bénéfice à affecter (120)')

    await retype(user, 'Dividendes', '1000')

    expect(await screen.findByText(/Impossible de calculer l'affectation/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
    expect(screen.getByLabelText('Dividendes')).toHaveValue('1000')
  })

  describe('for an association', () => {
    const FORBIDDEN = [/Dividendes/, /Autres réserves/, /Réserve légale/, /Bénéfice/, /Perte/]

    /** Plan of the server for an excédent of 12 000 EUR, a prior déficit of 1 200 EUR in 119 (cleared first). */
    function excedent(reserves: number, overrides: Partial<Plan> = {}): Plan {
      return {
        result: 12000,
        legalReserveRequired: false,
        legalReserve: 0,
        distributable: 0,
        dividends: 0,
        otherReserves: reserves,
        priorLossesCleared: 1200,
        retainedEarnings: 12000 - reserves - 1200,
        lines: [],
        errors: [],
        ...overrides,
      }
    }
    const deficit = (): Plan => ({ ...excedent(0), result: -4500, priorLossesCleared: 0, retainedEarnings: -4500 })

    it('shows the association labels and description, and no dividends, legal reserve, Bénéfice or Perte text', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })

      expect(await screen.findByText('Excédent à affecter (120)')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Affecter le résultat 2024' })).toBeInTheDocument()
      expect(screen.getByLabelText("Date de l'assemblée générale")).toHaveValue('30/06/2025')
      expect(screen.getByLabelText("Réserves pour projet de l'entité (1068)")).toHaveValue('0,00')
      expect(screen.queryByLabelText('Dividendes')).not.toBeInTheDocument()
      expect(norm(screen.getByRole('dialog').textContent)).toContain(
        "Enregistre la décision de l'assemblée générale sur l'excédent ou le déficit de l'exercice précédent : réserves pour projet de l'entité (compte 1068, règlement ANC 2018-06, art. 331-3) et report à nouveau. Une association ne distribue pas de résultat (loi du 1er juillet 1901, art. 1). L'écriture est validée au journal OD et ne peut plus être modifiée."
      )
      const text = norm(screen.getByRole('dialog').textContent)
      for (const word of FORBIDDEN) expect(text).not.toMatch(word)
      expect(text).not.toMatch(/Bénéfice distribuable/)
    })

    it('sends no dividends in the request', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      expect(fetchMock).toHaveBeenCalledWith(`${BASE}?otherReserves=0`, expect.anything())
    })

    it('shows the excédent, the 1068 row, the 119 row only above 0, and the report à nouveau (110)', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      const { user } = renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')

      await retype(user, "Réserves pour projet de l'entité (1068)", '5000')

      await waitFor(() => expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (110)5 800,00 €'))
      expect(summaryRow(/^Excédent à affecter/)).toBe('Excédent à affecter (120)12 000,00 €')
      expect(summaryRow(/^Réserves pour projet de l'entité \(1068\)$/)).toBe("Réserves pour projet de l'entité (1068)5 000,00 €")
      expect(summaryRow(/^Apurement du report/)).toBe('Apurement du report à nouveau débiteur (119)1 200,00 €')
    })

    it('hides the 119 row when there is no prior déficit', async () => {
      installFetch({ plan: (_d, o) => excedent(o, { priorLossesCleared: 0, retainedEarnings: 12000 - o }) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      expect(screen.queryByText(/Apurement du report/)).not.toBeInTheDocument()
      expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (110)12 000,00 €')
    })

    it('shows a déficit to carry to 119 with the reserves field disabled and explained', async () => {
      installFetch({ plan: deficit })
      renderDialog({ legalType: 'ASSOCIATION' })

      expect(await screen.findByText('Déficit à reporter (129)')).toBeInTheDocument()
      expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (119)-4 500,00 €')
      expect(screen.queryByText(/Réserves pour projet de l'entité \(1068\)$/, { selector: 'span' })).not.toBeInTheDocument()
      const field = screen.getByLabelText("Réserves pour projet de l'entité (1068)")
      expect(field).toBeDisabled()
      expect(field).toHaveValue('0,00')
      expect(screen.getByText('Un déficit est reporté à nouveau (compte 119) : il ne se met pas en réserve.')).toBeInTheDocument()
    })

    it('describes the reserves field by its hint, which follows the excédent or the déficit', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      expect(screen.getByLabelText("Réserves pour projet de l'entité (1068)")).toHaveAccessibleDescription(
        "Part de l'excédent que l'assemblée met en réserve pour un projet. Le reste va en report à nouveau."
      )
    })

    it('blocks the booking and shows the plan error when the reserves exceed the excédent', async () => {
      const message = "Les réserves pour projet de l'entité (15 000,00 €) dépassent l'excédent de l'exercice (12 000,00 €)."
      installFetch({ plan: (_d, o) => (o > 12000 ? excedent(o, { errors: [message], retainedEarnings: 0 }) : excedent(o)) })
      const { user } = renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')

      await retype(user, "Réserves pour projet de l'entité (1068)", '15000')

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
    })

    it('announces the summary in a live region and the errors in an alert', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      expect(screen.getByRole('status')).toHaveTextContent('Excédent à affecter (120)')
    })

    it('keeps the amounts on one line and lets the labels wrap', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      const label = screen.getByText(/^Apurement du report/)
      const amount = label.nextElementSibling as HTMLElement
      expect(amount.className).toMatch(/whitespace-nowrap/)
      expect(amount.className).toMatch(/shrink-0/)
      expect(label.className).not.toMatch(/whitespace-nowrap/)
    })

    it('books the reserves without any dividends and closes', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      const { onDone, onOpenChange, user } = renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      await retype(user, "Réserves pour projet de l'entité (1068)", '5000')
      await waitFor(() => expect(summaryRow(/^Report à nouveau/)).toBe('Report à nouveau (110)5 800,00 €'))

      await user.click(screen.getByRole('button', { name: 'Affecter le résultat' }))

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
      expect(JSON.parse(String(post[1]?.body))).toEqual({ date: '2025-06-30', otherReserves: 5000 })
      expect(toast.success).toHaveBeenCalledWith('Résultat affecté\u00a0: écriture n° OD-42')
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('keeps the dialog open and the typed values when the booking is refused', async () => {
      installFetch({ plan: (_d, o) => excedent(o), post: json({ error: 'Le résultat 2024 est déjà affecté.' }, false) })
      const { onDone, onOpenChange, user } = renderDialog({ legalType: 'ASSOCIATION' })
      await screen.findByText('Excédent à affecter (120)')
      await retype(user, "Réserves pour projet de l'entité (1068)", '5000')

      await user.click(screen.getByRole('button', { name: 'Affecter le résultat' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Le résultat 2024 est déjà affecté.'))
      expect(onDone).not.toHaveBeenCalled()
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Réserves pour projet de l'entité (1068)")).toHaveValue('5 000,00')
    })

    it('focuses the date field on open', async () => {
      installFetch({ plan: (_d, o) => excedent(o) })
      renderDialog({ legalType: 'ASSOCIATION' })
      await waitFor(() => expect(screen.getByLabelText("Date de l'assemblée générale")).toHaveFocus())
    })

    it('says when the plan cannot be computed, offers Réessayer and blocks the booking', async () => {
      installFetch({ planResponse: (call) => (call === 1 ? json({}, false) : json({ plan: excedent(0) })) })
      const { user } = renderDialog({ legalType: 'ASSOCIATION' })

      expect(await screen.findByText("Impossible de calculer l'affectation. Vérifiez votre connexion puis réessayez.")).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()

      await user.click(screen.getByRole('button', { name: 'Réessayer' }))
      expect(await screen.findByText('Excédent à affecter (120)')).toBeInTheDocument()
    })

    it('shows nothing to allocate without a summary and keeps the booking disabled', async () => {
      installFetch({
        plan: () => ({ ...excedent(0), result: 0, errors: ['Aucun résultat à affecter : les comptes 120 et 129 sont soldés (le résultat a peut-être déjà été affecté).'] }),
      })
      renderDialog({ legalType: 'ASSOCIATION' })
      expect(await screen.findByText(/Aucun résultat à affecter/)).toBeInTheDocument()
      expect(screen.queryByText(/Report à nouveau/)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeDisabled()
    })

    it('keeps the form when the legal type is not filled in', async () => {
      installFetch()
      renderDialog({ legalType: null })
      expect(await screen.findByText('Bénéfice à affecter (120)')).toBeInTheDocument()
    })

    it('keeps the form of a société untouched', async () => {
      installFetch()
      renderDialog({ legalType: 'SAS' })

      expect(await screen.findByText('Bénéfice à affecter (120)')).toBeInTheDocument()
      expect(screen.getByLabelText("Date de l'assemblée")).toBeInTheDocument()
      expect(screen.getByLabelText('Dividendes')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Annuler' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Affecter le résultat' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('shows a skeleton while the legal type is unknown, with no form, no alert and no request', async () => {
      installFetch()
      renderDialog({ legalType: undefined })

      expect(screen.getByRole('dialog').querySelector('[aria-busy="true"]')).not.toBeNull()
      expect(screen.queryByLabelText('Dividendes')).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await Promise.resolve()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})
