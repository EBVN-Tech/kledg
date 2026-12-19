/**
 * Fonds dédiés page (UX spec of KL-129): the states it tests in order, the
 * one-click creation of the axis, the table by project with its detail rows
 * and its "Sans étiquette" row, the refusal of a company, the retry. Data
 * shaped like GET /api/dedicated-funds (lib/dedicated-funds).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { toast } from 'sonner'
import { CompanyAccessProvider } from '@/components/features/companies/company-access'
import { grantedPermissions } from '@/lib/rbac/granted-permissions'
import type { DedicatedFundsOverview } from '@/lib/dedicated-funds/get-dedicated-funds-overview.service'
import type { DedicatedFundRow, FundClosure } from '@/lib/dedicated-funds/get-dedicated-funds.service'
import { DedicatedFundsPage } from '../dedicated-funds-page'

const plain = (text: string | null) => (text ?? '').replace(/[\s  ]+/g, ' ').trim()
/** The cells of a row, one space between them. */
const rowText = (row: HTMLElement) => plain(within(row).queryAllByRole('cell').map((cell) => cell.textContent).join(' '))

const YEARS = [
  { id: 'fy27', year: 2027 },
  { id: 'fy26', year: 2026 },
]
const AXIS = { id: 'axis1', name: 'Fonds dédiés', archived: false }
const zero = { openingCents: 0, reportsCents: 0, utilisationsCents: 0, closingCents: 0 }
/** The closing column has its own test file (fund-closure.test.tsx): here a row without proposal. */
const NO_CLOSURE: FundClosure = {
  input: { resultCents: 0, resourcesCents: { '194': 0, '195': 0, '196': 0 }, openingCents: { '194': 0, '195': 0, '196': 0 }, hasTaggedLines: false },
  proposal: null,
  entries: [],
}

const camp: DedicatedFundRow = {
  closure: NO_CLOSURE,
  tagId: 't1',
  name: "Camp d'été 2027",
  archived: false,
  nature: '194',
  amounts: { openingCents: 0, reportsCents: 600_000, utilisationsCents: 0, closingCents: 600_000 },
  byNature: [{ nature: '194', openingCents: 0, reportsCents: 600_000, utilisationsCents: 0, closingCents: 600_000 }],
  resultCents: 600_000,
}
const chantier: DedicatedFundRow = {
  closure: NO_CLOSURE,
  tagId: 't2',
  name: 'Chantier jeunes',
  archived: false,
  nature: 'mixed',
  amounts: { openingCents: 400_000, reportsCents: 150_000, utilisationsCents: 250_000, closingCents: 300_000 },
  byNature: [
    { nature: '194', openingCents: 300_000, reportsCents: 100_000, utilisationsCents: 250_000, closingCents: 150_000 },
    { nature: '196', openingCents: 100_000, reportsCents: 50_000, utilisationsCents: 0, closingCents: 150_000 },
  ],
  resultCents: -100_000,
}
const sansEcriture: DedicatedFundRow = {
  closure: NO_CLOSURE, tagId: 't3', name: 'Projet sans écriture', archived: false, nature: null, amounts: zero, byNature: [], resultCents: 200_000 }
const archive: DedicatedFundRow = {
  closure: NO_CLOSURE,
  tagId: 't4',
  name: 'Ancien projet',
  archived: true,
  nature: '195',
  amounts: { openingCents: 10_000, reportsCents: 0, utilisationsCents: 0, closingCents: 10_000 },
  byNature: [{ nature: '195', openingCents: 10_000, reportsCents: 0, utilisationsCents: 0, closingCents: 10_000 }],
  resultCents: 0,
}
const depasse: DedicatedFundRow = {
  closure: NO_CLOSURE,
  tagId: 't5',
  name: 'Projet dépassé',
  archived: false,
  nature: '196',
  amounts: { openingCents: 0, reportsCents: 10_000, utilisationsCents: 30_000, closingCents: -20_000 },
  byNature: [{ nature: '196', openingCents: 0, reportsCents: 10_000, utilisationsCents: 30_000, closingCents: -20_000 }],
  resultCents: 20_000,
}

