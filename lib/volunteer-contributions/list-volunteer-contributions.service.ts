/**
 * What the Contributions en nature page reads in one call: whether the
 * company can have them at all (an association only), the fiscal years of
 * the selector, and for the year read the entries that touch accounts 86 or
 * 87 with the two class 8 totals. Read with entries:read.
 *
 * Totals count validated entries only, like the income statement and the
 * closing check (ANC 2018-06 art. 211-3: 86 is debit minus credit, 87 is
 * credit minus debit, the two must be equal). Drafts are listed and counted
 * apart so the treasurer sees what still has to be validated. The closing
 * journal is left out, as in every statement.
 */

import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { NotFoundError } from '@/lib/accounting/errors'
import { getActiveFiscalYear } from '@/lib/accounting/fiscal-year-utils'
import { GUARDED_FISCAL_YEAR_SELECT, isFiscalYearClosed } from '@/lib/accounting/entry-guards'
import { CLOSING_JOURNAL } from '@/lib/accounting/fiscal-year-closure/constants'
import { calendarDayOf } from '@/lib/utils/date'
import { parseCents } from '@/lib/utils/money'
import { COMPANY_NOT_SUPPORTED_MESSAGE } from './create-volunteer-contribution.service'
import { USE_ACCOUNTS } from './kinds'

/** ?fiscalYearId= (the open fiscal year by default, else the latest). */
export const VolunteerContributionsQuerySchema = z.object({ fiscalYearId: z.string().max(64).optional() })
export type VolunteerContributionsQuery = z.infer<typeof VolunteerContributionsQuerySchema>

export interface VolunteerContributionRow {
  entryId: string
  entryNumber: string
  /** Calendar day, yyyy-mm-dd. */
  date: string
  label: string
  /** Account 86 of the entry (the lowest one when it has several), null when it has none. */
  useAccount: string | null
  useLabel: string | null
  /** Debit minus credit of the 86 lines, or credit minus debit of the 87 lines when there is no 86 line. */
  amountCents: number
  status: 'draft' | 'validated'
}

export interface VolunteerContributionsReport {
  fiscalYear: { id: string; year: number; startDate: string; endDate: string; closed: boolean }
  entries: VolunteerContributionRow[]
  draftCount: number
  /** Validated entries only: 86 by destination (debit minus credit), 87 by category (credit minus debit). */
  totals: { destinationCents: number; categoryCents: number }
}

export interface VolunteerContributionsOverview {
  /** Set when the company is not an association: no fiscal years, no report. */
  unsupportedReason: string | null
  /** Latest first. */
  fiscalYears: Array<{ id: string; year: number }>
  /** Null without fiscal year, or for a company. */
  report: VolunteerContributionsReport | null
}

interface EntryRow {
  id: string
  entryNumber: string
  date: Date
  description: string | null
  status: 'draft' | 'validated'
  useAccount: string | null
  destination: Prisma.Decimal
  category: Prisma.Decimal
}

/** A row with the two sides of its class 8 lines, for the totals. */
interface LoadedRow {
  row: VolunteerContributionRow
  destinationCents: number
  categoryCents: number
}

async function loadRows(companyId: string, fiscalYearId: string): Promise<LoadedRow[]> {
  const rows = await prisma.$queryRaw<EntryRow[]>`
    SELECT e."id", e."entryNumber", e."date", e."description", e."status"::text AS "status",
           MIN(a."code") FILTER (WHERE a."code" LIKE '86%') AS "useAccount",
           COALESCE(SUM(l."debit" - l."credit") FILTER (WHERE a."code" LIKE '86%'), 0) AS "destination",
           COALESCE(SUM(l."credit" - l."debit") FILTER (WHERE a."code" LIKE '87%'), 0) AS "category"
    FROM "accounting_entries" e
    JOIN "journals" j ON j."id" = e."journalId"
    JOIN "entry_lines" l ON l."accountingEntryId" = e."id"
    JOIN "accounts" a ON a."id" = l."accountId"
    WHERE e."companyId" = ${companyId} AND e."fiscalYearId" = ${fiscalYearId}
      AND j."code" <> ${CLOSING_JOURNAL.code}
      AND (a."code" LIKE '86%' OR a."code" LIKE '87%')
    GROUP BY e."id", e."entryNumber", e."date", e."description", e."status"
    ORDER BY e."date", e."entryNumber"
  `
  return rows.map((r) => {
    const destination = parseCents(r.destination) ?? 0
    const category = parseCents(r.category) ?? 0
    return {
      row: {
        entryId: r.id,
        entryNumber: r.entryNumber,
        date: calendarDayOf(r.date) ?? '',
        label: r.description ?? '',
        useAccount: r.useAccount,
        useLabel: USE_ACCOUNTS.find((a) => a.code === r.useAccount)?.label ?? null,
        amountCents: r.useAccount ? destination : category,
        status: r.status,
      },
      destinationCents: destination,
      categoryCents: category,
    }
  })
}

export async function listVolunteerContributions(companyId: string, query: VolunteerContributionsQuery = {}): Promise<VolunteerContributionsOverview> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (company.legalType !== 'ASSOCIATION') return { unsupportedReason: COMPANY_NOT_SUPPORTED_MESSAGE, fiscalYears: [], report: null }

  const years = await prisma.fiscalYear.findMany({ where: { companyId }, select: { ...GUARDED_FISCAL_YEAR_SELECT }, orderBy: { startDate: 'desc' } })
  const fiscalYears = years.map((y) => ({ id: y.id, year: y.year }))
  if (years.length === 0) return { unsupportedReason: null, fiscalYears, report: null }
  if (query.fiscalYearId && !years.some((y) => y.id === query.fiscalYearId)) throw new NotFoundError('Exercice introuvable pour cette société.')
  const fiscalYearId = query.fiscalYearId ?? (await getActiveFiscalYear(companyId))?.id ?? years[0].id
  const year = years.find((y) => y.id === fiscalYearId)!

  const rows = await loadRows(companyId, fiscalYearId)
  let destinationCents = 0
  let categoryCents = 0
  for (const loaded of rows) {
    if (loaded.row.status !== 'validated') continue
    destinationCents += loaded.destinationCents
    categoryCents += loaded.categoryCents
  }
  return {
    unsupportedReason: null,
    fiscalYears,
    report: {
      fiscalYear: { id: year.id, year: year.year, startDate: calendarDayOf(year.startDate) ?? '', endDate: calendarDayOf(year.endDate) ?? '', closed: isFiscalYearClosed(year) },
      entries: rows.map((loaded) => loaded.row),
      draftCount: rows.filter((loaded) => loaded.row.status === 'draft').length,
      totals: { destinationCents, categoryCents },
    },
  }
}
