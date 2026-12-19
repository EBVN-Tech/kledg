import type { TaggedSum } from './compute'
import type { FundNature } from './natures'

export interface ClosureInput {
  resultCents: number
  resourcesCents: Record<FundNature, number>
  openingCents: Record<FundNature, number>
  hasTaggedLines: boolean
}

export type ClosureProposal =
  | { kind: 'report' | 'utilisation'; nature: FundNature; amountCents: number; maxCents: number }
  | { kind: 'none'; reason: string | null }

export const SEVERAL_NATURES_REASON = ''
export const NO_RESOURCE_REASON = ''
export const NO_FUND_REASON = ''
export const ZERO_RESULT_REASON = ''

export function taggedResourcesByNature(_rows: TaggedSum[]): Record<FundNature, number> {
  return { '194': 0, '195': 0, '196': 0 }
}

export function proposeClosureEntry(_input: ClosureInput): ClosureProposal {
  return { kind: 'none', reason: null }
}

export function checkClosureAmount(_kind: 'report' | 'utilisation', _amountCents: number, _maxCents: number): string | null {
  return null
}
