/**
 * The "Fonds dédiés" axis of an association (ANC 2018-06 art. 132-1): the
 * analytic axis whose tags are the projects whose dedicated funds are
 * followed. A fund is a tag, there is no fund table (ADR 0004).
 *
 * The axis is marked by `AnalyticAxis.purpose = DEDICATED_FUNDS`, not by its
 * name, so a renamed axis keeps working. A partial unique index allows one
 * per company; this service refuses a second one before the database does.
 * Tags are managed with the existing analytics routes and screens.
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ConflictError } from '@/lib/accounting/errors'
import { writeAuditLogInTx } from '@/lib/audit/in-transaction'
import { MAX_ANALYTIC_AXES } from '@/lib/analytics/allocations'
import { listAnalyticAxes, type AnalyticAxisView } from '@/lib/analytics/manage-analytics.service'

export const FUNDS_AXIS_NAME = 'Fonds dédiés'
export const NOT_AN_ASSOCIATION_MESSAGE = 'Seule une association peut avoir un axe Fonds dédiés.'
export const SECOND_FUNDS_AXIS_MESSAGE = 'Cette société a déjà un axe Fonds dédiés.'

const sameName = (a: string, b: string) => a.localeCompare(b, 'fr', { sensitivity: 'accent' }) === 0

/** The funds axis of the company, with its tags, or null. */
export async function findDedicatedFundsAxis(companyId: string): Promise<AnalyticAxisView | null> {
  const row = await prisma.analyticAxis.findFirst({ where: { companyId, purpose: 'DEDICATED_FUNDS' }, select: { id: true } })
  if (!row) return null
  return (await listAnalyticAxes(companyId)).find((a) => a.id === row.id) ?? null
}

type Outcome = { axisId: string; created: boolean }

async function ensureInTransaction(tx: Prisma.TransactionClient, companyId: string): Promise<Outcome> {
  // Same lock as the other axis writes: the count and the name checks stay true until the write
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kledg:analytic-axes:${companyId}`}))`
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (company?.legalType !== 'ASSOCIATION') throw new ConflictError(NOT_AN_ASSOCIATION_MESSAGE)

  const axes = await tx.analyticAxis.findMany({ where: { companyId }, select: { id: true, name: true, purpose: true } })
  const marked = axes.find((a) => a.purpose === 'DEDICATED_FUNDS')
  if (marked) return { axisId: marked.id, created: false }

  const sameNamed = axes.find((a) => sameName(a.name, FUNDS_AXIS_NAME))
  if (sameNamed) {
    await tx.analyticAxis.update({ where: { id: sameNamed.id }, data: { purpose: 'DEDICATED_FUNDS' } })
    await writeAuditLogInTx(tx, 'info', `Analytic axis marked as dedicated funds: ${sameNamed.name}`, {
      action: 'ANALYTIC_AXIS_UPDATE',
      companyId,
      metadata: { axisId: sameNamed.id, purpose: 'DEDICATED_FUNDS' },
    })
    return { axisId: sameNamed.id, created: false }
  }

  if (axes.length >= MAX_ANALYTIC_AXES) throw new ConflictError(`${MAX_ANALYTIC_AXES} axes analytiques au maximum\u00a0: archivez ou supprimez un axe inutilisé.`)
  const created = await tx.analyticAxis.create({ data: { companyId, name: FUNDS_AXIS_NAME, purpose: 'DEDICATED_FUNDS' }, select: { id: true } })
  await writeAuditLogInTx(tx, 'info', `Analytic axis created: ${FUNDS_AXIS_NAME}`, {
    action: 'ANALYTIC_AXIS_CREATE',
    companyId,
    metadata: { axisId: created.id, tags: 0, purpose: 'DEDICATED_FUNDS' },
  })
  return { axisId: created.id, created: true }
}

/**
 * Creates the "Fonds dédiés" axis of an association, or returns the one it
 * has (idempotent). An axis already named "Fonds dédiés" without purpose is
 * marked instead of creating a second one. 409 for a company that is not an
 * association.
 */
export async function ensureDedicatedFundsAxis(companyId: string): Promise<{ axis: AnalyticAxisView; created: boolean }> {
  let outcome: Outcome
  try {
    outcome = await prisma.$transaction((tx) => ensureInTransaction(tx, companyId))
  } catch (error) {
    // The partial unique index, reached by a writer outside this lock
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictError(SECOND_FUNDS_AXIS_MESSAGE)
    throw error
  }
  const axis = (await listAnalyticAxes(companyId)).find((a) => a.id === outcome.axisId)!
  return { axis, created: outcome.created }
}