function overview(over: Partial<NonNullable<DedicatedFundsOverview['report']>> = {}, years = YEARS): DedicatedFundsOverview {
  return {
    unsupportedReason: null,
    fiscalYears: years,
    report: {
      axis: AXIS,
      fiscalYear: { id: 'fy27', year: 2027, startDate: '2027-01-01', endDate: '2027-12-31', closed: false },
      funds: [camp, chantier, sansEcriture, archive, depasse],
      untagged: [{ nature: '194', openingCents: 80_000, reportsCents: 0, utilisationsCents: 0, closingCents: 80_000 }],
      totals: { openingCents: 490_000, reportsCents: 760_000, utilisationsCents: 280_000, closingCents: 970_000 },
      ...over,
    },
  }
}

const NO_AXIS = overview({ axis: null, funds: [], untagged: [], totals: zero })
const AXIS_WITHOUT_TAG = overview({ funds: [], untagged: [], totals: zero })

type Calls = Array<{ url: string; method: string }>
let calls: Calls
let routes: Array<(url: string, method: string) => Response | Promise<Response> | undefined>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function serve(handler: (url: string, method: string) => Response | Promise<Response> | undefined) {
  routes.unshift(handler)
}

beforeEach(() => {
  calls = []
  routes = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ url, method })
      for (const route of routes) {
        const answer = route(url, method)
        if (answer) return answer
      }
      return json({ error: 'Route inattendue' }, 500)
    }),
  )
  vi.mocked(toast.error).mockClear()
})
afterEach(() => vi.unstubAllGlobals())

const renderPage = (read: DedicatedFundsOverview, permissions = grantedPermissions(['companyAdmin'], false)) => {
  serve((url, method) => (url.startsWith('/api/dedicated-funds?') && method === 'GET' ? json(read) : undefined))
  return render(
    <CompanyAccessProvider value={{ granted: permissions, roleLabel: 'Comptable' }}>
      <DedicatedFundsPage companyId="co1" />
    </CompanyAccessProvider>,
  )
}

