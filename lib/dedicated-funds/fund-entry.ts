/**
 * The draft entry of a report or a utilisation of a dedicated fund, on plain
 * values: the dialog of the page shows it and the service books it.
 *
 * - report (ANC 2018-06 art. 132-1): debit 689x, credit 19x;
 * - utilisation (art. 132-3): debit 19x, credit 789x;
 * - accounts and wording: art. 320-2 (anc-2018-06-overrides.ts, never reworded).
 *
 * The 689x or 789x line is the one tagged to the fund, 100 %: it is a class 6
 * or 7 line, which the analytic axis can tag.
 */

import { ANC_2018_06_ACCOUNTS } from '@/lib/accounting/anc-2018-06-overrides'
import { natureInfo, type FundNature } from './natures'
import type { ClosureKind } from './proposal'

export interface FundEntryLine {
  code: string
  label: string
  debitCents: number
  creditCents: number
  /** The line that goes to the fund's tag. */
  tagged: boolean
}

export function fundEntryDescription(kind: ClosureKind, tagName: string): string {
  return `${kind === 'report' ? 'Report en fonds dédiés' : 'Utilisation de fonds dédiés'}\u00a0: ${tagName}`
}

const labelOf = (code: string): string => ANC_2018_06_ACCOUNTS.find((a) => a.code === code)?.label ?? code

export function fundEntryLines(kind: ClosureKind, nature: FundNature, amountCents: number): FundEntryLine[] {
  const info = natureInfo(nature)
  const fund = { code: info.fundAccount, label: labelOf(info.fundAccount), tagged: false }
  if (kind === 'report') {
    return [
      { code: info.reportAccount, label: labelOf(info.reportAccount), debitCents: amountCents, creditCents: 0, tagged: true },
      { ...fund, debitCents: 0, creditCents: amountCents },
    ]
  }
  return [
    { ...fund, debitCents: amountCents, creditCents: 0 },
    { code: info.utilisationAccount, label: labelOf(info.utilisationAccount), debitCents: 0, creditCents: amountCents, tagged: true },
  ]
}
