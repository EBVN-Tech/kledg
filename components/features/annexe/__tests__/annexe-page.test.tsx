/**
 * Annexe page, association notes: the method text of the contributions
 * volontaires en nature is asked in "Informations à compléter" (ANC 2018-06
 * art. 431-10) only when the note is there, saved with the other answers,
 * and gates the exports until it is given. The annexe views are built by the
 * real pure module (lib/annexe/build-annexe.ts).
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
