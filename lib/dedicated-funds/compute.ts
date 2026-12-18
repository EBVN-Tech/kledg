/**
 * Balance of each dedicated fund on plain values, no database (ANC 2018-06
 * art. 132-1 to 132-3, 320-2).
 *
 * A fund is a tag of the funds axis. Its lines are the tagged 689x (reports,
 * debit) and 789x (utilisations, credit) lines. With `cents` the tagged
 * debit minus credit of a line, a 689x line adds `cents` to the fund and a
 * 789x line adds `cents` too (a credit is negative), so:
 * - opening = the sum of those lines over the previous fiscal years;
 * - reports = the debit side of the year's 689x lines;
 * - utilisations = the credit side of its 789x lines, shown positive;
 * - closing = opening + reports - utilisations.
 *
 * The nature of a fund (194, 195 or 196) is read from those accounts, over
 * all years up to the one read. A tag whose lines use several natures is
 * `mixed`, with its amounts split by nature. The part of the 19x accounts no
 * tag explains is one "Sans étiquette" row per nature.
 */

import { FUND_NATURES, classifyFundAccount, type FundNature } from './natures'

export interface FundAmounts {
  openingCents: number
  reportsCents: number
  utilisationsCents: number
  closingCents: number
}

export interface NatureAmounts extends FundAmounts {
  nature: FundNature
}

export interface DedicatedFund {
  tagId: string
  name: string
  archived: boolean
  /** One nature, `mixed` when the lines use several, null before any 689x or 789x line. */
  nature: FundNature | 'mixed' | null
  amounts: FundAmounts
  /** Amounts per nature, in 194, 195, 196 order; empty without 689x or 789x line. */
  byNature: NatureAmounts[]
  /** Tagged class 7 minus tagged class 6 of the year, in cents. */
  resultCents: number
}

/** Debit minus credit, in cents, of the lines of a tag on the accounts starting with `code` (4 digits at most). */
export interface TaggedSum {
  tagId: string
  code: string
  cents: number
}

export interface LedgerFundTotals {
  /** 689x, debit minus credit of the year, by nature. */
  reports: Record<FundNature, number>
  /** 789x, credit minus debit of the year, by nature. */
  utilisations: Record<FundNature, number>
  /** 19x at the end of the year (opening entry included), credit minus debit, by nature. */
  funds: Record<FundNature, number>
}

export interface DedicatedFundsComputation {
  funds: DedicatedFund[]
  untagged: NatureAmounts[]
  totals: FundAmounts
}

const zero = (): FundAmounts => ({ openingCents: 0, reportsCents: 0, utilisationsCents: 0, closingCents: 0 })
const natureOrder = FUND_NATURES.map((n) => n.fundAccount)

function withClosing(a: Omit<FundAmounts, 'closingCents'>): FundAmounts {
  return { ...a, closingCents: a.openingCents + a.reportsCents - a.utilisationsCents }
}

const isZero = (a: FundAmounts) => a.openingCents === 0 && a.reportsCents === 0 && a.utilisationsCents === 0 && a.closingCents === 0

function add(into: FundAmounts, a: FundAmounts) {
  into.openingCents += a.openingCents
  into.reportsCents += a.reportsCents
  into.utilisationsCents += a.utilisationsCents
  into.closingCents += a.closingCents
}

export function buildDedicatedFunds(input: {
  tags: Array<{ id: string; name: string; archived: boolean }>
  /** Tagged sums of all the fiscal years before the one read. */
  previous: TaggedSum[]
  /** Tagged sums of the year read (every class 6 and 7 account, the 689x and 789x ones included). */
  year: TaggedSum[]
  ledger: LedgerFundTotals
}): DedicatedFundsComputation {
  const funds: DedicatedFund[] = []
  for (const tag of input.tags) {
    const natures = new Set<FundNature>()
    const opening = new Map<FundNature, number>()
    const reports = new Map<FundNature, number>()
    const utilisations = new Map<FundNature, number>()
    let result = 0
    for (const row of input.previous.filter((r) => r.tagId === tag.id)) {
      const account = classifyFundAccount(row.code)
      if (!account) continue
      natures.add(account.nature)
      opening.set(account.nature, (opening.get(account.nature) ?? 0) + row.cents)
    }
    for (const row of input.year.filter((r) => r.tagId === tag.id)) {
      if (row.code.startsWith('6') || row.code.startsWith('7')) result -= row.cents
      const account = classifyFundAccount(row.code)
      if (!account) continue
      natures.add(account.nature)
      if (account.kind === 'report') reports.set(account.nature, (reports.get(account.nature) ?? 0) + row.cents)
      else utilisations.set(account.nature, (utilisations.get(account.nature) ?? 0) - row.cents)
    }
    const byNature: NatureAmounts[] = natureOrder
      .filter((n) => natures.has(n))
      .map((nature) => ({
        nature,
        ...withClosing({ openingCents: opening.get(nature) ?? 0, reportsCents: reports.get(nature) ?? 0, utilisationsCents: utilisations.get(nature) ?? 0 }),
      }))
    const amounts = zero()
    for (const n of byNature) add(amounts, n)
    // An archived tag takes part in the list only while it still holds a fund
    if (tag.archived && isZero(amounts)) continue
    funds.push({
      tagId: tag.id,
      name: tag.name,
      archived: tag.archived,
      nature: byNature.length === 0 ? null : byNature.length === 1 ? byNature[0].nature : 'mixed',
      amounts,
      byNature,
      resultCents: result,
    })
  }
  funds.sort((a, b) => a.name.localeCompare(b.name, 'fr'))

  // What the tags do not explain: the books of 689x, 789x and 19x minus the tagged part, per nature
  const untagged: NatureAmounts[] = []
  for (const nature of natureOrder) {
    const tagged = zero()
    for (const f of funds) for (const n of f.byNature.filter((x) => x.nature === nature)) add(tagged, n)
    const closing = input.ledger.funds[nature] - tagged.closingCents
    const reportsCents = input.ledger.reports[nature] - tagged.reportsCents
    const utilisationsCents = input.ledger.utilisations[nature] - tagged.utilisationsCents
    const row: NatureAmounts = { nature, openingCents: closing - reportsCents + utilisationsCents, reportsCents, utilisationsCents, closingCents: closing }
    if (!isZero(row)) untagged.push(row)
  }

  const totals = zero()
  for (const f of funds) add(totals, f.amounts)
  for (const u of untagged) add(totals, u)
  return { funds, untagged, totals }
}
