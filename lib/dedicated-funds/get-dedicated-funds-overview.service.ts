/**
 * What the Fonds dédiés page reads in one call: whether the company can have
 * funds at all (an association only, ANC 2018-06 art. 132-1), the fiscal
 * years of the selector, and the funds of the year read. Read with
 * reports:read.
 */

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { NotFoundError } from '@/lib/accounting/errors'
import { getActiveFiscalYear } from '@/lib/accounting/fiscal-year-utils'
import { getDedicatedFunds, type DedicatedFundsReport } from './get-dedicated-funds.service'

/** ?fiscalYearId= (the active fiscal year by default, else the latest). */
export const DedicatedFundsQuerySchema = z.object({ fiscalYearId: z.string().max(64).optional() })
export type DedicatedFundsQuery = z.infer<typeof DedicatedFundsQuerySchema>

export const NOT_AN_ASSOCIATION_REASON = "Les fonds dédiés sont propres aux associations (règlement ANC 2018-06, art. 132-1). Cette société n'est pas une association."

export interface DedicatedFundsOverview {
  /** Set when the company is not an association: no fiscal years, no report. */
  unsupportedReason: string | null
  /** Latest first. */
  fiscalYears: Array<{ id: string; year: number }>
  /** Null without fiscal year, or for a company. */
  report: DedicatedFundsReport | null
}

export async function getDedicatedFundsOverview(companyId: string, query: DedicatedFundsQuery = {}): Promise<DedicatedFundsOverview> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (company.legalType !== 'ASSOCIATION') return { unsupportedReason: NOT_AN_ASSOCIATION_REASON, fiscalYears: [], report: null }

  const fiscalYears = await prisma.fiscalYear.findMany({ where: { companyId }, select: { id: true, year: true }, orderBy: { startDate: 'desc' } })
  if (fiscalYears.length === 0) return { unsupportedReason: null, fiscalYears, report: null }
  if (query.fiscalYearId && !fiscalYears.some((y) => y.id === query.fiscalYearId)) throw new NotFoundError('Exercice introuvable pour cette société.')
  const fiscalYearId = query.fiscalYearId ?? (await getActiveFiscalYear(companyId))?.id ?? fiscalYears[0].id
  return { unsupportedReason: null, fiscalYears, report: await getDedicatedFunds(companyId, fiscalYearId) }
}
