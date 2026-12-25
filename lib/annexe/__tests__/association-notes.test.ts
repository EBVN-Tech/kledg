/**
 * The notes an association adds to its annexe (règlement ANC 2018-06):
 * "Fonds dédiés" (art. 431-6, table of the variation of the dedicated funds,
 * transfers art. 132-4), "Contributions volontaires en nature" (art.
 * 211-3, 431-10, nature, quantification and valuation methods asked from the
 * treasurer) and, with a worship regime, "État séparé des avantages et des
 * ressources provenant de l'étranger" (art. 434-1 to 434-3, loi du 9
 * décembre 1905 art. 21). A company, and an association with nothing to show
 * and without a regime, keep the annexe they had.
 */

import { describe, expect, it } from 'vitest'
import type { Block } from '@/lib/approval/documents/model'
import { renderMarkdown } from '@/lib/approval/documents/markdown'
import type { DedicatedFund, NatureAmounts } from '@/lib/dedicated-funds/compute'
import { countryName } from '@/lib/foreign-resources/countries'
import { buildStatement, type StatementResource } from '@/lib/foreign-resources/statement'
import { buildVolunteerContributions } from '@/lib/reports/statements/volunteer-contributions'
import { annexeDocument } from '../annexe-document'
import { buildAnnexe, type AccountYear, type AnnexeData } from '../build-annexe'
import { buildFixedAssetReport } from '../fixed-asset-report'
import { AnnexeDetailsSchema, emptyAnnexeDetails, type AnnexeDetails } from '../schemas'

const METHOD_TEXT = 'Les heures sont relevées sur une feuille de présence, valorisées au taux horaire du SMIC.'
const METHOD_ITEM = 'volunteerContributionMethods'

