/**
 * Block "Contributions volontaires en nature" at the foot of an association's
 * income statement, built from the class 8 balances of the year.
 *
 * Source: règlement ANC 2018-06, art. 211-3 (class 8 at the foot of the income
 * statement, two columns with equal totals), art. 422-1 (rows of the block),
 * art. 410-2 (a block without amount is omitted), art. 320-2 (accounts).
 *
 * The block sits outside the editable layout: its rows are fixed here and the
 * layout engine keeps placing classes 6 and 7 only.
 */

import type { AccountTotals } from './allocation'

export interface VolunteerContributionRow {
  label: string
  /** Balance of the row's accounts, in cents (87: credit minus debit, 86: debit minus credit). */
  amountCents: number
}

export interface VolunteerContributionSide {
  rows: VolunteerContributionRow[]
  totalCents: number
}

export interface VolunteerContributionsBlock {
  /** Credited by category (accounts 87). */
  byCategory: VolunteerContributionSide
  /** Debited by destination (accounts 86). */
  byDestination: VolunteerContributionSide
  /** Accounts the block could not place on a row: the user must see them. */
  warnings: string[]
}

interface RowSpec {
  label: string
  prefix: string
}

/** Art. 422-1 rows, in display order, with the account (art. 320-2) each one reads. */
const CATEGORY_ROWS: RowSpec[] = [
  { label: 'Dons en nature', prefix: '870' },
  { label: 'Prestations en nature', prefix: '871' },
  { label: 'Bénévolat', prefix: '875' },
]

const DESTINATION_ROWS: RowSpec[] = [
  { label: 'Secours en nature', prefix: '860' },
  { label: 'Mises à disposition gratuite de biens', prefix: '861' },
  { label: 'Prestations en nature', prefix: '862' },
  { label: 'Personnel bénévole', prefix: '864' },
]

interface Side {
  /** Class prefix of the side: every account under it counts in its total. */
  classPrefix: '86' | '87'
  specs: RowSpec[]
  /** 87 is a credit balance, 86 a debit balance. */
  balanceOf: (account: AccountTotals) => number
}

const CATEGORY_SIDE: Side = {
  classPrefix: '87',
  specs: CATEGORY_ROWS,
  balanceOf: (a) => a.creditCents - a.debitCents,
}

const DESTINATION_SIDE: Side = {
  classPrefix: '86',
  specs: DESTINATION_ROWS,
  balanceOf: (a) => a.debitCents - a.creditCents,
}

function unlistedAccountWarning(code: string): string {
  return `Compte ${code} sans ligne dans ce bloc, son solde est compté dans le total.`
}

/** The listed row with the longest prefix of the account code, if any. */
function rowOf(specs: RowSpec[], code: string): RowSpec | undefined {
  return specs.filter((s) => code.startsWith(s.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0]
}

function buildSide(side: Side, accounts: AccountTotals[], warnings: string[]): VolunteerContributionSide {
  const amounts = new Map<string, number>(side.specs.map((s) => [s.prefix, 0]))
  let totalCents = 0

  for (const account of accounts) {
    if (!account.code.startsWith(side.classPrefix)) continue
    const balance = side.balanceOf(account)
    if (balance === 0) continue

    totalCents += balance
    const row = rowOf(side.specs, account.code)
    if (row) amounts.set(row.prefix, (amounts.get(row.prefix) ?? 0) + balance)
    else warnings.push(unlistedAccountWarning(account.code))
  }

  return {
    rows: side.specs.map((s) => ({ label: s.label, amountCents: amounts.get(s.prefix) ?? 0 })),
    totalCents,
  }
}

function buildBlock(accounts: AccountTotals[]): VolunteerContributionsBlock {
  const warnings: string[] = []
  const byCategory = buildSide(CATEGORY_SIDE, accounts, warnings)
  const byDestination = buildSide(DESTINATION_SIDE, accounts, warnings)
  return { byCategory, byDestination, warnings }
}

/**
 * The block of the year, or null when every 86 and 87 balance is zero
 * (art. 410-2: a block without amount is omitted).
 */
export function buildVolunteerContributions(accounts: AccountTotals[]): VolunteerContributionsBlock | null {
  const hasAmount = [CATEGORY_SIDE, DESTINATION_SIDE].some((side) =>
    accounts.some((a) => a.code.startsWith(side.classPrefix) && side.balanceOf(a) !== 0)
  )
  return hasAmount ? buildBlock(accounts) : null
}

/**
 * The block with every amount at zero: what a statement shows in a column
 * when the other column has a block and its own year has none.
 */
export function emptyVolunteerContributions(): VolunteerContributionsBlock {
  return buildBlock([])
}

export interface VolunteerContributionComparisonRow {
  label: string
  currentCents: number
  /** Null when the previous year is not available: the cell stays empty. */
  previousCents: number | null
  isTotal: boolean
}

export interface VolunteerContributionComparison {
  byCategory: VolunteerContributionComparisonRow[]
  byDestination: VolunteerContributionComparisonRow[]
  warnings: Array<{ year: 'N' | 'N-1'; message: string }>
}

function compareSide(
  current: VolunteerContributionSide,
  previous: VolunteerContributionSide | null | undefined
): VolunteerContributionComparisonRow[] {
  const previousOf = (label: string): number | null => {
    if (previous === undefined) return null
    return previous?.rows.find((r) => r.label === label)?.amountCents ?? 0
  }
  const rows = current.rows.map((r) => ({
    label: r.label,
    currentCents: r.amountCents,
    previousCents: previousOf(r.label),
    isTotal: false,
  }))
  const previousTotal = previous === undefined ? null : (previous?.totalCents ?? 0)
  return [...rows, { label: 'Total', currentCents: current.totalCents, previousCents: previousTotal, isTotal: true }]
}

/**
 * N and N-1 side by side, rows paired by side and label. `previous`: the block
 * of N-1, null when N-1 is loaded without a block (amounts at zero),
 * undefined when N-1 is not available (cells left empty). Null when there is
 * nothing to show: the block of N is null and N-1 has none (art. 410-2); an
 * unavailable N-1 does not count.
 */
export function compareVolunteerContributions(
  current: VolunteerContributionsBlock | null,
  previous: VolunteerContributionsBlock | null | undefined
): VolunteerContributionComparison | null {
  if (!current && !previous) return null
  const shownCurrent = current ?? emptyVolunteerContributions()
  return {
    byCategory: compareSide(shownCurrent.byCategory, previous && previous.byCategory),
    byDestination: compareSide(shownCurrent.byDestination, previous && previous.byDestination),
    warnings: [
      ...shownCurrent.warnings.map((message) => ({ year: 'N' as const, message })),
      ...(previous?.warnings ?? []).map((message) => ({ year: 'N-1' as const, message })),
    ],
  }
}
