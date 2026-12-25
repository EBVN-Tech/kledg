/**
 * Annexe page, association notes: the method text of the contributions
 * volontaires en nature is asked in "Informations à compléter" (ANC 2018-06
 * art. 431-10) only when the note is there, saved with the other answers,
 * and gates the exports until it is given. With a worship regime, the
 * statement of foreign resources (ANC 2018-06 art. 434-1 to 434-3): its
 * « Néant » question while no record counts, and its table. The annexe views
 * are built by the real pure module (lib/annexe/build-annexe.ts).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AnnexePage } from '../annexe-page'
import { buildAnnexe, type AnnexeData } from '@/lib/annexe/build-annexe'
import { buildFixedAssetReport } from '@/lib/annexe/fixed-asset-report'
import type { AnnexeView } from '@/lib/annexe/get-annexe.service'
import { AnnexeDetailsSchema, type AnnexeDetails } from '@/lib/annexe/schemas'
import { buildStatement, type StatementResource } from '@/lib/foreign-resources/statement'
import { buildVolunteerContributions } from '@/lib/reports/statements/volunteer-contributions'

const LABEL = 'Contributions volontaires en nature : modalités de recensement, de quantification et de valorisation'
const FISCAL_YEARS = [{ id: 'fy26', year: 2026, startDate: '2026-01-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z', isClosed: true }]

const fixedAssets = buildFixedAssetReport({
  fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
  lines: [],
  impairmentCents: 0,
  balanceSheet: { grossCents: 0, depreciationCents: 0 },
  register: [],
  draftEntries: 0,
})
const VOLUNTEER = [
  { code: '875000', label: 'Bénévolat', openingCents: 0, debitCents: 0, creditCents: 300_000 },
  { code: '864000', label: 'Personnel bénévole', openingCents: 0, debitCents: 300_000, creditCents: 0 },
]

function view(details: AnnexeDetails, patch: Partial<AnnexeData> = {}): AnnexeView {
  const data: AnnexeData = {
    company: { name: 'Association Lumen', siren: '111111111', totalShares: null, nominalCents: null, shareCapitalCents: null, corporateTaxRegime: 'normal' },
    legalType: 'ASSOCIATION',
    fiscalYear: { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', isClosed: true },
    size: { category: 'small', confirmed: true },
    groupMember: false,
    approvalEmployees: 2,
    accounts: VOLUNTEER,
    resultCents: 0,
    fixedAssets,
    register: [],
    methods: [],
    changes: [],
    participations: { rows: [], unattributedCents: 0 },
    volunteerContributions: buildVolunteerContributions(VOLUNTEER),
    ...patch,
  }
  return { company: { name: data.company.name, siren: data.company.siren }, fiscalYear: data.fiscalYear, annexe: buildAnnexe(data, details), details, saved: null }
}

const answers = (patch: Partial<AnnexeDetails> = {}) =>
  AnnexeDetailsSchema.parse({ derogations: { none: true }, postClosingEvents: { none: true }, relatedParties: { none: true }, commitments: { none: true }, directorAdvances: { none: true }, taxCredits: { none: true }, ...patch })

function stubApi(get: AnnexeView, put?: (body: { details: AnnexeDetails }) => Response) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/companies/acme/fiscal-years')) return new Response(JSON.stringify(FISCAL_YEARS), { status: 200 })
    if (url.startsWith('/api/annexe') && init?.method === 'PUT') return put!(JSON.parse(init.body as string))
    if (url.startsWith('/api/annexe')) return new Response(JSON.stringify(get), { status: 200 })
    return new Response(JSON.stringify({ error: 'inattendu' }), { status: 500 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('AnnexePage, contributions volontaires en nature', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('method not answered', () => {
    beforeEach(() => {
      stubApi(view(answers()))
    })

    it('lists the missing item with its source, counts it in the badge and disables both exports', async () => {
      render(<AnnexePage companyId="acme" />)
      expect(await screen.findByText('1 information manquante')).toBeInTheDocument()
      expect(screen.getByText('À compléter avant de générer l\'annexe')).toBeInTheDocument()
      expect(screen.getAllByText(LABEL).length).toBeGreaterThan(0)
      expect(screen.getByText('(ANC 2018-06 art. 431-10)')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Markdown' })).toBeDisabled()
    })

    it('renders a labelled textarea described by its hint, with no Néant checkbox', async () => {
      render(<AnnexePage companyId="acme" />)
      const field = await screen.findByLabelText(LABEL)
      expect(field.tagName).toBe('TEXTAREA')
      expect(field).toHaveAttribute('maxlength', '6000')
      expect(field).toHaveAccessibleDescription(/ANC 2018-06 art\. 431-10/)
      expect(field).toHaveAccessibleDescription(/Kledg ne fournit aucun barème/)
      const form = field.closest('form') as HTMLElement
      expect(within(form).queryByLabelText('Néant', { selector: '#annexe-volunteer-methods-none' })).toBeNull()
    })

    it('shows the note with "À compléter" in place of the method', async () => {
      render(<AnnexePage companyId="acme" />)
      // CardTitle is a div (components/ui/card.tsx), found by its text
      const title = await screen.findByText(/^\d+\. Contributions volontaires en nature$/)
      const card = title.closest('[data-slot="card"]') as HTMLElement
      expect(within(card).getByText('À compléter')).toBeInTheDocument()
      expect(within(card).getByRole('heading', { name: 'Par catégorie' }).nextElementSibling?.querySelector('table')).not.toBeNull()
    })
  })

  it('saves the typed text with the other answers, then shows it in the note and enables the exports', async () => {
    const saved = view(answers({ volunteerContributionMethods: 'Feuille de présence, taux du SMIC.' }))
    const fetchMock = stubApi(view(answers()), () => new Response(JSON.stringify(saved), { status: 200 }))
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    await user.type(await screen.findByLabelText(LABEL), 'Feuille de présence, taux du SMIC.')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les informations' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled())
    const put = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')!
    expect(JSON.parse((put[1] as RequestInit).body as string).details.volunteerContributionMethods).toBe('Feuille de présence, taux du SMIC.')
    expect(await screen.findByText('Prête')).toBeInTheDocument()
    expect(screen.getAllByText('Feuille de présence, taux du SMIC.').length).toBeGreaterThan(0)
  })

  it('keeps the typed text and shows the error line when the save fails', async () => {
    stubApi(view(answers()), () => new Response(null, { status: 500 }))
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    const field = await screen.findByLabelText(LABEL)
    await user.type(field, 'Relevé des heures')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les informations' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Les informations n'ont pas été enregistrées. Réessayez dans un instant.")
    expect(screen.getByLabelText(LABEL)).toHaveValue('Relevé des heures')
  })

  it('shows the answered text in the field, and no missing item', async () => {
    stubApi(view(answers({ volunteerContributionMethods: 'Relevé des heures' })))
    render(<AnnexePage companyId="acme" />)
    expect(await screen.findByLabelText(LABEL)).toHaveValue('Relevé des heures')
    expect(screen.getByText('Prête')).toBeInTheDocument()
  })

  it('keeps the field on screen when an answered text is emptied, so it can be typed again', async () => {
    stubApi(view(answers({ volunteerContributionMethods: 'Relevé des heures' })))
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    const field = await screen.findByLabelText(LABEL)
    await user.clear(field)
    expect(screen.getByLabelText(LABEL)).toBe(field)
    expect(field).toHaveFocus()
    await user.type(field, 'Nouveau relevé')
    expect(screen.getByLabelText(LABEL)).toHaveValue('Nouveau relevé')
  })

  it('renders the field for a micro list too', async () => {
    stubApi(view(answers(), { size: { category: 'micro', confirmed: true } }))
    render(<AnnexePage companyId="acme" />)
    expect(await screen.findByLabelText(LABEL)).toBeInTheDocument()
  })

  it('shows no field, no missing item and no note for an association without 86 / 87 amount', async () => {
    stubApi(view(answers(), { accounts: [], volunteerContributions: null }))
    render(<AnnexePage companyId="acme" />)
    expect(await screen.findByText('Prête')).toBeInTheDocument()
    expect(screen.queryByLabelText(LABEL)).toBeNull()
    expect(screen.queryByText(/^\d+\. Contributions volontaires en nature$/)).toBeNull()
  })

  it('lists the unlisted 86 / 87 account in the warnings of the status card', async () => {
    const accounts = [...VOLUNTEER, { code: '865100', label: 'Autre', openingCents: 0, debitCents: 100_000, creditCents: 0 }]
    stubApi(view(answers({ volunteerContributionMethods: 'x' }), { accounts, volunteerContributions: buildVolunteerContributions(accounts) }))
    render(<AnnexePage companyId="acme" />)
    expect(await screen.findByText('Contributions volontaires en nature : compte 865100 sans ligne dans ce bloc, son solde est compté dans le total.')).toBeInTheDocument()
  })
})

const GROUP = "Avantages et ressources provenant de l'étranger"
const BOX = "Néant\u00a0: l'association n'a rien reçu de l'étranger pendant cet exercice"
const HINT =
  "ANC 2018-06 art. 434-1. Les ressources enregistrées dans Kledg apparaissent d'elles-mêmes dans l'état. Cochez «\u00a0Néant\u00a0» seulement s'il n'y en a aucune."

const gift: StatementResource = {
  id: 'gift',
  fiscalYearId: 'fy26',
  country: 'CH',
  contributorKind: 'natural_person',
  nature: 'cash_gift',
  channel: 'direct',
  paymentMethod: 'transfer',
  date: '2026-06-02',
  periodEnd: null,
  amountCents: 5_000,
  entry: { id: 'e', number: '1', status: 'validated', reversed: false },
}

/** An association with a worship regime and these records, everything else answered. */
const worshipView = (resources: StatementResource[] = [], patch: Partial<AnnexeDetails> = {}, data: Partial<AnnexeData> = {}) =>
  view(answers({ volunteerContributionMethods: 'Relevé', ...patch }), { foreignResources: buildStatement(resources), ...data })