const fixedAssets = buildFixedAssetReport({
  fiscalYear: { id: 'fy', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' },
  lines: [],
  impairmentCents: 0,
  balanceSheet: { grossCents: 0, depreciationCents: 0 },
  register: [],
  draftEntries: 0,
})

const amounts = (openingCents: number, reportsCents: number, utilisationsCents: number) => ({
  openingCents,
  reportsCents,
  utilisationsCents,
  closingCents: openingCents + reportsCents - utilisationsCents,
})

function fund(name: string, byNature: NatureAmounts[]): DedicatedFund {
  const total = byNature.reduce((s, n) => ({ o: s.o + n.openingCents, r: s.r + n.reportsCents, u: s.u + n.utilisationsCents }), { o: 0, r: 0, u: 0 })
  return {
    tagId: name,
    name,
    archived: false,
    nature: byNature.length === 0 ? null : byNature.length === 1 ? byNature[0].nature : 'mixed',
    amounts: amounts(total.o, total.r, total.u),
    byNature,
    resultCents: 0,
  }
}

const FUNDS: DedicatedFund[] = [
  fund("Camp d'été", [{ nature: '194', ...amounts(50_000, 100_000, 30_000) }]),
  fund('Dons Noël', [{ nature: '196', ...amounts(0, 20_000, 0) }]),
  fund('Mixte', [
    { nature: '194', ...amounts(10_000, 0, 10_000) },
    { nature: '195', ...amounts(0, 5_000, 0) },
  ]),
  fund('Sans mouvement', []),
]
const UNTAGGED: NatureAmounts[] = [{ nature: '194', ...amounts(1_000, 0, 0) }]

const BASE_ACCOUNTS: AccountYear[] = [{ code: '512000', label: 'Banque', openingCents: 100_000, debitCents: 0, creditCents: 0 }]
const acc = (code: string, debitCents: number, creditCents: number): AccountYear => ({ code, label: code, openingCents: 0, debitCents, creditCents })
const VOLUNTEER_ACCOUNTS = [acc('870000', 0, 50_000), acc('875000', 0, 300_000), acc('864000', 350_000, 0)]

function data(patch: Partial<AnnexeData> = {}): AnnexeData {
  return {
    company: { name: 'Association Lumen', siren: '111111111', totalShares: null, nominalCents: null, shareCapitalCents: null, corporateTaxRegime: 'normal' },
    legalType: 'ASSOCIATION',
    fiscalYear: { id: 'fy', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', isClosed: true },
    size: { category: 'small', confirmed: true },
    groupMember: false,
    approvalEmployees: 2,
    accounts: BASE_ACCOUNTS,
    resultCents: 0,
    fixedAssets,
    register: [],
    methods: [],
    changes: [],
    participations: { rows: [], unattributedCents: 0 },
    ...patch,
  }
}

const withFunds = (inactive = { closingCents: 0, names: [] as string[] }): Partial<AnnexeData> => ({ dedicatedFunds: { funds: FUNDS, untagged: UNTAGGED, inactive } })
const withVolunteer = (): Partial<AnnexeData> => ({ accounts: [...BASE_ACCOUNTS, ...VOLUNTEER_ACCOUNTS], volunteerContributions: buildVolunteerContributions(VOLUNTEER_ACCOUNTS) })

const answered = (patch: Partial<AnnexeDetails> = {}): AnnexeDetails =>
  AnnexeDetailsSchema.parse({
    derogations: { none: true },
    postClosingEvents: { none: true },
    relatedParties: { none: true },
    commitments: { none: true },
    directorAdvances: { none: true },
    taxCredits: { none: true },
    ...patch,
  })

/** eur() writes a non-breaking space before the euro sign; the expectations below use a plain one. */
const plain = (s: string) => s.replace(/\u00a0/g, ' ')
const plainRows = (rows: string[][]) => rows.map((r) => r.map(plain))
const textsOf = (blocks: Block[]) => blocks.flatMap((b) => (b.kind === 'paragraph' || b.kind === 'note' ? [plain(b.text)] : []))

const noteOf = (annexe: ReturnType<typeof buildAnnexe>, id: string) => annexe.notes.find((n) => n.id === id)
const tableOf = (blocks: Block[], after: string) => {
  const i = blocks.findIndex((b) => b.kind === 'heading' && b.text === after)
  const table = blocks[i + 1]
  if (i < 0 || table?.kind !== 'table') throw new Error(`no table after "${after}"`)
  return table
}

describe('note "Fonds dédiés" (ANC 2018-06 art. 431-6)', () => {
  const annexe = buildAnnexe(data(withFunds()), answered())
  const note = noteOf(annexe, 'dedicated-funds')!

  it('is added after the existing notes, with its title and source', () => {
    expect(note.title).toBe('Fonds dédiés')
    expect(note.source).toBe('ANC 2018-06 art. 431-6')
    expect(annexe.notes[annexe.notes.length - 1].id).toBe('dedicated-funds')
  })

  it('holds the table "Variation des fonds dédiés issus de" with its five columns, amounts right aligned', () => {
    const table = tableOf(note.blocks, 'Variation des fonds dédiés issus de')
    expect(table.columns).toEqual(['Origine des fonds', "À l'ouverture", 'Reports', 'Utilisations', 'À la clôture'])
    expect(table.numeric).toEqual([1, 2, 3, 4])
  })

  it('prints the three groups in order, each followed by its funds (dont <name>, dont sans étiquette), then Total', () => {
    const table = tableOf(note.blocks, 'Variation des fonds dédiés issus de')
    expect(table.rows.map((r) => r[0])).toEqual([
      "Subventions d'exploitation",
      "dont Camp d'été",
      'dont Mixte',
      'dont sans étiquette',
      "Contributions financières d'autres organismes",
      'dont Mixte',
      'Ressources liées à la générosité du public',
      'dont Dons Noël',
      'Total',
    ])
  })

  it('sums the funds of a group in its row, and the groups in Total', () => {
    const rows = plainRows(tableOf(note.blocks, 'Variation des fonds dédiés issus de').rows)
    // 194: opening 50 000 + 10 000 + 1 000, reports 100 000, utilisations 30 000 + 10 000, closing 120 000 + 0 + 1 000
    expect(rows[0]).toEqual(["Subventions d'exploitation", '610,00 €', '1 000,00 €', '400,00 €', '1 210,00 €'])
    expect(rows[1]).toEqual(["dont Camp d'été", '500,00 €', '1 000,00 €', '300,00 €', '1 200,00 €'])
    expect(rows[3]).toEqual(['dont sans étiquette', '10,00 €', '0,00 €', '0,00 €', '10,00 €'])
    expect(rows[4]).toEqual(["Contributions financières d'autres organismes", '0,00 €', '50,00 €', '0,00 €', '50,00 €'])
    expect(rows[8]).toEqual(['Total', '610,00 €', '1 250,00 €', '400,00 €', '1 460,00 €'])
  })

  it('does not print a fund whose amounts are all zero, and prints a group at zero', () => {
    const labels = tableOf(note.blocks, 'Variation des fonds dédiés issus de').rows.map((r) => r[0])
    expect(labels).not.toContain('dont Sans mouvement')
    const onlyOne = buildAnnexe(data({ dedicatedFunds: { funds: [FUNDS[0]], untagged: [], inactive: { closingCents: 0, names: [] } } }), answered())
    const rows = plainRows(tableOf(noteOf(onlyOne, 'dedicated-funds')!.blocks, 'Variation des fonds dédiés issus de').rows)
    expect(rows.find((r) => r[0] === 'Ressources liées à la générosité du public')).toEqual(['Ressources liées à la générosité du public', '0,00 €', '0,00 €', '0,00 €', '0,00 €'])
  })

  it('keeps a tag named Total or Sans étiquette distinct from the total and the untagged rows (dont prefix)', () => {
    const tricky = buildAnnexe(data({ dedicatedFunds: { funds: [fund('Total', [{ nature: '194', ...amounts(0, 100, 0) }])], untagged: [], inactive: { closingCents: 0, names: [] } } }), answered())
    const labels = tableOf(noteOf(tricky, 'dedicated-funds')!.blocks, 'Variation des fonds dédiés issus de').rows.map((r) => r[0])
    expect(labels).toContain('dont Total')
    expect(labels.filter((l) => l === 'Total')).toHaveLength(1)
  })

  it('shows transfers and refunds at 0,00 € with the sentence on what Kledg does not track', () => {
    const texts = textsOf(note.blocks)
    expect(texts).toContain('Dont remboursements aux financeurs : 0,00 €. Transferts entre fonds : 0,00 €.')
    expect(texts).toContain('Kledg ne suit pas les transferts entre fonds ni les remboursements aux financeurs.')
  })

  it('states the funds without expense over the last two years with their closing amount and names', () => {
    const inactive = buildAnnexe(data(withFunds({ closingCents: 12_000, names: ['Dons Noël', 'Mixte'] })), answered())
    const texts = textsOf(noteOf(inactive, 'dedicated-funds')!.blocks)
    expect(texts).toContain('Dont fonds dédiés correspondant à des projets sans dépense au cours des deux derniers exercices : 120,00 €.')
    expect(texts).toContain('Fonds concernés : Dons Noël, Mixte.')
  })

  it('names no fund when none is without expense', () => {
    const texts = textsOf(note.blocks)
    expect(texts).toContain('Dont fonds dédiés correspondant à des projets sans dépense au cours des deux derniers exercices : 0,00 €.')
    expect(texts.some((t) => t.startsWith('Fonds concernés'))).toBe(false)
  })

  it('is left out when the association has no fund balance nor movement', () => {
    const empty = buildAnnexe(data({ dedicatedFunds: { funds: [FUNDS[3]], untagged: [], inactive: { closingCents: 0, names: [] } } }), answered())
    expect(noteOf(empty, 'dedicated-funds')).toBeUndefined()
  })
})

describe('note "Contributions volontaires en nature" (ANC 2018-06 art. 211-3, 431-10)', () => {
  it('holds the amounts by category and by destination with both totals, zero rows left out, and the method text', () => {
    const annexe = buildAnnexe(data(withVolunteer()), answered({ volunteerContributionMethods: METHOD_TEXT }))
    const note = noteOf(annexe, 'volunteer-contributions')!
    expect(note.title).toBe('Contributions volontaires en nature')
    expect(note.source).toBe('ANC 2018-06 art. 211-3, 431-10')
    const byCategory = tableOf(note.blocks, 'Par catégorie')
    expect(byCategory.columns).toEqual(['Libellé', 'Montant'])
    expect(plainRows(byCategory.rows)).toEqual([['Dons en nature', '500,00 €'], ['Bénévolat', '3 000,00 €'], ['Total', '3 500,00 €']])
    expect(plainRows(tableOf(note.blocks, 'Par destination').rows)).toEqual([['Personnel bénévole', '3 500,00 €'], ['Total', '3 500,00 €']])
    const i = note.blocks.findIndex((b) => b.kind === 'heading' && b.text === 'Modalités de recensement, de quantification et de valorisation')
    expect(note.blocks[i + 1]).toEqual({ kind: 'paragraph', text: METHOD_TEXT })
  })

  it('asks the method text as a missing item and shows "À compléter" until it is answered', () => {
    const annexe = buildAnnexe(data(withVolunteer()), answered())
    expect(annexe.missing.map((m) => ({ ...m, label: plain(m.label) }))).toContainEqual({
      id: METHOD_ITEM,
      label: 'Contributions volontaires en nature : modalités de recensement, de quantification et de valorisation',
      source: 'ANC 2018-06 art. 431-10',
    })
    const blocks = noteOf(annexe, 'volunteer-contributions')!.blocks
    expect(blocks[blocks.length - 1]).toEqual({ kind: 'paragraph', text: 'À compléter' })
    const done = buildAnnexe(data(withVolunteer()), answered({ volunteerContributionMethods: METHOD_TEXT }))
    expect(done.missing.map((m) => m.id)).not.toContain(METHOD_ITEM)
  })

  it('counts a text of spaces as unanswered', () => {
    const details = AnnexeDetailsSchema.parse({ volunteerContributionMethods: '   ' })
    expect(details.volunteerContributionMethods).toBeNull()
    expect(buildAnnexe(data(withVolunteer()), details).missing.map((m) => m.id)).toContain(METHOD_ITEM)
  })

  it('warns, on screen only, of an 86 or 87 account with no row of its own', () => {
    const accounts = [...VOLUNTEER_ACCOUNTS, acc('865100', 100_000, 0)]
    const annexe = buildAnnexe(data({ accounts: [...BASE_ACCOUNTS, ...accounts], volunteerContributions: buildVolunteerContributions(accounts) }), answered({ volunteerContributionMethods: METHOD_TEXT }))
    expect(annexe.warnings.map(plain)).toContain('Contributions volontaires en nature : compte 865100 sans ligne dans ce bloc, son solde est compté dans le total.')
    const md = renderMarkdown(annexeDocument(annexe, { name: 'Association Lumen', siren: '111111111' }, { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' }))
    expect(md).not.toContain('sans ligne dans ce bloc')
  })

  it('is left out when no 86 or 87 account has an amount', () => {
    const annexe = buildAnnexe(data({ volunteerContributions: buildVolunteerContributions(BASE_ACCOUNTS) }), answered())
    expect(noteOf(annexe, 'volunteer-contributions')).toBeUndefined()
    expect(annexe.missing.map((m) => m.id)).not.toContain(METHOD_ITEM)
  })
})

describe('what stays as it was', () => {
  const details = answered()

  it('an association with neither funds nor 86 / 87 amounts keeps exactly its annexe', () => {
    const before = buildAnnexe(data({ legalType: null }), details)
    const after = buildAnnexe(data({ dedicatedFunds: { funds: [], untagged: [], inactive: { closingCents: 0, names: [] } }, volunteerContributions: null }), details)
    expect(after).toEqual({ ...before })
  })

  it('a company gets neither note nor missing item, whatever the data holds', () => {
    const annexe = buildAnnexe(data({ ...withFunds(), ...withVolunteer(), legalType: 'SAS' }), details)
    expect(annexe.notes.map((n) => n.id)).not.toContain('dedicated-funds')
    expect(annexe.notes.map((n) => n.id)).not.toContain('volunteer-contributions')
    expect(annexe.missing.map((m) => m.id)).not.toContain(METHOD_ITEM)
  })

  it('a micro list gets the notes too, after its information note and unnumbered', () => {
    const annexe = buildAnnexe(data({ ...withFunds(), ...withVolunteer(), size: { category: 'micro', confirmed: true } }), answered({ volunteerContributionMethods: METHOD_TEXT }))
    expect(annexe.notes.map((n) => n.id)).toEqual(['micro', 'dedicated-funds', 'volunteer-contributions'])
    const md = renderMarkdown(annexeDocument(annexe, { name: 'Association Lumen', siren: '111111111' }, { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' }))
    expect(md).toContain('## Fonds dédiés')
  })
})

describe('exports', () => {
  it('carry both notes, numbered, each with its source line', () => {
    const annexe = buildAnnexe(data({ ...withFunds(), ...withVolunteer() }), answered({ volunteerContributionMethods: METHOD_TEXT }))
    const document = annexeDocument(annexe, { name: 'Association Lumen', siren: '111111111' }, { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' })
    const md = plain(renderMarkdown(document))
    const funds = annexe.notes.findIndex((n) => n.id === 'dedicated-funds') + 1
    const volunteer = annexe.notes.findIndex((n) => n.id === 'volunteer-contributions') + 1
    expect(md).toContain(`${funds}. Fonds dédiés`)
    expect(md).toContain('Source : ANC 2018-06 art. 431-6.')
    expect(md).toContain(`${volunteer}. Contributions volontaires en nature`)
    expect(md).toContain('Source : ANC 2018-06 art. 211-3, 431-10.')
    expect(md).toContain(METHOD_TEXT)
    expect(md).not.toContain('À compléter')
  })
})

it('the stored answers start without a method text', () => {
  expect(emptyAnnexeDetails().volunteerContributionMethods).toBeNull()
})

const STATEMENT_ID = 'foreign-resources'
const STATEMENT_ITEM = 'foreignResourcesNone'
const STATEMENT_TITLE = "État séparé des avantages et des ressources provenant de l'étranger"
const DRAFT_WARNING = (n: number) => `Ressources de l'étranger rattachées à une écriture en brouillon\u00a0: ${n}. L'état séparé ne les compte pas tant que l'écriture n'est pas validée.`

const validated = { id: 'e', number: '12', status: 'validated' as const, reversed: false }
const draft = { ...validated, status: 'draft' as const }
const reversed = { ...validated, reversed: true }

const resource = (id: string, patch: Partial<StatementResource> = {}): StatementResource => ({
  id,
  fiscalYearId: 'fy',
  country: 'CH',
  contributorKind: 'natural_person',
  nature: 'cash_gift',
  channel: 'direct',
  paymentMethod: 'transfer',
  date: '2026-06-02',
  periodEnd: null,
  amountCents: 5_000,
  entry: validated,
  ...patch,
})

const withStatement = (...resources: StatementResource[]): Partial<AnnexeData> => ({ foreignResources: buildStatement(resources) })

const statementOf = (annexe: ReturnType<typeof buildAnnexe>) => noteOf(annexe, STATEMENT_ID)!
const statementRows = (annexe: ReturnType<typeof buildAnnexe>) => {
  const table = statementOf(annexe).blocks[0]
  if (table.kind !== 'table') throw new Error('no table in the statement')
  return plainRows(table.rows)
}
const exported = (annexe: ReturnType<typeof buildAnnexe>) =>
  renderMarkdown(annexeDocument(annexe, { name: 'Association Lumen', siren: '111111111' }, { year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' }))

describe('note "État séparé des avantages et des ressources provenant de l\'étranger" (ANC 2018-06 art. 434-1 to 434-3)', () => {
  const resources = [
    resource('ch-period', { contributorKind: 'legal_person', nature: 'kind_services', channel: 'indirect', paymentMethod: null, date: '2026-07-01', periodEnd: '2026-12-31', amountCents: 30_000, entry: null }),
    resource('us', { country: 'US', contributorKind: 'public_body', nature: 'cash_loan', paymentMethod: 'cheque', date: '2026-02-10', amountCents: 100_000 }),
    resource('ch-june'),
  ]

  it('is the last note, with its title, source and the seven columns of the model', () => {
    const annexe = buildAnnexe(data({ ...withFunds(), ...withVolunteer(), ...withStatement(...resources) }), answered({ volunteerContributionMethods: METHOD_TEXT }))
    const note = annexe.notes[annexe.notes.length - 1]
    expect(note).toMatchObject({ id: STATEMENT_ID, title: STATEMENT_TITLE, source: 'ANC 2018-06 art. 434-1 à 434-3' })
    expect(note.blocks).toEqual([
      expect.objectContaining({
        kind: 'table',
        columns: ['État du contributeur', 'Date', 'Personnalité juridique', 'Nature', 'Caractère direct ou indirect', 'Mode de paiement', 'Montant ou valorisation'],
        numeric: [6],
      }),
    ])
  })

  it('groups the rows by State in date order, with a total row per State and no overall total', () => {
    const annexe = buildAnnexe(data(withStatement(...resources)), answered())
    expect(statementRows(annexe)).toEqual([
      ['États-Unis', '10/02/2026', 'État ou autre collectivité publique', 'Prêt', 'Direct', 'Chèque', '1 000,00 €'],
      ['Total États-Unis', '', '', '', '', '', '1 000,00 €'],
      ['Suisse', '02/06/2026', 'Personne physique', 'Don', 'Direct', 'Virement bancaire', '50,00 €'],
      ['Suisse', 'Du 01/07/2026 au 31/12/2026', 'Autre personne morale', 'Fourniture gratuite de services', 'Indirect', '', '300,00 €'],
      ['Total Suisse', '', '', '', '', '', '350,00 €'],
    ])
    expect(annexe.missing.map((m) => m.id)).not.toContain(STATEMENT_ITEM)
  })

  it('prints neither the records on a draft or reversed entry nor a State that has only those', () => {
    const annexe = buildAnnexe(
      data(withStatement(resource('counted'), resource('draft', { amountCents: 700, entry: draft }), resource('be', { country: 'BE', entry: draft }), resource('us', { country: 'US', entry: reversed }))),
      answered(),
    )
    expect(statementRows(annexe)).toEqual([
      ['Suisse', '02/06/2026', 'Personne physique', 'Don', 'Direct', 'Virement bancaire', '50,00 €'],
      ['Total Suisse', '', '', '', '', '', '50,00 €'],
    ])
  })

  it('warns with the number of records on a draft entry, reversed ones not counted', () => {
    const one = buildAnnexe(data(withStatement(resource('a'), resource('b', { entry: draft }), resource('c', { entry: reversed }))), answered())
    expect(one.warnings).toContain(DRAFT_WARNING(1))
    const two = buildAnnexe(data(withStatement(resource('a', { entry: draft }), resource('b', { entry: draft }), resource('c', { entry: reversed }))), answered())
    expect(two.warnings).toContain(DRAFT_WARNING(2))
    const none = buildAnnexe(data(withStatement(resource('a'), resource('c', { entry: reversed }))), answered())
    expect(none.warnings.filter((w) => w.includes('brouillon'))).toEqual([])
    expect(exported(two)).not.toContain('brouillon')
  })

  it('reads "À compléter" and lists the item as missing without counted record nor answer', () => {
    for (const records of [[], [resource('a', { entry: draft })], [resource('a', { entry: reversed })]]) {
      const annexe = buildAnnexe(data(withStatement(...records)), answered())
      expect(statementOf(annexe).blocks).toEqual([{ kind: 'paragraph', text: 'À compléter' }])
      expect(annexe.missing).toContainEqual({
        id: STATEMENT_ITEM,
        label: "Avantages et ressources provenant de l'étranger, ou «\u00a0Néant\u00a0»",
        source: 'ANC 2018-06 art. 434-1',
      })
    }
  })

  it('reads "Néant" once the treasurer has checked it, and keeps the draft warning', () => {
    const annexe = buildAnnexe(data(withStatement(resource('a', { entry: draft }))), answered({ foreignResourcesNone: true }))
    expect(statementOf(annexe).blocks).toEqual([{ kind: 'paragraph', text: 'Néant' }])
    expect(annexe.missing.map((m) => m.id)).not.toContain(STATEMENT_ITEM)
    expect(annexe.warnings).toContain(DRAFT_WARNING(1))
  })

  it('prints a counted record even when "Néant" is stored', () => {
    const annexe = buildAnnexe(data(withStatement(resource('a'))), answered({ foreignResourcesNone: true }))
    expect(statementRows(annexe)[0][0]).toBe('Suisse')
    expect(textsOf(statementOf(annexe).blocks)).not.toContain('Néant')
  })

  it('is there for every size category, micro-entreprise included, and in the Markdown', () => {
    for (const category of ['micro', 'small', 'medium', 'large'] as const) {
      const annexe = buildAnnexe(data({ ...withStatement(resource('a')), size: { category, confirmed: true } }), answered())
      expect(annexe.notes[annexe.notes.length - 1].id).toBe(STATEMENT_ID)
      expect(exported(annexe)).toContain(STATEMENT_TITLE)
      expect(plain(exported(annexe))).toContain('| Total Suisse |')
    }
  })

  it('writes the longest nature, a period and a long State name in full in the Markdown', () => {
    const annexe = buildAnnexe(data(withStatement(resource('a', { country: 'VC', nature: 'kind_goods', paymentMethod: null, date: '2026-01-01', periodEnd: '2026-12-31' }))), answered())
    // The State name is the CLDR one, which the ICU version of the runtime spells
    expect(countryName('VC')).toMatch(/^Saint-Vincent-et-les.Grenadines$/)
    expect(plain(exported(annexe))).toContain(
      `| ${countryName('VC')} | Du 01/01/2026 au 31/12/2026 | Personne physique | Don, libéralité ou mise à disposition de biens mobiliers | Direct |  | 50,00 € |`,
    )
  })

  it('is absent without a worship regime, and for a company', () => {
    const without = buildAnnexe(data({ foreignResources: null }), answered())
    expect(noteOf(without, STATEMENT_ID)).toBeUndefined()
    expect(without.missing.map((m) => m.id)).not.toContain(STATEMENT_ITEM)
    expect(without).toEqual(buildAnnexe(data(), answered({ foreignResourcesNone: true })))
    const company = buildAnnexe(data({ ...withStatement(resource('a', { entry: draft })), legalType: 'SAS' }), answered())
    expect(noteOf(company, STATEMENT_ID)).toBeUndefined()
    expect(company.missing.map((m) => m.id)).not.toContain(STATEMENT_ITEM)
    expect(company.warnings.filter((w) => w.includes('brouillon'))).toEqual([])
  })
})

it('the stored answers start without "Néant" for the foreign resources', () => {
  expect(emptyAnnexeDetails().foreignResourcesNone).toBe(false)
})
