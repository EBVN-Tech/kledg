/**
 * Prepares the draft entry of a report in a dedicated fund, or of a
 * utilisation of it, for one project (tag of the funds axis) and one fiscal
 * year (ANC 2018-06 art. 132-1, 132-3, 320-2; proposal.ts for the amounts).
 *
 * One entry in the OD journal on the last day of the year, never validated
 * here: the user checks and validates it like any entry (PCG art. 1031-3).
 * The 689x or 789x line is tagged 100 % to the fund, through the same code as
 * the other entries written with their tags (createEntryInTx, so the audit
 * row of a change of tags is written too).
 *
 * Idempotent: a year that already holds a 689x or 789x line tagged to the
 * fund, draft or validated, gets nothing new and the existing entry is
 * answered. Runs under the lock of the fiscal year row, like the year-end
 * entries, so two requests never both create it; a closed year is refused.
 */

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ClosedFiscalYearError, ConflictError, NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { createEntryInTx } from '@/lib/accounting/services/entry-lifecycle.service'
import { ensureAccounts, ensureJournal } from '@/lib/accounting/fiscal-year-closure/ledger'
import { lockFiscalYearRow } from '@/lib/accounting/fiscal-year-closure/lock'
import { writeAuditLogInTx } from '@/lib/audit/in-transaction'
import { FISCAL_YEAR_NOT_FOUND } from '@/lib/year-end/get-year-end-inventory.service'
import { centsToDecimal } from '@/lib/utils/money'
import { calendarDayOf } from '@/lib/utils/date'
import { fundEntryDescription, fundEntryLines } from './fund-entry'
import { closureEntries, getDedicatedFunds } from './get-dedicated-funds.service'
import { NOT_AN_ASSOCIATION_MESSAGE } from './funds-axis.service'
import { checkClosureAmount, closureTarget, type ClosureKind } from './proposal'

const OD_JOURNAL = { code: 'OD', label: 'Opérations diverses' }
const TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 }
const TAG_NOT_FOUND = 'Étiquette introuvable'

export const PrepareFundEntrySchema = z.object({
  companyId: z.string().min(1).max(64),
  fiscalYearId: z.string({ error: "L'exercice est requis" }).min(1, "L'exercice est requis").max(64),
  tagId: z.string({ error: "L'étiquette est requise" }).min(1, "L'étiquette est requise").max(64),
  kind: z.enum(['report', 'utilisation'], { error: 'Type invalide\u00a0: report ou utilisation' }),
  amountCents: z.number({ error: 'Montant invalide' }).int('Montant en centimes attendu'),
})
export type PrepareFundEntryInput = Omit<z.infer<typeof PrepareFundEntrySchema>, 'companyId'>

export interface PreparedFundEntry {
  entryId: string
  /** False when the year already held an entry for the fund: nothing was written. */
  created: boolean
  status: 'draft' | 'validated'
  kind: ClosureKind
  amountCents: number
}

export const archivedTagMessage = (name: string) => `L'étiquette « ${name} » est archivée\u00a0: rétablissez-la dans Axes analytiques pour passer l'écriture.`

export async function prepareFundEntry(companyId: string, input: PrepareFundEntryInput): Promise<PreparedFundEntry> {
  return prisma.$transaction(async (tx) => {
    const locked = await lockFiscalYearRow(tx, input.fiscalYearId, companyId)
    if (!locked) throw new NotFoundError(FISCAL_YEAR_NOT_FOUND)
    if (locked.closed) throw new ClosedFiscalYearError(locked.year)

    const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
    if (company?.legalType !== 'ASSOCIATION') throw new ConflictError(NOT_AN_ASSOCIATION_MESSAGE)
    const tag = await tx.analyticTag.findFirst({
      where: { id: input.tagId, companyId, axis: { purpose: 'DEDICATED_FUNDS' } },
      select: { id: true, name: true, axisId: true, archivedAt: true, axis: { select: { archivedAt: true } } },
    })
    if (!tag) throw new NotFoundError(TAG_NOT_FOUND)

    const existing = (await closureEntries(companyId, input.fiscalYearId, tag.axisId, tx)).get(tag.id)?.[0]
    if (existing) return { entryId: existing.entryId, created: false, status: existing.status, kind: existing.kind, amountCents: existing.amountCents }
    if (tag.archivedAt || tag.axis.archivedAt) throw new ConflictError(archivedTagMessage(tag.name))

    // Read under the lock: a request that waited for it sees the entry of the one before
    const report = await getDedicatedFunds(companyId, input.fiscalYearId)
    const fund = report.funds.find((f) => f.tagId === tag.id)
    if (!fund) throw new NotFoundError(TAG_NOT_FOUND)
    const target = closureTarget(input.kind, fund.closure.input)
    if ('reason' in target) throw new ValidationError(target.reason)
    const refused = checkClosureAmount(input.kind, input.amountCents, target.maxCents)
    if (refused) throw new ValidationError(refused)

    const description = fundEntryDescription(input.kind, tag.name)
    const lines = fundEntryLines(input.kind, target.nature, input.amountCents)
    const journal = await ensureJournal(tx, companyId, OD_JOURNAL)
    const accountIds = await ensureAccounts(tx, companyId, input.fiscalYearId, lines.map(({ code, label }) => ({ code, label })))
    const entry = await createEntryInTx(tx, {
      companyId,
      fiscalYearId: input.fiscalYearId,
      journalId: journal.id,
      date: new Date(`${calendarDayOf(locked.endDate)}T00:00:00Z`),
      description,
      status: 'draft',
      lines: lines.map((line) => ({
        accountId: accountIds.get(line.code) as string,
        debit: centsToDecimal(line.debitCents),
        credit: centsToDecimal(line.creditCents),
        description,
        analytics: line.tagged ? [{ axisId: tag.axisId, tagId: tag.id }] : undefined,
      })),
    })
    await writeAuditLogInTx(tx, 'info', `Dedicated fund entry prepared: ${description}`, {
      action: 'PREPARE_DEDICATED_FUND_ENTRY',
      companyId,
      metadata: { fiscalYearId: input.fiscalYearId, tagId: tag.id, kind: input.kind, nature: target.nature, amountCents: input.amountCents, entryId: entry.id },
    })
    return { entryId: entry.id, created: true, status: 'draft' as const, kind: input.kind, amountCents: input.amountCents }
  }, TX_OPTIONS)
}
