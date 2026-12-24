/**
 * The resources received from abroad in one fiscal year, grouped and totalled
 * by statement.ts, with what the page needs beside them: the years of the
 * selector, or the reason a company has no statement. Read with entries:read.
 */

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { NotFoundError } from '@/lib/accounting/errors'
import { GUARDED_FISCAL_YEAR_SELECT, isFiscalYearClosed } from '@/lib/accounting/entry-guards'
import { getActiveFiscalYear } from '@/lib/accounting/fiscal-year-utils'
import { keepsForeignResources } from '@/lib/companies/worship-regime'
import { calendarDayOf } from '@/lib/utils/date'
import { NOT_SUBJECT_MESSAGE, toRecord } from './manage-foreign-resources.service'
import { buildStatement, type ForeignResourceStatement, type StatementResource } from './statement'

/** ?fiscalYearId= (the open fiscal year by default, else the latest). */
export const ForeignResourcesQuerySchema = z.object({ fiscalYearId: z.string().max(64).optional() })
export type ForeignResourcesQuery = z.infer<typeof ForeignResourcesQuerySchema>

export interface ForeignResourcesOverview {
  /** Set when the company is not an association with a worship regime: no fiscal years, no report. */
  unsupportedReason: string | null
  /** Latest first. */
  fiscalYears: Array<{ id: string; year: number }>
  /** Null without fiscal year, or for a company outside the obligation. */
  report: (ForeignResourceStatement & { fiscalYear: { id: string; year: number; startDate: string; endDate: string; closed: boolean } }) | null
}

/** Every resource of the year: a statement cut short would give false totals. */
async function loadResources(companyId: string, fiscalYearId: string): Promise<StatementResource[]> {
  const rows = await prisma.foreignResource.findMany({
    where: { companyId, fiscalYearId },
    include: { entry: { select: { id: true, entryNumber: true, status: true, reversedBy: { select: { id: true } } } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => {
    const { entryId: _entryId, ...record } = toRecord(row)
    const entry = row.entry
    return {
      ...record,
      entry: entry
        ? { id: entry.id, number: entry.entryNumber, status: entry.status === 'validated' ? 'validated' : 'draft', reversed: entry.reversedBy !== null }
        : null,
    }
  })
}

export async function listForeignResources(companyId: string, query: ForeignResourcesQuery = {}): Promise<ForeignResourcesOverview> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalType: true, worshipRegime: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (!keepsForeignResources(company)) return { unsupportedReason: NOT_SUBJECT_MESSAGE, fiscalYears: [], report: null }

  const years = await prisma.fiscalYear.findMany({ where: { companyId }, select: { ...GUARDED_FISCAL_YEAR_SELECT }, orderBy: { startDate: 'desc' } })
  const fiscalYears = years.map((y) => ({ id: y.id, year: y.year }))
  if (years.length === 0) return { unsupportedReason: null, fiscalYears, report: null }
  const fiscalYearId = query.fiscalYearId ?? (await getActiveFiscalYear(companyId))?.id ?? years[0].id
  const year = years.find((y) => y.id === fiscalYearId)
  if (!year) throw new NotFoundError('Exercice introuvable pour cette société.')

  return {
    unsupportedReason: null,
    fiscalYears,
    report: {
      fiscalYear: { id: year.id, year: year.year, startDate: calendarDayOf(year.startDate) ?? '', endDate: calendarDayOf(year.endDate) ?? '', closed: isFiscalYearClosed(year) },
      ...buildStatement(await loadResources(companyId, fiscalYearId)),
    },
  }
}
