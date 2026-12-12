/**
 * The N-1 column of the statement PDFs of an association (règlement ANC
 * 2018-06, art. 421-1 and 422-1): which fiscal year is the previous one, and
 * the previous year's amount of each line, matched by line id as the balance
 * sheet comparison does.
 */

import { prisma } from '@/lib/prisma'
import type { DraftPreviewOption } from '@/lib/reports/draft-preview'

/** Options of the statement PDFs: the preview with drafts, and the N-1 of an association (the fiscal year before this one when absent). */
export interface StatementPdfOptions extends DraftPreviewOption {
  previousFiscalYearId?: string
}

/**
 * Id of the fiscal year that ended before this one started, the latest of
 * them; null for the first fiscal year of the company.
 */
export async function findPreviousFiscalYearId(
  companyId: string,
  fiscalYear: { startDate: Date },
): Promise<string | null> {
  const previous = await prisma.fiscalYear.findFirst({
    where: { companyId, endDate: { lt: fiscalYear.startDate } },
    orderBy: { endDate: 'desc' },
    select: { id: true },
  })
  return previous?.id ?? null
}

/** Amount of every line of a statement tree, by line id. */
export function amountsByLineId<L extends { id: string; children?: L[] }>(
  lines: L[],
  amountOf: (line: L) => number,
  into = new Map<string, number>(),
): Map<string, number> {
  for (const line of lines) {
    into.set(line.id, amountOf(line))
    if (line.children) amountsByLineId(line.children, amountOf, into)
  }
  return into
}
