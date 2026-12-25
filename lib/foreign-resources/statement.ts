/**
 * The statement of the resources received from abroad in a year: the only
 * place that groups, orders, totals and decides what counts. The page and the
 * annexe both read it.
 *
 * Grouped by State, rows in date order, a total per State (décret n° 2021-1812
 * art. 3 and 4; règlement ANC 2018-06 art. 434-3). A resource counts when it
 * has no accounting entry (an advantage in kind not booked is still declared,
 * IR3 under art. 434-1) or when its entry is validated and not reversed.
 *
 * Pure: no database access.
 */

import { sumCents } from '@/lib/utils/money'
import { countryName } from './countries'
import type { Channel, ContributorKind, Nature, PaymentMethod } from './kinds'

export interface StatementResource {
  id: string
  fiscalYearId: string
  country: string
  contributorKind: ContributorKind
  nature: Nature
  channel: Channel
  paymentMethod: PaymentMethod | null
  /** Calendar days, yyyy-mm-dd. */
  date: string
  periodEnd: string | null
  amountCents: number
  entry: { id: string; number: string; status: 'draft' | 'validated'; reversed: boolean } | null
}

/** Why a resource is left out of the totals: null when it counts. */
export type CountedReason = 'draft' | 'reversed' | null

export type CountedResource = StatementResource & { countedReason: CountedReason }

export interface CountryGroup {
  country: string
  countryName: string
  resources: CountedResource[]
  /** Counted resources only. */
  totalCents: number
}

export interface ForeignResourceStatement {
  /** In date order. */
  resources: CountedResource[]
  /** Sorted by French country name, rows in date order. */
  groups: CountryGroup[]
  totalCents: number
}

function countedReasonOf(entry: StatementResource['entry']): CountedReason {
  if (entry === null) return null
  if (entry.status === 'draft') return 'draft'
  return entry.reversed ? 'reversed' : null
}

const countedTotal = (resources: readonly CountedResource[]): number =>
  Number(sumCents(resources.filter((r) => r.countedReason === null).map((r) => r.amountCents)))

/** Rows of the same day keep the order they are given in (the order of entry). */
export function buildStatement(resources: readonly StatementResource[]): ForeignResourceStatement {
  const rows = resources
    .map((r) => ({ ...r, countedReason: countedReasonOf(r.entry) }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const groups = [...Map.groupBy(rows, (r) => r.country)]
    .map(([country, inCountry]) => ({ country, countryName: countryName(country), resources: inCountry, totalCents: countedTotal(inCountry) }))
    .sort((a, b) => a.countryName.localeCompare(b.countryName, 'fr'))
  return { resources: rows, groups, totalCents: countedTotal(rows) }
}
