/**
 * The notes an association adds to its annexe (pure module, amounts in
 * cents), after the notes of its size category (règlement ANC 2018-06):
 * - "Fonds dédiés": the table of the variation of the dedicated funds by
 *   origin and project (art. 431-6). Transfers between funds (art. 132-4) and
 *   refunds to funders are not tracked by Kledg: shown at 0, with that limit
 *   written in the note;
 * - "Contributions volontaires en nature": the amounts by category and by
 *   destination (art. 211-3) and the methods of counting, quantifying and
 *   valuing them (art. 431-10, art. 211-4 IR3), asked from the treasurer;
 * - "État séparé des avantages et des ressources provenant de l'étranger",
 *   for an association with a worship regime (loi du 9 décembre 1905 art. 21,
 *   loi du 2 janvier 1907 art. 4 and 4-1, art. 434-1): the table of art. 434-3,
 *   from the statement of lib/foreign-resources, never computed again here.
 *
 * A note with nothing to show is left out (art. 410-2, PCG art. 811-6): an
 * association without funds and without 86 / 87 amount keeps its annexe, and
 * a company never gets them. The statement is the exception: with a worship
 * regime it is always there, "Néant" only once the treasurer says so.
 */

import { eur, type Block } from '@/lib/approval/documents/model'
import { CHANNEL_LABELS, CONTRIBUTOR_KIND_LABELS, NATURE_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/foreign-resources/kinds'
import type { CountedResource, ForeignResourceStatement } from '@/lib/foreign-resources/statement'
import type { DedicatedFund, FundAmounts, NatureAmounts } from '@/lib/dedicated-funds/compute'
import type { InactiveFunds } from '@/lib/dedicated-funds/inactive-funds'
import { FUND_NATURES } from '@/lib/dedicated-funds/natures'
import type { VolunteerContributionSide, VolunteerContributionsBlock } from '@/lib/reports/statements/volunteer-contributions'
import { formatIsoDateFr } from '@/lib/utils/date'
import type { AnnexeNote } from './build-annexe'
import type { AnnexeDetails } from './schemas'

export interface AnnexeDedicatedFunds {
  funds: DedicatedFund[]
  /** The part of the 19x accounts no tag explains, per nature. */
  untagged: NatureAmounts[]
  inactive: InactiveFunds
}

export interface AssociationNotesInput {
  legalType?: string | null
  dedicatedFunds?: AnnexeDedicatedFunds | null
  volunteerContributions?: VolunteerContributionsBlock | null
  /** Read only with a worship regime (keepsForeignResources): null or absent, no statement. */
  foreignResources?: ForeignResourceStatement | null
}

export const VOLUNTEER_METHODS_ITEM = {
  id: 'volunteerContributionMethods',
  label: 'Contributions volontaires en nature : modalités de recensement, de quantification et de valorisation',
  source: 'ANC 2018-06 art. 431-10',
}

export const FOREIGN_RESOURCES_NOTE_ID = 'foreign-resources'

export const FOREIGN_RESOURCES_ITEM = {
  id: 'foreignResourcesNone',
  label: "Avantages et ressources provenant de l'étranger, ou «\u00a0Néant\u00a0»",
  source: 'ANC 2018-06 art. 434-1',
}

/** The question of the form, asked while no record counts. */
export const FOREIGN_RESOURCES_QUESTION = {
  title: "Avantages et ressources provenant de l'étranger",
  term: "Ressource de l'étranger",
  help: "Argent ou avantage en nature reçu, directement ou par un intermédiaire, d'un État étranger, d'une personne morale étrangère, d'un dispositif étranger comparable à une fiducie ou d'une personne physique qui a sa résidence fiscale hors de France.",
  label: "Néant\u00a0: l'association n'a rien reçu de l'étranger pendant cet exercice",
  hint: "ANC 2018-06 art. 434-1. Les ressources enregistrées dans Kledg apparaissent d'elles-mêmes dans l'état. Cochez «\u00a0Néant\u00a0» seulement s'il n'y en a aucune.",
}

/** The columns of the model (art. 434-3). */
const STATEMENT_COLUMNS = ['État du contributeur', 'Date', 'Personnalité juridique', 'Nature', 'Caractère direct ou indirect', 'Mode de paiement', 'Montant ou valorisation']

const table = (columns: string[], rows: string[][], numeric: number[]): Block => ({ kind: 'table', columns, rows, numeric })
const p = (text: string): Block => ({ kind: 'paragraph', text })
const isZero = (a: FundAmounts) => a.openingCents === 0 && a.reportsCents === 0 && a.utilisationsCents === 0 && a.closingCents === 0
const cells = (a: FundAmounts) => [eur(a.openingCents), eur(a.reportsCents), eur(a.utilisationsCents), eur(a.closingCents)]
const sumOf = (list: readonly FundAmounts[]): FundAmounts => ({
  openingCents: list.reduce((s, a) => s + a.openingCents, 0),
  reportsCents: list.reduce((s, a) => s + a.reportsCents, 0),
  utilisationsCents: list.reduce((s, a) => s + a.utilisationsCents, 0),
  closingCents: list.reduce((s, a) => s + a.closingCents, 0),
})

/** Art. 431-6: a row per origin (nature of the resource) followed by its funds, then the total; null when no fund has an amount. */
function dedicatedFundsNote({ funds, untagged, inactive }: AnnexeDedicatedFunds): AnnexeNote | null {
  const groups = FUND_NATURES.map((info) => {
    const lines = [
      // The `dont` prefix tells a fund row from a group row, and keeps a tag named "Total" from taking the total row's style
      ...funds.flatMap((f) => f.byNature.filter((n) => n.nature === info.fundAccount).map((n) => ({ label: `dont ${f.name}`, amounts: n as FundAmounts }))),
      ...untagged.filter((n) => n.nature === info.fundAccount).map((n) => ({ label: 'dont sans étiquette', amounts: n as FundAmounts })),
    ].filter((l) => !isZero(l.amounts))
    return { label: info.label, lines, amounts: sumOf(lines.map((l) => l.amounts)) }
  })
  if (groups.every((g) => g.lines.length === 0)) return null

  const rows = groups.flatMap((g) => [[g.label, ...cells(g.amounts)], ...g.lines.map((l) => [l.label, ...cells(l.amounts)])])
  rows.push(['Total', ...cells(sumOf(groups.map((g) => g.amounts)))])
  return {
    id: 'dedicated-funds',
    title: 'Fonds dédiés',
    source: 'ANC 2018-06 art. 431-6',
    blocks: [
      { kind: 'heading', text: 'Variation des fonds dédiés issus de' },
      table(['Origine des fonds', "À l'ouverture", 'Reports', 'Utilisations', 'À la clôture'], rows, [1, 2, 3, 4]),
      p(`Dont remboursements aux financeurs : ${eur(0)}. Transferts entre fonds : ${eur(0)}.`),
      { kind: 'note', text: 'Kledg ne suit pas les transferts entre fonds ni les remboursements aux financeurs.' },
      p(`Dont fonds dédiés correspondant à des projets sans dépense au cours des deux derniers exercices : ${eur(inactive.closingCents)}.`),
      ...(inactive.closingCents > 0 ? [p(`Fonds concernés : ${inactive.names.join(', ')}.`)] : []),
    ],
  }
}

/** One side of the income statement block: the rows with an amount, then the total (always printed). */
function sideTable(side: VolunteerContributionSide): Block {
  const rows = side.rows.filter((r) => r.amountCents !== 0).map((r) => [r.label, eur(r.amountCents)])
  return table(['Libellé', 'Montant'], [...rows, ['Total', eur(side.totalCents)]], [1])
}

/** The unlisted-account line of the income statement block, worded for the annexe. */
const warningOf = (w: string) => `Contributions volontaires en nature : ${w.charAt(0).toLowerCase()}${w.slice(1)}`

function statementRow(countryName: string, r: CountedResource): string[] {
  return [
    countryName,
    r.periodEnd ? `Du ${formatIsoDateFr(r.date)} au ${formatIsoDateFr(r.periodEnd)}` : formatIsoDateFr(r.date),
    CONTRIBUTOR_KIND_LABELS[r.contributorKind],
    NATURE_LABELS[r.nature],
    CHANNEL_LABELS[r.channel],
    r.paymentMethod ? PAYMENT_METHOD_LABELS[r.paymentMethod] : '',
    eur(r.amountCents),
  ]
}

/** Art. 434-3: the counted records by State, each State followed by its total, no overall total. */
function foreignResourcesNote(
  statement: ForeignResourceStatement,
  none: boolean,
  ask: (id: string, label: string, source: string) => void,
  warnings: string[],
): AnnexeNote {
  const drafts = statement.resources.filter((r) => r.countedReason === 'draft').length
  if (drafts > 0) {
    warnings.push(`Ressources de l'étranger rattachées à une écriture en brouillon\u00a0: ${drafts}. L'état séparé ne les compte pas tant que l'écriture n'est pas validée.`)
  }
  const rows = statement.groups.flatMap((g) => {
    const counted = g.resources.filter((r) => r.countedReason === null)
    if (counted.length === 0) return []
    return [...counted.map((r) => statementRow(g.countryName, r)), [`Total ${g.countryName}`, '', '', '', '', '', eur(g.totalCents)]]
  })
  if (rows.length === 0 && !none) ask(FOREIGN_RESOURCES_ITEM.id, FOREIGN_RESOURCES_ITEM.label, FOREIGN_RESOURCES_ITEM.source)
  return {
    id: FOREIGN_RESOURCES_NOTE_ID,
    title: "État séparé des avantages et des ressources provenant de l'étranger",
    source: 'ANC 2018-06 art. 434-1 à 434-3',
    blocks: [rows.length > 0 ? table(STATEMENT_COLUMNS, rows, [6]) : p(none ? 'Néant' : 'À compléter')],
  }
}

/** The question is asked while the statement has no table, "Néant" checked or not. */
export function asksForeignResourcesNone(notes: readonly AnnexeNote[]): boolean {
  return notes.some((n) => n.id === FOREIGN_RESOURCES_NOTE_ID && n.blocks.every((b) => b.kind !== 'table'))
}

export function associationNotes(
  data: AssociationNotesInput,
  details: AnnexeDetails,
  ask: (id: string, label: string, source: string) => void,
  warnings: string[],
): AnnexeNote[] {
  if (data.legalType !== 'ASSOCIATION') return []
  const notes: AnnexeNote[] = []
  const funds = data.dedicatedFunds ? dedicatedFundsNote(data.dedicatedFunds) : null
  if (funds) notes.push(funds)

  const block = data.volunteerContributions
  if (block) {
    const methods = details.volunteerContributionMethods
    if (methods === null) ask(VOLUNTEER_METHODS_ITEM.id, VOLUNTEER_METHODS_ITEM.label, VOLUNTEER_METHODS_ITEM.source)
    warnings.push(...block.warnings.map(warningOf))
    notes.push({
      id: 'volunteer-contributions',
      title: 'Contributions volontaires en nature',
      source: 'ANC 2018-06 art. 211-3, 431-10',
      blocks: [
        { kind: 'heading', text: 'Par catégorie' },
        sideTable(block.byCategory),
        { kind: 'heading', text: 'Par destination' },
        sideTable(block.byDestination),
        { kind: 'heading', text: 'Modalités de recensement, de quantification et de valorisation' },
        p(methods ?? 'À compléter'),
      ],
    })
  }
  if (data.foreignResources) notes.push(foreignResourcesNote(data.foreignResources, details.foreignResourcesNone, ask, warnings))
  return notes
}
