/**
 * Closing column of the Fonds dédiés page and its dialog (UX spec of KL-130):
 * the proposal and its button, the amount dialog with its recap and its
 * checks, the draft entry the row then shows, the reasons, the closed year,
 * the archived project and the missing right. Data shaped like
 * GET /api/dedicated-funds (lib/dedicated-funds).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { CompanyAccessProvider } from '@/components/features/companies/company-access'
import { grantedPermissions } from '@/lib/rbac/granted-permissions'
import type { DedicatedFundsOverview } from '@/lib/dedicated-funds/get-dedicated-funds-overview.service'
import type { DedicatedFundRow, FundClosure } from '@/lib/dedicated-funds/get-dedicated-funds.service'
import { SEVERAL_NATURES_REASON } from '@/lib/dedicated-funds/proposal'
import { DedicatedFundsPage } from '../dedicated-funds-page'

const plain = (text: string | null) => (text ?? '').replace(/[\s  ]+/g, ' ').trim()

const none = { '194': 0, '195': 0, '196': 0 }
const zero = { openingCents: 0, reportsCents: 0, utilisationsCents: 0, closingCents: 0 }

function fund(name: string, tagId: string, closure: Partial<FundClosure>, over: Partial<DedicatedFundRow> = {}): DedicatedFundRow {
  return {
    tagId,
    name,
    archived: false,
    nature: '194',
    amounts: { ...zero },
    byNature: [],
    resultCents: 0,
    closure: { input: { resultCents: 0, resourcesCents: none, openingCents: none, hasTaggedLines: true }, proposal: null, entries: [], ...closure },
    ...over,
  }
}

const REPORT = { kind: 'report', nature: '194', amountCents: 500_000, maxCents: 1_000_000 } as const
const UTILISATION = { kind: 'utilisation', nature: '194', amountCents: 300_000, maxCents: 500_000 } as const

const camp = () => fund("Camp d'été 2027", 't1', { proposal: REPORT })
const chantier = () => fund('Chantier jeunes', 't2', { proposal: UTILISATION })

function overview(funds: DedicatedFundRow[], over: { closed?: boolean; axisArchived?: boolean } = {}): DedicatedFundsOverview {
  return {
    unsupportedReason: null,
    fiscalYears: [{ id: 'fy27', year: 2027 }],
    report: {
      axis: { id: 'axis1', name: 'Fonds dédiés', archived: over.axisArchived ?? false },
      fiscalYear: { id: 'fy27', year: 2027, startDate: '2027-01-01', endDate: '2027-12-31', closed: over.closed ?? false },
      funds,
      untagged: [],
      totals: { ...zero },
    },
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type Call = { url: string; method: string; body?: unknown }
let calls: Call[]
let read: DedicatedFundsOverview
let post: (body: unknown) => Response

beforeEach(() => {
  calls = []
  post = () => json({ entryId: 'e1', created: true, status: 'draft', kind: 'report', amountCents: 500_000 }, 201)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url, method, body })
      if (url.startsWith('/api/dedicated-funds?') && method === 'GET') return json(read)
      if (url === '/api/dedicated-funds/entries' && method === 'POST') return post(body)
      return json({ error: 'Route inattendue' }, 500)
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const renderPage = (data: DedicatedFundsOverview, roles: Parameters<typeof grantedPermissions>[0] = ['companyAdmin']) => {
  read = data
  return render(
    <CompanyAccessProvider value={{ granted: grantedPermissions(roles, false), roleLabel: 'Comptable' }}>
      <DedicatedFundsPage companyId="co1" />
    </CompanyAccessProvider>,
  )
}

const describedBy = (element: HTMLElement) => plain((element.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '))
const rowOf = async (name: string) => within(await screen.findByRole('table')).getByRole('row', { name: new RegExp(name) })
const prepareButton = (kind: 'report' | 'utilisation', name: string) =>
  screen.getByRole('button', { name: `Préparer l'écriture ${kind === 'report' ? 'de report' : "de l'utilisation"}, ${name}` })

describe('closing column', () => {
  it('adds the column "Écriture de clôture" with its help', async () => {
    renderPage(overview([camp()]))
    const table = await screen.findByRole('table')
    expect(within(table).getByRole('columnheader', { name: /Écriture de clôture/ })).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: 'Aide\u00a0: Écriture de clôture' })).toBeInTheDocument()
  })

  it('shows the report proposal and a button named after the project, utilisation likewise', async () => {
    renderPage(overview([camp(), chantier()]))
    const row = await rowOf("Camp d'été 2027")
    expect(plain(row.textContent)).toContain('Report proposé : 5 000,00 €')
    expect(prepareButton('report', "Camp d'été 2027")).toHaveTextContent("Préparer l'écriture")
    expect(plain((await rowOf('Chantier jeunes')).textContent)).toContain('Utilisation proposée : 3 000,00 €')
    expect(prepareButton('utilisation', 'Chantier jeunes')).toBeInTheDocument()
  })
})

describe('dialog', () => {
  async function open() {
    renderPage(overview([camp()]))
    await screen.findByRole('table')
    await userEvent.click(prepareButton('report', "Camp d'été 2027"))
    return screen.findByRole('dialog', { name: 'Préparer le report en fonds dédiés' })
  }

  it('opens with the amount prefilled and focused, the hint with the maximum and the recap of the entry', async () => {
    const dialog = await open()
    const field = within(dialog).getByRole('textbox', { name: /Montant à reporter/ })
    expect(field).toHaveValue('5 000,00')
    expect(field).toHaveFocus()
    expect(describedBy(field)).toContain("Proposition de Kledg : 5 000,00 €, soit le résultat de l'exercice du projet. Maximum : 10 000,00 € (ressources étiquetées de l'exercice).")
    expect(plain(dialog.textContent)).toContain("Kledg prépare une écriture en brouillon, que vous vérifiez puis validez. Rien n'est comptabilisé avant la validation.")
    const definition = (term: string) => plain(within(dialog).getByText(term, { selector: 'dt' }).nextElementSibling?.textContent ?? null)
    expect(definition('Projet')).toBe("Camp d'été 2027")
    expect(definition('Journal')).toBe('Opérations diverses (OD)')
    expect(definition('Date')).toBe('31/12/2027')
    expect(definition('Libellé')).toBe("Report en fonds dédiés : Camp d'été 2027")
    const lines = within(within(dialog).getByRole('table', { name: "Lignes de l'écriture" })).getAllByRole('row').slice(1)
    expect(lines.map((r) => plain(Array.from(r.querySelectorAll('th, td')).map((c) => c.textContent).join(' ')))).toEqual([
      "6894 Reports en fonds dédiés sur subventions d'exploitation étiquetée Camp d'été 2027 5 000,00 €",
      "194 Fonds dédiés sur subventions d'exploitation 5 000,00 €",
    ])
  })

  it('follows the amount in the recap once it is corrected', async () => {
    const dialog = await open()
    const field = within(dialog).getByRole('textbox', { name: /Montant à reporter/ })
    await userEvent.clear(field)
    await userEvent.type(field, '3000')
    const lines = within(within(dialog).getByRole('table', { name: "Lignes de l'écriture" })).getAllByRole('row').slice(1)
    expect(plain(lines[0].textContent)).toContain('3 000,00 €')
    expect(plain(lines[1].textContent)).toContain('3 000,00 €')
  })

  it.each([
    ['0', 'Saisissez un montant supérieur à zéro.'],
    ['', 'Saisissez un montant supérieur à zéro.'],
    ['10000,01', "Le report ne peut pas dépasser les ressources étiquetées de l'exercice (10 000,00 €)."],
  ])('refuses "%s" on submit, under the field, with focus on it and no request', async (typed, message) => {
    const dialog = await open()
    const field = within(dialog).getByRole('textbox', { name: /Montant à reporter/ })
    await userEvent.clear(field)
    if (typed) await userEvent.type(field, typed)
    await userEvent.click(within(dialog).getByRole('button', { name: "Préparer l'écriture" }))
    expect(within(dialog).getByText(message)).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveFocus()
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('sends the corrected amount, closes, shows the draft entry and puts the focus on its link', async () => {
    const dialog = await open()
    const field = within(dialog).getByRole('textbox', { name: /Montant à reporter/ })
    await userEvent.clear(field)
    await userEvent.type(field, '3000')
    read = overview([fund("Camp d'été 2027", 't1', { entries: [{ entryId: 'e1', kind: 'report', nature: '194', amountCents: 300_000, status: 'draft' }] })])
    await userEvent.click(within(dialog).getByRole('button', { name: "Préparer l'écriture" }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      body: { companyId: 'co1', fiscalYearId: 'fy27', tagId: 't1', kind: 'report', amountCents: 300_000 },
    })
    const link = await screen.findByRole('link', { name: "Voir l'écriture de report, Camp d'été 2027" })
    expect(link).toHaveAttribute('href', '/co1/entries/e1')
    await waitFor(() => expect(link).toHaveFocus())
    const row = await rowOf("Camp d'été 2027")
    expect(plain(row.textContent)).toContain('Report de 3 000,00 € Brouillon')
    expect(plain(row.textContent)).toContain('Le solde se met à jour à la validation.')
    expect(within(row).queryByRole('button', { name: /Préparer l'écriture/ })).toBeNull()
  })

  it('keeps the dialog and the amount on an API error, announces it and enables the button again', async () => {
    post = () => json({ error: 'Cet exercice est clôturé : aucune écriture ne peut y être préparée.' }, 409)
    const dialog = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: "Préparer l'écriture" }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cet exercice est clôturé : aucune écriture ne peut y être préparée.')
    expect(within(dialog).getByRole('textbox', { name: /Montant à reporter/ })).toHaveValue('5 000,00')
    expect(within(dialog).getByRole('button', { name: "Préparer l'écriture" })).toBeEnabled()
  })

  it('closes with Annuler and gives the focus back to the row button', async () => {
    const dialog = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(prepareButton('report', "Camp d'été 2027")).toHaveFocus())
  })

  it('titles a utilisation and gives its maximum and its lines', async () => {
    renderPage(overview([chantier()]))
    await screen.findByRole('table')
    await userEvent.click(prepareButton('utilisation', 'Chantier jeunes'))
    const dialog = await screen.findByRole('dialog', { name: "Préparer l'utilisation de fonds dédiés" })
    const field = within(dialog).getByRole('textbox', { name: /Montant à utiliser/ })
    expect(describedBy(field)).toContain("Maximum : 5 000,00 € (fonds disponible à l'ouverture).")
    const lines = within(within(dialog).getByRole('table', { name: "Lignes de l'écriture" })).getAllByRole('row').slice(1)
    expect(lines.map((r) => plain(r.textContent).split(' ')[0])).toEqual(['194', '7894'])
  })
})

describe('what a row shows instead of a button', () => {
  it('shows the entries of the year with their status, a link, and no button', async () => {
    renderPage(
      overview([
        fund('Séjour', 't1', { entries: [{ entryId: 'e1', kind: 'report', nature: '194', amountCents: 300_000, status: 'draft' }] }),
        fund('Atelier', 't2', { entries: [{ entryId: 'e2', kind: 'utilisation', nature: '194', amountCents: 120_000, status: 'validated' }] }),
      ]),
    )
    const sejour = await rowOf('Séjour')
    expect(plain(sejour.textContent)).toContain('Report de 3 000,00 € Brouillon Voir l\'écriture')
    expect(within(sejour).getByRole('link', { name: "Voir l'écriture de report, Séjour" })).toHaveAttribute('href', '/co1/entries/e1')
    const atelier = await rowOf('Atelier')
    expect(plain(atelier.textContent)).toContain('Utilisation de 1 200,00 € Validée')
    expect(plain(atelier.textContent)).not.toContain('Le solde se met à jour')
    expect(within(atelier).getByRole('link', { name: "Voir l'écriture de l'utilisation, Atelier" })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Préparer l'écriture/ })).toBeNull()
  })

  it('shows the reason of a missing proposal, with no button', async () => {
    renderPage(
      overview([
        fund('Atelier', 't1', { proposal: { kind: 'none', reason: SEVERAL_NATURES_REASON } }),
        fund('Vide', 't2', { proposal: { kind: 'none', reason: null } }),
      ]),
    )
    expect(plain((await rowOf('Atelier')).textContent)).toContain("Ressources de natures différentes : créez une étiquette par financement ou passez l'écriture à la main")
    expect(plain((await rowOf('Vide')).textContent)).toMatch(/Vide.*-$/)
    expect(screen.queryByRole('button', { name: /Préparer l'écriture/ })).toBeNull()
  })

  it('says "Exercice clôturé" for a closed year and "Projet archivé" for an archived project or axis, with no button', async () => {
    const closed = renderPage(overview([fund('Séjour', 't1', {})], { closed: true }))
    expect(plain((await rowOf('Séjour')).textContent)).toContain('Exercice clôturé')
    closed.unmount()
    const archived = renderPage(overview([fund('Séjour', 't1', {}, { archived: true })]))
    expect(plain((await rowOf('Séjour')).textContent)).toContain("Projet archivé : rétablissez-le dans Axes analytiques pour passer l'écriture.")
    archived.unmount()
    renderPage(overview([fund('Séjour', 't1', {})], { axisArchived: true }))
    expect(plain((await rowOf('Séjour')).textContent)).toContain('Projet archivé')
    expect(screen.queryByRole('button', { name: /Préparer l'écriture/ })).toBeNull()
  })
})

describe('without the right to create entries', () => {
  it('disables the buttons and shows one notice above the table', async () => {
    renderPage(overview([camp(), chantier()]), ['viewer'])
    await screen.findByRole('table')
    expect(prepareButton('report', "Camp d'été 2027")).toBeDisabled()
    expect(prepareButton('utilisation', 'Chantier jeunes')).toBeDisabled()
    expect(screen.getAllByText(/préparer une écriture de fonds dédiés/)).toHaveLength(1)
  })

  it('shows no notice when the user can create entries', async () => {
    renderPage(overview([camp()]))
    await screen.findByRole('table')
    expect(screen.queryByText(/préparer une écriture de fonds dédiés/)).toBeNull()
  })
})