/** Answers a PUT as the server would: the view rebuilt from the details sent. */
const echo = (resources: StatementResource[] = []) => (body: { details: AnnexeDetails }) =>
  new Response(JSON.stringify(worshipView(resources, body.details)), { status: 200 })

const sentDetails = (fetchMock: ReturnType<typeof stubApi>, nth = 0) => {
  const puts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
  return JSON.parse((puts[nth][1] as RequestInit).body as string).details as AnnexeDetails
}

const cardOf = async (title: RegExp) => (await screen.findByText(title)).closest('[data-slot="card"]') as HTMLElement
const statementCard = () => cardOf(/État séparé des avantages et des ressources provenant de l'étranger$/)
const save = () => screen.getByRole('button', { name: 'Enregistrer les informations' })

describe('AnnexePage, resources received from abroad', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ends the hint with the way to the page that records them', async () => {
    stubApi(worshipView())
    render(<AnnexePage companyId="acme" />)
    const group = await screen.findByRole('group', { name: GROUP })
    expect(within(group).getByRole('checkbox', { name: BOX })).toHaveAccessibleDescription(`${HINT} Pour en enregistrer une, ouvrez la page Ressources étrangères.`)
    expect(within(group).getByRole('link', { name: 'Ressources étrangères' })).toHaveAttribute('href', '/acme/ressources-etrangeres')
  })

  it.each(['small', 'micro'] as const)('asks "Néant" without counted record (%s), with the item missing and the exports disabled', async (category) => {
    stubApi(worshipView([], {}, { size: { category, confirmed: true } }))
    render(<AnnexePage companyId="acme" />)
    const group = await screen.findByRole('group', { name: GROUP })
    expect(within(group).getByRole('checkbox', { name: BOX })).not.toBeChecked()
    expect(screen.getByText('1 information manquante')).toBeInTheDocument()
    expect(screen.getByText('(ANC 2018-06 art. 434-1)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled()
    expect(within(await statementCard()).getByText('À compléter')).toBeInTheDocument()
  })

  it.each([false, true])('does not ask once a record counts (stored "Néant": %s)', async (foreignResourcesNone) => {
    stubApi(worshipView([gift], { foreignResourcesNone }))
    render(<AnnexePage companyId="acme" />)
    expect(within(await statementCard()).getByRole('cell', { name: 'Total Suisse' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
  })

  it('asks nothing without a worship regime, nor for a company', async () => {
    stubApi(view(answers({ volunteerContributionMethods: 'x' })))
    const { unmount } = render(<AnnexePage companyId="acme" />)
    expect(await screen.findByText('Prête')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
    unmount()
    stubApi(worshipView([], {}, { legalType: 'SAS' }))
    render(<AnnexePage companyId="acme" />)
    expect(await screen.findByText('Prête')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: GROUP })).toBeNull()
  })

  it('saves "Néant" checked, then unchecked, and keeps the box on screen', async () => {
    const fetchMock = stubApi(worshipView(), echo())
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await user.click(save())
    expect(await screen.findByText('Prête')).toBeInTheDocument()
    expect(sentDetails(fetchMock).foreignResourcesNone).toBe(true)
    expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked()
    expect(within(await statementCard()).getByText('Néant')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: BOX }))
    await user.click(save())
    expect(await screen.findByText('1 information manquante')).toBeInTheDocument()
    expect(sentDetails(fetchMock, 1).foreignResourcesNone).toBe(false)
    expect(screen.getByRole('checkbox', { name: BOX })).not.toBeChecked()
    expect(within(await statementCard()).getByText('À compléter')).toBeInTheDocument()
  })

  it('sends the stored "Néant" unchanged when another answer is saved while a counted record hides the question', async () => {
    const fetchMock = stubApi(worshipView([gift], { foreignResourcesNone: true }), echo([gift]))
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    await user.type(await screen.findByLabelText(LABEL), ' des heures')
    await user.click(save())
    await waitFor(() => expect(sentDetails(fetchMock)).toMatchObject({ foreignResourcesNone: true, volunteerContributionMethods: 'Relevé des heures' }))
  })

  it('keeps the box checked and shows the alert when the save is refused', async () => {
    stubApi(worshipView(), () => new Response(null, { status: 500 }))
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent("Les informations n'ont pas été enregistrées. Réessayez dans un instant.")
    expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked()
  })

  it('names the box by its full label, describes it by the hint, and reaches it by Tab after the help tip', async () => {
    stubApi(worshipView())
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    const box = await screen.findByRole('checkbox', { name: BOX })
    expect(box).toHaveAccessibleDescription(`${HINT} Pour en enregistrer une, ouvrez la page Ressources étrangères.`)
    screen.getByRole('button', { name: "Aide\u00a0: Ressource de l'étranger" }).focus()
    await user.tab()
    expect(box).toHaveFocus()
    await user.keyboard(' ')
    expect(box).toBeChecked()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Ressources étrangères' })).toHaveFocus()
    await user.tab()
    expect(save()).toHaveFocus()
    await user.click(screen.getByText(/n'a rien reçu de l'étranger pendant cet exercice/))
    expect(box).not.toBeChecked()
  })

  it('explains the term in the help tip', async () => {
    stubApi(worshipView())
    const user = userEvent.setup()
    render(<AnnexePage companyId="acme" />)
    await user.click(await screen.findByRole('button', { name: "Aide\u00a0: Ressource de l'étranger" }))
    expect(
      screen.getByText(
        "Argent ou avantage en nature reçu, directement ou par un intermédiaire, d'un État étranger, d'une personne morale étrangère, d'un dispositif étranger comparable à une fiducie ou d'une personne physique qui a sa résidence fiscale hors de France.",
      ),
    ).toBeInTheDocument()
  })

  const participation = {
    name: 'Total Énergies', siren: null, ownershipBp: 1_000, capitalCents: null, equityCents: null, bookValueGrossCents: null,
    bookValueNetCents: null, loansCents: null, revenueCents: null, resultCents: null, dividendsCents: null,
  }

  it('sets the total rows of the statement in medium weight, and no other row starting with "Total "', async () => {
    stubApi(worshipView([gift], {}, { participations: { rows: [participation], unattributedCents: 0 } }))
    render(<AnnexePage companyId="acme" />)
    expect((await screen.findByRole('cell', { name: 'Total Suisse' })).closest('tr')).toHaveClass('font-medium')
    expect(screen.getByRole('cell', { name: 'Total Énergies' }).closest('tr')).not.toHaveClass('font-medium')
  })

  it('wraps the headers and text cells of the statement only, never its dates and amounts', async () => {
    stubApi(worshipView([gift], {}, { participations: { rows: [participation], unattributedCents: 0 } }))
    render(<AnnexePage companyId="acme" />)
    const card = within(await statementCard())
    // Headers on several lines keep room above and below
    for (const header of card.getAllByRole('columnheader')) {
      expect(header).not.toHaveClass('whitespace-nowrap')
      expect(header).toHaveClass('py-2')
    }
    const [, row] = card.getAllByRole('row')
    const unwrapped = within(row).getAllByRole('cell').map((cell) => cell.classList.contains('whitespace-nowrap'))
    // Date (second column) and amount (last)
    expect(unwrapped).toEqual([false, true, false, false, false, false, true])
    const other = within(await cardOf(/Filiales et participations$/))
    for (const cell of [...other.getAllByRole('columnheader'), ...other.getAllByRole('cell')]) expect(cell).toHaveClass('whitespace-nowrap')
    for (const header of other.getAllByRole('columnheader')) expect(header).not.toHaveClass('py-2')
  })
})
