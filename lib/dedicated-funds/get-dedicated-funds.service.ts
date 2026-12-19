/**
 * Balance of each dedicated fund of an association at a fiscal year
 * (compute.ts for the rules). A fund is a tag of the funds axis.
 *
 * Same lines as the analytic result (lib/analytics/get-analytic-report.service.ts):
 * the validated entries of each fiscal year, closing entries (journal CL)
 * excluded, read by `validatedLines`, with the share of each line the tags
 * received. Read with reports:read, scoped by company.
 */

import { prisma } from '@/lib/prisma'
import { NotFoundError } from '@/lib/accounting/errors'
import { listAnalyticAxes } from '@/lib/analytics/manage-analytics.service'
import { sumAccountTotals, validatedLines, type ValidatedLinesFilter } from '@/lib/reports/ledger/aggregate'
import { calendarDayOf } from '@/lib/utils/date'
import { buildDedicatedFunds, type DedicatedFund, type DedicatedFundsComputation, type LedgerFundTotals, type TaggedSum } from './compute'
import { FUND_NATURES, type FundNature } from './natures'
import type { ClosureKind, ClosureProposal } from './proposal'

/** A 689x or 789x line of the year tagged to the fund, draft or validated (the entry the closing preparation made, or the treasurer's own). */
export interface ClosureEntryView {
  entryId: string
  kind: ClosureKind
  nature: FundNature
  amountCents: number
  status: 'draft' | 'validated'
}

export interface FundClosure {
  /** Null when the year is closed, the tag or the axis archived, or the year already holds an entry for the fund. */
  proposal: ClosureProposal | null
  entries: ClosureEntryView[]
}

export interface DedicatedFundRow extends DedicatedFund {
  closure: FundClosure
}

export interface DedicatedFundsReport extends Omit<DedicatedFundsComputation, 'funds'> {
  funds: DedicatedFundRow[]
  /** The funds axis, null until an association creates it. */
  axis: { id: string; name: string; archived: boolean } | null
  fiscalYear: { id: string; year: number; startDate: string; endDate: string; closed: boolean }
}

export type { DedicatedFund }

const FUND_FAMILIES = ['689', '789', '194', '195', '196']

function scopeOf(companyId: string, fiscalYearId: string): ValidatedLinesFilter {
  return { companyId, fiscalYearId, excludeClosingEntries: true }
}

/** Per tag and 4-digit account prefix, the tagged debit minus credit of the year, in cents. */
async function taggedSums(companyId: string, fiscalYearId: string, axisId: string): Promise<TaggedSum[]> {
  const rows = await prisma.$queryRaw<Array<{ tagId: string; code: string; total: bigint | null }>>`
    SELECT al."tagId" AS "tagId", left(acc."code", 4) AS code, SUM(al."amount" * 100)::bigint AS total
    FROM "entry_line_allocations" al
    JOIN (SELECT l."id", l."accountId" ${validatedLines(scopeOf(companyId, fiscalYearId))}) v ON v."id" = al."entryLineId"
    JOIN "accounts" acc ON acc."id" = v."accountId"
    WHERE al."axisId" = ${axisId} AND al."companyId" = ${companyId}
    GROUP BY al."tagId", left(acc."code", 4)
  `
  return rows.map((r) => ({ tagId: r.tagId, code: r.code, cents: Number(r.total ?? 0) }))
}

const byNature = (): Record<FundNature, number> => ({ '194': 0, '195': 0, '196': 0 })

/** The books of 689x, 789x and 19x of the year (tagged or not), by nature. */
async function ledgerTotals(companyId: string, fiscalYearId: string): Promise<LedgerFundTotals> {
  const accounts = await prisma.account.findMany({
    where: { companyId, fiscalYearId, OR: FUND_FAMILIES.map((prefix) => ({ code: { startsWith: prefix } })) },
    select: { id: true, code: true },
  })
  const totals = await sumAccountTotals(scopeOf(companyId, fiscalYearId))
  const byAccount = new Map(totals.map((t) => [t.accountId, t]))
  const ledger: LedgerFundTotals = { reports: byNature(), utilisations: byNature(), funds: byNature() }
  for (const account of accounts) {
    const t = byAccount.get(account.id)
    if (!t) continue
    for (const n of FUND_NATURES) {
      if (account.code.startsWith(n.reportAccount)) ledger.reports[n.fundAccount] += t.debitCents - t.creditCents
      else if (account.code.startsWith(n.utilisationAccount)) ledger.utilisations[n.fundAccount] += t.creditCents - t.debitCents
      else if (account.code.startsWith(n.fundAccount)) ledger.funds[n.fundAccount] += t.creditCents - t.debitCents
    }
  }
  return ledger
}

/**
 * The funds of the company at a fiscal year: per tag of the funds axis its
 * nature and its opening, reports, utilisations and closing in cents, its
 * analytic result of the year, then the "Sans étiquette" rows and the totals.
 * 404 when the fiscal year is not the company's.
 */
export async function getDedicatedFunds(companyId: string, fiscalYearId: string): Promise<DedicatedFundsReport> {
  const fiscalYear = await prisma.fiscalYear.findFirst({ where: { id: fiscalYearId, companyId }, select: { id: true, year: true, startDate: true, endDate: true } })
  if (!fiscalYear) throw new NotFoundError('Exercice introuvable pour cette société.')
  const fiscalYearView = { id: fiscalYear.id, year: fiscalYear.year, startDate: calendarDayOf(fiscalYear.startDate)!, endDate: calendarDayOf(fiscalYear.endDate)!, closed: false }

  const axisRow = await prisma.analyticAxis.findFirst({ where: { companyId, purpose: 'DEDICATED_FUNDS' }, select: { id: true } })
  const axis = axisRow ? ((await listAnalyticAxes(companyId)).find((a) => a.id === axisRow.id) ?? null) : null
  if (!axis) {
    return { axis: null, fiscalYear: fiscalYearView, funds: [], untagged: [], totals: { openingCents: 0, reportsCents: 0, utilisationsCents: 0, closingCents: 0 } }
  }

  const previousYears = await prisma.fiscalYear.findMany({ where: { companyId, startDate: { lt: fiscalYear.startDate } }, select: { id: true } })
  const [year, previous, ledger] = await Promise.all([
    taggedSums(companyId, fiscalYear.id, axis.id),
    Promise.all(previousYears.map((y) => taggedSums(companyId, y.id, axis.id))).then((rows) => rows.flat()),
    ledgerTotals(companyId, fiscalYear.id),
  ])
  const computation = buildDedicatedFunds({ tags: axis.tags.map((t) => ({ id: t.id, name: t.name, archived: t.archived })), previous, year, ledger })
  return { axis: { id: axis.id, name: axis.name, archived: axis.archived }, fiscalYear: fiscalYearView, ...computation, funds: computation.funds.map((f) => ({ ...f, closure: { proposal: null, entries: [] } })) }
}
