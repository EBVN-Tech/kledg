/**
 * Records, changes and removes the resources an association that exercises a
 * worship received from abroad (decree and regulation: kinds.ts). The mentions
 * can be completed after the entry is validated or the year closed: the table
 * is apart from the books and never changes them.
 *
 * The amounts recorded on one entry never exceed its total debit, and they are
 * of its fiscal year. Here when a record is written: the entry row is locked
 * before they are summed, so two writes on one entry wait for each other. When
 * the entry itself is edited, by a trigger of the database (migration
 * 20270129090000_foreign_resources), which locks the same row.
 */

import { z } from 'zod'
import type { ForeignResource, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ConflictError, NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { dayToDate, isDayWithin, requireDay } from '@/lib/accounting/entry-date'
import { parseInput } from '@/lib/api/zod-fields'
import { writeAuditLogInTx } from '@/lib/audit/in-transaction'
import { keepsForeignResources } from '@/lib/companies/worship-regime'
import { calendarDayOf, formatIsoDateFr } from '@/lib/utils/date'
import { centsToDecimal, formatCentsFr, parseCents } from '@/lib/utils/money'
import { CHANNELS, CONTRIBUTOR_KINDS, ForeignResourceFields, ForeignResourceSchema, NATURES, PAYMENT_METHODS, type ForeignResourceInput } from './kinds'
import type { StatementResource } from './statement'

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 }

export const NOT_SUBJECT_MESSAGE =
  "Les ressources de l'étranger ne concernent que les associations qui exercent un culte\u00a0: indiquez le régime de culte dans les informations de l'association (loi du 9 décembre 1905 art. 21, loi du 2 janvier 1907 art. 4-1)."

export const ENTRY_NOT_FOUND_MESSAGE = 'Écriture introuvable pour cette société.'
export const ENTRY_OF_ANOTHER_YEAR_MESSAGE = "L'écriture n'appartient pas à l'exercice choisi."

export const CreateForeignResourceBody = ForeignResourceFields.extend({ companyId: z.string().min(1).max(64) })
export const UpdateForeignResourceBody = ForeignResourceFields.partial()
export type ForeignResourcePatch = z.infer<typeof UpdateForeignResourceBody>

export type ForeignResourceRecord = Omit<StatementResource, 'entry'> & { entryId: string | null }

/** The closed lists, which the database holds as checked text columns. */
const StoredValues = z.object({
  contributorKind: z.enum(CONTRIBUTOR_KINDS),
  nature: z.enum(NATURES),
  channel: z.enum(CHANNELS),
  paymentMethod: z.enum(PAYMENT_METHODS).nullable(),
})

export function toRecord(row: ForeignResource): ForeignResourceRecord {
  return {
    id: row.id,
    fiscalYearId: row.fiscalYearId,
    entryId: row.entryId,
    country: row.country,
    ...StoredValues.parse(row),
    date: calendarDayOf(row.date) ?? '',
    periodEnd: row.periodEnd ? calendarDayOf(row.periodEnd) : null,
    amountCents: parseCents(row.amount) ?? 0,
  }
}

async function assertSubject(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true, worshipRegime: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (!keepsForeignResources(company)) throw new ConflictError(NOT_SUBJECT_MESSAGE)
}

/** What the entry can still take beside its records (other than `excludedId`): its total debit less their amounts. */
export async function leftOnEntryCents(db: Prisma.TransactionClient, entryId: string, excludedId?: string): Promise<number> {
  const lines = await db.entryLine.aggregate({ where: { accountingEntryId: entryId }, _sum: { debit: true } })
  const recorded = await db.foreignResource.aggregate({
    where: { entryId, ...(excludedId ? { id: { not: excludedId } } : {}) },
    _sum: { amount: true },
  })
  return Math.max(0, (parseCents(lines._sum.debit) ?? 0) - (parseCents(recorded._sum.amount) ?? 0))
}

/** 404 or 400 unless the entry can take `amountCents` more (beside the records other than `excludedId`). */
async function assertFitsEntry(
  tx: Prisma.TransactionClient,
  companyId: string,
  entryId: string,
  fiscalYearId: string,
  amountCents: number,
  excludedId?: string,
): Promise<void> {
  const [entry] = await tx.$queryRaw<Array<{ fiscalYearId: string }>>`
    SELECT "fiscalYearId" FROM "accounting_entries" WHERE "id" = ${entryId} AND "companyId" = ${companyId} FOR UPDATE`
  if (!entry) throw new NotFoundError(ENTRY_NOT_FOUND_MESSAGE)
  if (entry.fiscalYearId !== fiscalYearId) throw new ValidationError(ENTRY_OF_ANOTHER_YEAR_MESSAGE)
  const leftCents = await leftOnEntryCents(tx, entryId, excludedId)
  if (amountCents > leftCents) {
    throw new ValidationError(
      `Le montant dépasse le total au débit de l'écriture\u00a0: il reste ${formatCentsFr(leftCents)} à enregistrer sur cette écriture.`,
    )
  }
}

