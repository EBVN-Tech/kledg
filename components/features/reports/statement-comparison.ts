/**
 * What the statement pages of an association need beyond the company ones
 * (règlement ANC 2018-06): the N-1 year, the lines of the previous statement
 * matched by line id, the result words (art. 131-3: excédent, déficit) and
 * the sentences that name them. Pure: no React, no fetch.
 */

import { termsOf } from '@/lib/companies/vocabulary'
import { formatDisplayDate } from '@/components/shared'
import { formatStatementAmount } from './statement-table'

interface Year {
  id: string
  year: number
  startDate: string
  endDate: string
}

/** The fiscal year just before the selected one: the greatest `year` below it (years may skip), none for the first. */
export function previousFiscalYear<T extends Year>(years: T[], selectedId: string): T | null {
  const selected = years.find((fy) => fy.id === selectedId)
  if (!selected) return null
  return years.filter((fy) => fy.year < selected.year).sort((a, b) => b.year - a.year)[0] ?? null
}

/** The lines of a statement by id, sub-lines included, to match a line with its N-1 counterpart (same layout, same ids). */
export function indexLines<T extends { id: string; children?: T[] }>(lines: T[]): Map<string, T> {
  const index = new Map<string, T>()
  const visit = (line: T) => {
    index.set(line.id, line)
    line.children?.forEach(visit)
  }
  lines.forEach(visit)
  return index
}

const NBSP = ' '

/** "Exercice N : 2026 (du 01/01/2026 au 31/12/2026). Exercice N-1 : 2025 (...)." or the first-year sentence. */
export function periodsSentence(selected: Year, previous: Year | null): string {
  const period = (fy: Year) => `${fy.year} (du ${formatDisplayDate(fy.startDate)} au ${formatDisplayDate(fy.endDate)})`
  const n = `Exercice N${NBSP}: ${period(selected)}.`
  return previous
    ? `${n} Exercice N-1${NBSP}: ${period(previous)}.`
    : `${n} Exercice N-1${NBSP}: aucun exercice précédent, la colonne reste vide.`
}

/** « Excédent » or « Déficit » for a non-zero result, null at zero (the word carries the sign). */
export function resultWord(amount: number, legalType: string | null | undefined): string | null {
  const terms = termsOf(legalType)
  if (Math.abs(amount) < 0.005) return null
  return amount > 0 ? terms.profit : terms.loss
}

/**
 * The note under the passif: the result of the year, and the earlier result
 * still in account 12 that the result line includes. Amounts carry no sign:
 * the word does. Null when nothing is pending.
 */
export function pendingAllocationNotice(
  netResult: number,
  resultLineNet: number,
  legalType: string | null | undefined,
): string | null {
  const pending = Math.round((resultLineNet - netResult) * 100) / 100
  if (pending === 0) return null
  const terms = termsOf(legalType)
  const year = resultWord(netResult, legalType) ?? `${terms.profit} ou ${terms.loss.toLowerCase()}`
  const earlier = (pending > 0 ? terms.profit : terms.loss).toLowerCase()
  return (
    `${year} de l'exercice${NBSP}: ${formatStatementAmount(Math.abs(netResult))}, et ${earlier} antérieur de ` +
    `${formatStatementAmount(Math.abs(pending))} en instance d'affectation (compte 12), inclus sur la ligne.`
  )
}

const ASSOCIATION_RESULT_LABEL = /RESULTAT|EXCEDENT|DEFICIT/

/**
 * A row of the association income statement stands out as a total when it is a
 * total or an intermediate result: the ANC labels are upper case and written
 * without accents ("1. RESULTAT D'EXPLOITATION", "EXCEDENT OU DEFICIT").
 */
export function isAssociationTotalLabel(label: string): boolean {
  return ASSOCIATION_RESULT_LABEL.test(label) || label.toLowerCase().includes('total')
}
