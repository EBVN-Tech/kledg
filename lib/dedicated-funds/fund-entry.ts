import type { ClosureKind } from './proposal'
import type { FundNature } from './natures'

export interface FundEntryLine {
  code: string
  label: string
  debitCents: number
  creditCents: number
  tagged: boolean
}

export const fundEntryDescription = (_kind: ClosureKind, _tagName: string): string => ''

export function fundEntryLines(_kind: ClosureKind, _nature: FundNature, _amountCents: number): FundEntryLine[] {
  return []
}