/** The columns to write for `values`, once every rule holds. `excludedId` is the record being changed. */
async function checkedColumns(tx: Prisma.TransactionClient, companyId: string, values: unknown, excludedId?: string) {
  const resource = parseInput(ForeignResourceSchema, values)
  const year = await tx.fiscalYear.findFirst({ where: { id: resource.fiscalYearId, companyId }, select: { startDate: true, endDate: true } })
  if (!year) throw new NotFoundError('Exercice introuvable pour cette société.')
  const start = requireDay(year.startDate)
  const end = requireDay(year.endDate)
  if (!isDayWithin(resource.date, start, end)) {
    throw new ValidationError(`Date\u00a0: la date doit être dans l'exercice, du ${formatIsoDateFr(start)} au ${formatIsoDateFr(end)}.`)
  }
  const amountCents = parseCents(resource.amount) ?? 0
  const entryId = resource.entryId ?? null
  if (entryId) await assertFitsEntry(tx, companyId, entryId, resource.fiscalYearId, amountCents, excludedId)
  return {
    fiscalYearId: resource.fiscalYearId,
    entryId,
    country: resource.country,
    contributorKind: resource.contributorKind,
    nature: resource.nature,
    channel: resource.channel,
    paymentMethod: resource.paymentMethod ?? null,
    date: dayToDate(resource.date),
    periodEnd: resource.periodEnd ? dayToDate(resource.periodEnd) : null,
    amount: centsToDecimal(amountCents),
  }
}

/** Ids only: the mentions of a contributor can reveal a religious conviction. */
async function audit(tx: Prisma.TransactionClient, action: string, message: string, row: ForeignResource): Promise<void> {
  await writeAuditLogInTx(tx, 'info', message, {
    action,
    companyId: row.companyId,
    metadata: { resourceId: row.id, fiscalYearId: row.fiscalYearId, entryId: row.entryId },
  })
}

export async function createForeignResource(companyId: string, userId: string, input: ForeignResourceInput): Promise<ForeignResourceRecord> {
  return prisma.$transaction(async (tx) => {
    await assertSubject(tx, companyId)
    const columns = await checkedColumns(tx, companyId, input)
    const row = await tx.foreignResource.create({ data: { ...columns, companyId, createdById: userId } })
    await audit(tx, 'FOREIGN_RESOURCE_CREATE', 'Foreign resource recorded', row)
    return toRecord(row)
  }, TX_OPTIONS)
}

/**
 * The record about to change, held until commit: a second change of it waits,
 * then reads what the first wrote. An advisory lock and not the row, because
 * deleting a draft locks the entry then its records, and a change locks the
 * entry too: a row lock taken first here would deadlock with it.
 */
async function lockedRecord(tx: Prisma.TransactionClient, companyId: string, id: string): Promise<ForeignResource> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kledg:foreign-resource:${id}`}))`
  const row = await tx.foreignResource.findFirst({ where: { id, companyId } })
  if (!row) throw new NotFoundError('Ressource introuvable')
  return row
}

/** The fields not sent keep their value; the rules apply to the record as changed. */
export async function updateForeignResource(companyId: string, id: string, patch: ForeignResourcePatch): Promise<ForeignResourceRecord> {
  return prisma.$transaction(async (tx) => {
    await assertSubject(tx, companyId)
    const stored = toRecord(await lockedRecord(tx, companyId, id))
    const columns = await checkedColumns(tx, companyId, { ...stored, amount: centsToDecimal(stored.amountCents), ...patch }, id)
    const row = await tx.foreignResource.update({ where: { id, companyId }, data: columns })
    await audit(tx, 'FOREIGN_RESOURCE_UPDATE', 'Foreign resource changed', row)
    return toRecord(row)
  }, TX_OPTIONS)
}

export async function deleteForeignResource(companyId: string, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertSubject(tx, companyId)
    const current = await lockedRecord(tx, companyId, id)
    await tx.foreignResource.delete({ where: { id, companyId } })
    await audit(tx, 'FOREIGN_RESOURCE_DELETE', 'Foreign resource removed', current)
  }, TX_OPTIONS)
}
