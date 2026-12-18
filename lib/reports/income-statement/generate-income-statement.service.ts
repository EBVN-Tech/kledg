/**
 * Generates the income statement of a fiscal year from the company's
 * configuration (see lib/reports/statements/income-statement.ts for the rules).
 */

import { getIncomeStatementConfig } from './config/get-income-statement-config.service'
import { buildIncomeStatement, type IncomeStatementRule } from '../statements/income-statement'
import { loadFiscalYearOf, loadStatementAccounts } from '../statements/load'
import type { AccountTotals } from '../statements/allocation'
import type { IncomeStatementData } from './types'
import { upgradeLayoutIfUntouched } from '../statements/layout-upgrade'
import { prisma } from '@/lib/prisma'
import { statementModelOf } from '../statements/statement-model'
import { buildVolunteerContributions } from '../statements/volunteer-contributions'
import { parseStatementRules } from '../config/shared/config-schema'

/**
 * Generates the income statement of a fiscal year.
 *
 * The closing entries of the year (journal CL) are always excluded: the
 * income statement of a closed year shows its real result.
 */
export async function generateIncomeStatement(
  companyId: string,
  fiscalYearId: string,
  reportVariant: 'complete' | 'simplified' = 'complete'
): Promise<IncomeStatementData> {
  const fiscalYear = await loadFiscalYearOf(companyId, fiscalYearId)
  const layoutStatus = await upgradeLayoutIfUntouched(companyId, 'income-statement', reportVariant)
  const config = await getIncomeStatementConfig(companyId, reportVariant)
  const accounts = await loadStatementAccounts(companyId, fiscalYear)
  const statement = buildIncomeStatement({
    companyId,
    fiscalYearId,
    reportVariant,
    rules: parseStatementRules<IncomeStatementRule>(config.lines, 'du compte de résultat', { companyId, reportVariant }),
    accounts,
  })
  const volunteerContributions = await volunteerContributionsOf(companyId, accounts)
  return {
    ...statement,
    volunteerContributions,
    layoutStatus: layoutStatus === 'empty' ? 'default' : layoutStatus,
  }
}

/**
 * The "Contributions volontaires en nature" block, for an association only
 * (the company is read only when a 86 or 87 account has a balance).
 */
async function volunteerContributionsOf(companyId: string, accounts: AccountTotals[]) {
  const block = buildVolunteerContributions(accounts)
  if (!block) return null
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  return statementModelOf(company?.legalType) === 'anc-2018-06' ? block : null
}
