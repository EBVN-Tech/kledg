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

/**
 * The block of the year, or null when every 86 and 87 balance is zero
 * (art. 410-2: a block without amount is omitted).
 */
export function buildVolunteerContributions(accounts: AccountTotals[]): VolunteerContributionsBlock | null {
  const warnings: string[] = []
  const byCategory = buildSide(CATEGORY_SIDE, accounts, warnings)
  const byDestination = buildSide(DESTINATION_SIDE, accounts, warnings)

  const hasAmount = [CATEGORY_SIDE, DESTINATION_SIDE].some((side) =>
    accounts.some((a) => a.code.startsWith(side.classPrefix) && side.balanceOf(a) !== 0)
  )
  if (!hasAmount) return null

  return { byCategory, byDestination, warnings }
}
