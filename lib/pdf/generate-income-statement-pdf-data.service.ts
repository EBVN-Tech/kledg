/**
 * Generates data for income statement PDF export
 */

import { safeLogoSrc } from '@/lib/companies/logo'
import { legalMentions, legalMentionsInputOf } from '@/lib/legal-mentions/mentions'
import { prisma } from '@/lib/prisma'
import { NotFoundError } from '@/lib/accounting/errors'
import { generateIncomeStatement } from '@/lib/reports/income-statement/generate-income-statement.service'
import { statementModelOf, type StatementModel } from '@/lib/reports/statements/statement-model'
import { formatAddress } from '@/lib/utils/address'
import { findPreviousFiscalYearId, type StatementPdfOptions } from './previous-year'
import type { IncomeStatementData } from '@/lib/reports/income-statement/types'

export interface IncomeStatementPDFData {
  company: {
    id: string
    name: string
    siren: string
    /** Form and capital, SIREN and RCS (C. com. R123-237, R123-238; lib/legal-mentions): the annual accounts go to third parties. */
    identity: string
    address?: string | null
    logo?: string | null
  }
  fiscalYear: {
    id: string
    year: number
    startDate: Date
    endDate: Date
  }
  incomeStatement: IncomeStatementData
  /** The model the PDF follows: an association has the N-1 column and no form code. */
  statementModel: StatementModel
  /** Income statement of the previous fiscal year (association only; null when there is none). */
  previousIncomeStatement: IncomeStatementData | null
}

/** `previousFiscalYearId`: N-1 of an association; the fiscal year before this one when absent. */
export async function generateIncomeStatementPDFData(
  companyId: string,
  fiscalYearId: string,
  reportVariant: 'complete' | 'simplified' = 'complete',
  { previousFiscalYearId, ...options }: StatementPdfOptions = {}
): Promise<IncomeStatementPDFData> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    include: {
      headquartersAddress: true,
    },
  })

  if (!company) {
    throw new NotFoundError('Société introuvable')
  }

  const fiscalYear = await prisma.fiscalYear.findUnique({
    where: { id: fiscalYearId },
  })

  if (!fiscalYear) {
    throw new NotFoundError('Exercice fiscal introuvable')
  }

  const incomeStatement = await generateIncomeStatement(
    companyId,
    fiscalYearId,
    reportVariant,
    options
  )

  // N-1 for an association only: a company's PDF is unchanged
  const statementModel = statementModelOf(company.legalType)
  const previousId =
    statementModel === 'anc-2018-06' ? (previousFiscalYearId ?? (await findPreviousFiscalYearId(companyId, fiscalYear))) : null
  const previousIncomeStatement = previousId ? await generateIncomeStatement(companyId, previousId, reportVariant, options) : null

  const address = company.headquartersAddress
    ? formatAddress({
        street: company.headquartersAddress.street,
        street2: company.headquartersAddress.street2 || undefined,
        postalCode: company.headquartersAddress.postalCode,
        city: company.headquartersAddress.city,
        country: company.headquartersAddress.country,
      })
    : null

  return {
    company: {
      id: company.id,
      name: company.name,
      siren: company.siren,
      identity: legalMentions(legalMentionsInputOf({ ...company, address: null }, true)).legalInfo ?? `SIREN ${company.siren}`,
      address,
      // Re-checked at render time: react-pdf fetches whatever source it is given
      logo: safeLogoSrc(company.logo),
    },
    fiscalYear: {
      id: fiscalYear.id,
      year: fiscalYear.year,
      startDate: fiscalYear.startDate,
      endDate: fiscalYear.endDate,
    },
    incomeStatement,
    statementModel,
    previousIncomeStatement,
  }
}
