/**
 * Dedicated funds with no expense over the last two years (ANC 2018-06 art.
 * 431-6: "dont fonds dédiés correspondant à des projets sans dépense au cours
 * des deux derniers exercices").
 *
 * A fund has an expense when its tag carries a class 6 line, 689x (the
 * reports in fund) excluded, in the fiscal year read or in the one before.
 * Same lines as the balances (get-dedicated-funds.service.ts): validated
 * entries, closing entries excluded. Read with reports:read, scoped by
 * company.
 */

import { prisma } from '@/lib/prisma'
import type { DedicatedFund } from './compute'
import { taggedSums } from './get-dedicated-funds.service'

export interface InactiveFunds {
  /** Closing balance of the funds without expense, in cents. */
  closingCents: number
  /** Their names, in the order of the funds. */
  names: string[]
}

/** The funds with a closing balance whose tag is not among the tags that carry an expense. */
export function fundsWithoutExpense(funds: readonly DedicatedFund[], chargedTagIds: ReadonlySet<string>): InactiveFunds {
  const inactive = funds.filter((f) => f.amounts.closingCents > 0 && !chargedTagIds.has(f.tagId))
  return { closingCents: inactive.reduce((s, f) => s + f.amounts.closingCents, 0), names: inactive.map((f) => f.name) }
}

/** Tags of the funds axis with a class 6 line other than 689x in the fiscal year or in the previous one. */
export async function loadChargedTagIds(companyId: string, fiscalYearId: string, axisId: string): Promise<Set<string>> {
  const current = await prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId }, select: { startDate: true } })
  const previous = current
    ? await prisma.fiscalYear.findFirst({ where: { companyId, startDate: { lt: current.startDate } }, orderBy: { startDate: 'desc' }, select: { id: true } })
    : null
  const years = [fiscalYearId, ...(previous ? [previous.id] : [])]
  const sums = (await Promise.all(years.map((id) => taggedSums(companyId, id, axisId)))).flat()
  return new Set(sums.filter((s) => s.code.startsWith('6') && !s.code.startsWith('689') && s.cents !== 0).map((s) => s.tagId))
}
