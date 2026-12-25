/**
 * The resources received from abroad in one fiscal year, grouped and totalled
 * by statement.ts, with what the page needs beside them: the years of the
 * selector, or the reason a company has no statement. Read with entries:read.
 * With an entry, only its records, in its year, with what is left to record on
 * it: the card of the entry page.
 */

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { GUARDED_FISCAL_YEAR_SELECT, isFiscalYearClosed } from '@/lib/accounting/entry-guards'
import { getActiveFiscalYear } from '@/lib/accounting/fiscal-year-utils'
import { keepsForeignResources } from '@/lib/companies/worship-regime'
import { calendarDayOf } from '@/lib/utils/date'
import { ENTRY_NOT_FOUND_MESSAGE, ENTRY_OF_ANOTHER_YEAR_MESSAGE, NOT_SUBJECT_MESSAGE, leftOnEntryCents, toRecord } from './manage-foreign-resources.service'
import { buildStatement, type ForeignResourceStatement, type StatementResource } from './statement'

/** ?fiscalYearId= (the open fiscal year by default, else the latest), ?entryId= (its year, its records only). */
export const ForeignResourcesQuerySchema = z.object({ fiscalYearId: z.string().max(64).optional(), entryId: z.string().min(1).max(64).optional() })
export type ForeignResourcesQuery = z.infer<typeof ForeignResourcesQuerySchema>

export interface ForeignResourcesOverview {
  /** Set when the company is not an association with a worship regime: no fiscal years, no report. */
  unsupportedReason: string | null
  /** Latest first. */
  fiscalYears: Array<{ id: string; year: number }>
  /** Null without fiscal year, or for a company outside the obligation. */
  report:
    | (ForeignResourceStatement & {
        fiscalYear: { id: string; year: number; startDate: string; endDate: string; closed: boolean }
        /** What the entry of the filter can still take; null without the filter. */
        entryLeftCents: number | null
      })
    | null
}

/** Every resource of the year (or of the entry): a statement cut short would give false totals. */
async function loadResources(companyId: string, fiscalYearId: string, entryId?: string): Promise<StatementResource[]> {
  const rows = await prisma.foreignResource.findMany({
    where: { companyId, fiscalYearId, ...(entryId ? { entryId } : {}) },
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

/** The year of an entry of the company: 404 for another one, 400 when `fiscalYearId` names another year. */
async function yearOfEntry(companyId: string, entryId: string, fiscalYearId: string | undefined): Promise<string> {
  const entry = await prisma.accountingEntry.findFirst({ where: { id: entryId, companyId }, select: { fiscalYearId: true } })
  if (!entry) throw new NotFoundError(ENTRY_NOT_FOUND_MESSAGE)
  if (fiscalYearId && fiscalYearId !== entry.fiscalYearId) throw new ValidationError(ENTRY_OF_ANOTHER_YEAR_MESSAGE)
  return entry.fiscalYearId
}

export async function listForeignResources(companyId: string, query: ForeignResourcesQuery = {}): Promise<ForeignResourcesOverview> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalType: true, worshipRegime: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (!keepsForeignResources(company)) return { unsupportedReason: NOT_SUBJECT_MESSAGE, fiscalYears: [], report: null }

  const years = await prisma.fiscalYear.findMany({ where: { companyId }, select: { ...GUARDED_FISCAL_YEAR_SELECT }, orderBy: { startDate: 'desc' } })
  const fiscalYears = years.map((y) => ({ id: y.id, year: y.year }))
  if (years.length === 0) return { unsupportedReason: null, fiscalYears, report: null }
  const { entryId } = query
  const fiscalYearId = entryId
    ? await yearOfEntry(companyId, entryId, query.fiscalYearId)
    : (query.fiscalYearId ?? (await getActiveFiscalYear(companyId))?.id ?? years[0].id)
  const year = years.find((y) => y.id === fiscalYearId)
  if (!year) throw new NotFoundError('Exercice introuvable pour cette société.')

  return {
    unsupportedReason: null,
    fiscalYears,
    report: {
      fiscalYear: { id: year.id, year: year.year, startDate: calendarDayOf(year.startDate) ?? '', endDate: calendarDayOf(year.endDate) ?? '', closed: isFiscalYearClosed(year) },
      entryLeftCents: entryId ? await leftOnEntryCents(prisma, entryId) : null,
      ...buildStatement(await loadResources(companyId, fiscalYearId, entryId)),
    },
  }
}
