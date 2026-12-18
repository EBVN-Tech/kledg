import type { AccountTotals } from './allocation'

export interface VolunteerContributionRow {
  label: string
  amountCents: number
}

export interface VolunteerContributionSide {
  rows: VolunteerContributionRow[]
  totalCents: number
}

export interface VolunteerContributionsBlock {
  byCategory: VolunteerContributionSide
  byDestination: VolunteerContributionSide
  warnings: string[]
}

export function buildVolunteerContributions(_accounts: AccountTotals[]): VolunteerContributionsBlock | null {
  return null
}