describe('Fonds dédiés page', () => {
  it('shows one h1, the description and a skeleton while loading', async () => {
    renderPage(overview())
    expect(screen.getByRole('heading', { level: 1, name: 'Fonds dédiés' })).toBeInTheDocument()
    expect(screen.getByText("La part des subventions et des dons affectés à un projet qui n'est pas encore utilisée, suivie projet par projet.")).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
    await screen.findByRole('table')
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('refuses a company with the reason of the API, no selector, no action and no request for the axis', async () => {
    const reason = "Les fonds dédiés sont propres aux associations (règlement ANC 2018-06, art. 132-1). Cette société n'est pas une association."
    renderPage({ unsupportedReason: reason, fiscalYears: [], report: null })
    expect(await screen.findByText('Fonds dédiés non applicables')).toBeInTheDocument()
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(calls.map((c) => c.url)).toEqual(['/api/dedicated-funds?companyId=co1'])
  })

  it('says an association without fiscal year has none, with a link to Exercices', async () => {
    renderPage({ unsupportedReason: null, fiscalYears: [], report: null })
    expect(await screen.findByText('Aucun exercice pour cette association')).toBeInTheDocument()
    expect(screen.getByText('Créez un exercice pour suivre les fonds dédiés.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Exercices' })).toHaveAttribute('href', '/co1/fiscal-years')
  })

  it('shows the error with the message of the API and replays only that request on Réessayer', async () => {
    serve((url) => (url.startsWith('/api/dedicated-funds?') ? json({ error: 'Base indisponible' }, 500) : undefined))
    render(<DedicatedFundsPage companyId="co1" />)
    expect(await screen.findByText('Les fonds dédiés ne se sont pas chargés')).toBeInTheDocument()
    expect(screen.getByText('Base indisponible')).toBeInTheDocument()
    routes = []
    serve((url) => (url.startsWith('/api/dedicated-funds?') ? json(overview()) : undefined))
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(calls).toHaveLength(2)
  })

  it('falls back to "Réessayez dans un instant." when the API gives no message', async () => {
    serve(() => new Response('', { status: 502 }))
    render(<DedicatedFundsPage companyId="co1" />)
    expect(await screen.findByText('Réessayez dans un instant.')).toBeInTheDocument()
  })
})

describe('Fonds dédiés page, creating the axis', () => {
  it('creates the axis in one click, keeps the label while it runs, then shows "Aucun projet suivi" with the focus on Gérer les étiquettes', async () => {
    renderPage(NO_AXIS)
    expect(await screen.findByText('Aucun axe Fonds dédiés')).toBeInTheDocument()
    expect(screen.getByText(/chaque projet ou financement y a une étiquette/)).toBeInTheDocument()
    let release!: () => void
    serve((url, method) => {
      if (url !== '/api/dedicated-funds/axis' || method !== 'POST') return undefined
      return new Promise<Response>((resolve) => {
        release = () => {
          routes.shift()
          serve((u) => (u.startsWith('/api/dedicated-funds?') ? json(AXIS_WITHOUT_TAG) : undefined))
          resolve(json({ axis: AXIS, created: true }, 201))
        }
      })
    })
    const button = screen.getByRole('button', { name: "Créer l'axe Fonds dédiés" })
    await userEvent.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveTextContent("Créer l'axe Fonds dédiés")
    release()
    const link = await screen.findByRole('link', { name: 'Gérer les étiquettes' })
    await waitFor(() => expect(link).toHaveFocus())
    expect(screen.getByText('Aucun projet suivi')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('disables the button and explains why without the permission to manage the ledger, the page staying readable', async () => {
    renderPage(NO_AXIS, grantedPermissions(['viewer'], false))
    expect(await screen.findByRole('button', { name: "Créer l'axe Fonds dédiés" })).toBeDisabled()
    expect(screen.getByRole('note')).toHaveTextContent("ne permet pas de créer l'axe Fonds dédiés")
  })

  it('keeps the empty state, shows the message of the API in a toast and enables the button again when the creation fails', async () => {
    renderPage(NO_AXIS)
    serve((url, method) => (url === '/api/dedicated-funds/axis' && method === 'POST' ? json({ error: 'Cette société a déjà un axe Fonds dédiés.' }, 409) : undefined))
    const button = await screen.findByRole('button', { name: "Créer l'axe Fonds dédiés" })
    await userEvent.click(button)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Cette société a déjà un axe Fonds dédiés.'))
    expect(screen.getByText('Aucun axe Fonds dédiés')).toBeInTheDocument()
    expect(button).toBeEnabled()
  })

  it("falls back to the text of the copy when the failure has no message", async () => {
    renderPage(NO_AXIS)
    serve((url, method) => (url === '/api/dedicated-funds/axis' && method === 'POST' ? new Response('', { status: 500 }) : undefined))
    await userEvent.click(await screen.findByRole('button', { name: "Créer l'axe Fonds dédiés" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("L'axe Fonds dédiés n'a pas été créé. Réessayez dans un instant."))
  })

  it('links the state "Aucun projet suivi" to the axes page', async () => {
    renderPage(AXIS_WITHOUT_TAG)
    expect(await screen.findByText('Aucun projet suivi')).toBeInTheDocument()
    expect(screen.getByText(/Créez une étiquette par projet ou financement/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Gérer les étiquettes' })).toHaveAttribute('href', '/co1/analytique/axes')
  })

  it('keeps the fiscal year selector when the chosen year has no row, so the user can leave it', async () => {
    renderPage(AXIS_WITHOUT_TAG)
    expect(await screen.findByText('Aucun projet suivi')).toBeInTheDocument()
    const trigger = screen.getByRole('combobox', { name: 'Exercice' })
    expect(trigger).toHaveTextContent('2027')
  })

  it('shows no fiscal year selector without axis', async () => {
    renderPage(NO_AXIS)
    expect(await screen.findByText('Aucun axe Fonds dédiés')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Exercice' })).not.toBeInTheDocument()
  })
})

describe('Fonds dédiés page, the table', () => {
  const table = async () => within(await screen.findByRole('table'))

  it('has the eight columns in order, a caption with the year and the link to the tags', async () => {
    renderPage(overview())
    const t = await table()
    expect(t.getAllByRole('columnheader').map((h) => plain(h.textContent))).toEqual([
      'Projet',
      'Nature',
      "À l'ouverture",
      'Reports',
      'Utilisations',
      'À la clôture',
      "Résultat de l'exercice",
      'Écriture de clôture',
    ])
    expect(screen.getByRole('table', { name: 'Fonds dédiés par projet, exercice 2027' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Gérer les étiquettes' })).toHaveAttribute('href', '/co1/analytique/axes')
    expect(screen.getByLabelText('Exercice')).toBeInTheDocument()
  })

  it('shows amounts, the nature with its account, and the signed result of a project', async () => {
    renderPage(overview())
    const row = (await table()).getByRole('row', { name: /Camp d'été 2027/ })
    expect(within(row).getByText("Subventions d'exploitation")).toBeInTheDocument()
    expect(within(row).getByText('194')).toBeInTheDocument()
    expect(plain(row.textContent)).toContain('6 000,00 €')
    const cells = within(row).getAllByRole('cell')
    expect(cells[2]).toHaveAttribute('data-label', "À l'ouverture")
    expect(plain(cells[6].textContent)).toBe('6 000,00 €')
    expect(cells[6].querySelector('.text-success')).not.toBeNull()
  })

  it('shows "Non déterminée" for a tag without 689x or 789x line', async () => {
    renderPage(overview())
    const row = (await table()).getByRole('row', { name: /Projet sans écriture/ })
    expect(within(row).getByText('Non déterminée')).toBeInTheDocument()
  })

  it('shows "Plusieurs natures" and one visible "dont" row per nature, without the result', async () => {
    renderPage(overview())
    const t = await table()
    const main = t.getByRole('row', { name: /Chantier jeunes/ })
    expect(within(main).getByText('Plusieurs natures')).toBeInTheDocument()
    const detail = t.getAllByRole('row').filter((r) => rowText(r).startsWith('dont '))
    expect(detail.map(rowText)).toEqual([
      "dont Subventions d'exploitation 194 3 000,00 € 1 000,00 € 2 500,00 € 1 500,00 €",
      'dont Ressources liées à la générosité du public 196 1 000,00 € 500,00 € 0,00 € 1 500,00 €',
    ])
  })

  it('shows "Solde négatif" next to a closing balance below zero', async () => {
    renderPage(overview())
    const row = (await table()).getByRole('row', { name: /Projet dépassé/ })
    expect(within(row).getByText('Solde négatif')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Aide\u00a0: Solde négatif' })).toBeInTheDocument()
    expect(plain(row.textContent)).toContain('-200,00 €')
  })

  it('marks an archived tag with amounts as "Archivée"', async () => {
    renderPage(overview())
    const row = (await table()).getByRole('row', { name: /Ancien projet/ })
    expect(within(row).getByText('Archivée')).toBeInTheDocument()
  })

  it('shows a "Sans étiquette" row with its nature and a link to Lignes à étiqueter, and "-" as result', async () => {
    renderPage(overview())
    const row = (await table()).getByRole('row', { name: /Sans étiquette/ })
    expect(within(row).getByText("Subventions d'exploitation")).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: 'Lignes à étiqueter' })).toHaveAttribute('href', '/co1/analytique/lignes')
    expect(within(row).getByRole('button', { name: 'Aide\u00a0: Sans étiquette' })).toBeInTheDocument()
    expect(plain(within(row).getAllByRole('cell')[6].textContent)).toBe('-')
  })

  it('renders no "Sans étiquette" row when there is none', async () => {
    renderPage(overview({ untagged: [] }))
    await table()
    expect(screen.queryByText('Lignes à étiqueter')).toBeNull()
  })

  it('ends with the total row, "-" as result', async () => {
    renderPage(overview())
    const t = await table()
    const total = t.getByRole('row', { name: /Total des fonds dédiés/ })
    expect(rowText(total)).toBe('Total des fonds dédiés 4 900,00 € 7 600,00 € 2 800,00 € 9 700,00 € -')
    expect(total.closest('tfoot')).not.toBeNull()
  })

  it('names the six help tips and opens one with Enter', async () => {
    renderPage(overview())
    await table()
    for (const term of ['Nature', 'À la clôture', "Résultat de l'exercice", 'Écriture de clôture', 'Sans étiquette', 'Solde négatif']) {
      expect(screen.getAllByRole('button', { name: `Aide\u00a0: ${term}` }).length, term).toBeGreaterThan(0)
    }
    screen.getAllByRole('button', { name: 'Aide\u00a0: À la clôture' })[0].focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText(/À l'ouverture, plus les reports, moins les utilisations/)).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText(/À l'ouverture, plus les reports/)).toBeNull())
  })

  it('explains under the table when the nature appears, and uses no dash or en dash anywhere', async () => {
    const { container } = renderPage(overview())
    await table()
    expect(screen.getByText("La nature d'un fonds apparaît avec sa première écriture de report ou d'utilisation (comptes 689x et 789x).")).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/[–—]/)
  })

  it('wraps a tag name of 80 characters without space and keeps amounts on one line', async () => {
    const longName = 'P'.repeat(80)
    renderPage(overview({ funds: [{ ...camp, name: longName, amounts: { ...camp.amounts, closingCents: 99_999_999_999 } }], untagged: [] }))
    const row = (await table()).getByRole('row', { name: new RegExp(longName) })
    expect(within(row).getByText(longName).className).toContain('break-words')
    expect(within(row).getAllByRole('cell')[5].className).toContain('whitespace-nowrap')
  })
})

describe('Fonds dédiés page, archived axis and fiscal years', () => {
  it('shows the info alert above the table when the axis is archived, balances staying readable', async () => {
    renderPage(overview({ axis: { ...AXIS, archived: true } }))
    expect(await screen.findByText(/L'axe Fonds dédiés est archivé : il ne reçoit plus de nouvelle ligne\. Rétablissez-le dans Axes analytiques/)).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('shows no alert when the axis is active', async () => {
    renderPage(overview())
    await screen.findByRole('table')
    expect(screen.queryByText(/est archivé/)).toBeNull()
  })

  it('reloads the table of another fiscal year behind a skeleton, the selector staying', async () => {
    renderPage(overview())
    await screen.findByRole('table')
    let release!: () => void
    serve((url) => {
      if (!url.includes('fiscalYearId=fy26')) return undefined
      return new Promise<Response>((resolve) => {
        release = () => resolve(json(overview({ fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: false }, funds: [camp], untagged: [], totals: camp.amounts })))
      })
    })
    await userEvent.click(screen.getByRole('combobox', { name: 'Exercice' }))
    await userEvent.click(await screen.findByRole('option', { name: /2026/ }))
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull())
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toBeInTheDocument()
    release()
    expect(await screen.findByRole('table', { name: 'Fonds dédiés par projet, exercice 2026' })).toBeInTheDocument()
    expect(calls.at(-1)?.url).toBe('/api/dedicated-funds?companyId=co1&fiscalYearId=fy26')
  })
})
