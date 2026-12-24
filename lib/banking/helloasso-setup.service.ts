/**
 * What Kledg checks and sets up when an association connects HelloAsso.
 */

import type { Prisma } from '@prisma/client'
import { ConflictError, ValidationError } from '@/lib/accounting/errors'
import { toIsoDateUtc } from '@/lib/utils/date'
import type { HelloAssoConnectionConfig } from '@/lib/integrations/create-integration.service'

/**
 * Refuses a connection Kledg could not book: HelloAsso is for associations,
 * the cutover is a day of an open fiscal year, and every account chosen for a
 * type of payment exists in each open one (its rule resolves the code in the
 * fiscal year of the payment).
 */
export async function assertHelloAssoConnectable(tx: Prisma.TransactionClient, companyId: string, config: HelloAssoConnectionConfig): Promise<void> {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (company?.legalType !== 'ASSOCIATION') throw new ConflictError('HelloAsso ne se connecte qu’à une association.')

  const years = await tx.fiscalYear.findMany({ where: { companyId, isClosed: false }, select: { id: true, startDate: true, endDate: true } })
  const inOpenYear = years.some((y) => toIsoDateUtc(y.startDate) <= config.cutoverDate && config.cutoverDate <= toIsoDateUtc(y.endDate))
  if (!inOpenYear) throw new ValidationError('La date de bascule doit être dans un exercice ouvert.')

  const codes = [...new Set(Object.values(config.accounts).filter((code): code is string => !!code))]
  if (codes.length === 0) return
  const found = await tx.account.findMany({
    where: { companyId, fiscalYearId: { in: years.map((y) => y.id) }, code: { in: codes } },
    select: { code: true },
  })
  const missing = codes.filter((code) => found.filter((account) => account.code === code).length < years.length)
  if (missing.length > 0) {
    throw new ValidationError(`Ces comptes n'existent pas dans chaque exercice ouvert\u00a0: ${missing.join(', ')}. Choisissez des comptes du plan comptable.`)
  }
}
