/**
 * The waiver declaration of a volunteer (abandon de frais): the PDF a
 * treasurer prints and has signed, for a posted report of a VOLUNTEER
 * claimant and an amount. Generated on demand, never stored.
 *
 * Invariants owned here:
 * - the report is looked up in the company and, for a member who only
 *   submits, among their own (visibleTo, as the report detail does);
 *   another company's report is "introuvable";
 * - only a posted report of a VOLUNTEER can be waived (409), BOI-IR-RICI-250-20
 *   §170 to 240: the volunteer waives in writing, the association keeps the
 *   declaration to support its accounts;
 * - the amount is positive, in whole cents, and at most what remains of the
 *   report (remainingCents: its total minus the waivers recorded), 400
 *   otherwise;
 * - the amount asked for is the one declared: absent, it is the remainder.
 */

import { renderToStream } from '@react-pdf/renderer'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ConflictError, NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { PDF_CONTENT_TYPE, type GeneratedFile } from '@/lib/api/download'
import { ExpenseWaiverDeclarationPDF } from '@/lib/pdf/templates/expense-waiver-declaration-pdf'
import { fileNamePart } from '@/lib/reports/export-reports.service'
import { calendarDayOf } from '@/lib/utils/date'
import { AMOUNT_ERRORS, formatCentsFr, parseAmount, parseCents } from '@/lib/utils/money'
import type { ExpenseActor } from './actor'
import { REPORT_NOT_FOUND, visibleTo } from './manage-expense-reports.service'

const AMOUNT_NOT_POSITIVE = 'Le montant abandonné doit être supérieur à 0'
const NOT_POSTED = 'La déclaration d’abandon se fait sur une note comptabilisée.'
const NOT_A_VOLUNTEER = 'Seul un bénévole peut abandonner ses frais.'

/** A waiver amount typed in euros ("12.34" or "12,34"): whole positive cents, or the French reason it is not. */
export function parseWaiverAmount(raw: string): { ok: true; cents: number } | { ok: false; error: string } {
  const parsed = parseAmount(raw, { allowNegative: true })
  if (!parsed.ok) return parsed
  if (parsed.cents === null) return { ok: false, error: AMOUNT_ERRORS.invalid }
  if (parsed.cents <= 0) return { ok: false, error: AMOUNT_NOT_POSITIVE }
  return { ok: true, cents: parsed.cents }
}

/** ?amount= in euros ("12.34" or "12,34"); absent: the remainder. */
export const WaiverDeclarationQuerySchema = z.object({ amount: z.string().optional() }).transform(({ amount }, ctx) => {
  if (amount === undefined) return { amountCents: undefined as number | undefined }
  const parsed = parseWaiverAmount(amount)
  if (!parsed.ok) {
    ctx.addIssue({ code: 'custom', message: parsed.error })
    return z.NEVER
  }
  return { amountCents: parsed.cents as number | undefined }
})
export type WaiverDeclarationQuery = z.infer<typeof WaiverDeclarationQuerySchema>

/** What can still be waived on a report: its total minus the waivers recorded. */
export function remainingCents(report: { totalCents: number; waivedCents: number }): number {
  return Math.max(0, report.totalCents - report.waivedCents)
}

async function renderPdf(document: Parameters<typeof renderToStream>[0]): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  for await (const chunk of await renderToStream(document)) {
    chunks.push(chunk instanceof Uint8Array ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks)
}

export async function generateWaiverDeclaration(companyId: string, id: string, actor: ExpenseActor, amountCents: number | undefined): Promise<GeneratedFile> {
  const [row, company] = await Promise.all([
    prisma.expenseReport.findFirst({
      where: { id, ...visibleTo(companyId, actor) },
      select: { number: true, periodStart: true, periodEnd: true, totalInclTax: true, entryId: true, waivers: { select: { amount: true } }, claimant: { select: { name: true, kind: true } } },
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
  ])
  if (!row) throw new NotFoundError(REPORT_NOT_FOUND)
  if (row.entryId === null) throw new ConflictError(NOT_POSTED)
  if (row.claimant.kind !== 'VOLUNTEER') throw new ConflictError(NOT_A_VOLUNTEER)

  const totalCents = parseCents(row.totalInclTax) ?? 0
  const waivedCents = row.waivers.reduce((sum, w) => sum + (parseCents(w.amount) ?? 0), 0)
  const remaining = remainingCents({ totalCents, waivedCents })
  const waived = amountCents ?? remaining
  if (waived > remaining) {
    throw new ValidationError(`Le montant abandonné (${formatCentsFr(waived)}) dépasse le montant restant de la note (${formatCentsFr(remaining)}).`)
  }

  const associationName = company?.name ?? ''
  const document = (
    <ExpenseWaiverDeclarationPDF
      associationName={associationName}
      volunteerName={row.claimant.name}
      reportNumber={row.number}
      periodStart={calendarDayOf(row.periodStart) as string}
      periodEnd={calendarDayOf(row.periodEnd) as string}
      totalCents={totalCents}
      amountCents={waived}
    />
  )
  return {
    content: await renderPdf(document),
    fileName: `Declaration_abandon_${row.number}_${fileNamePart(associationName)}.pdf`,
    contentType: PDF_CONTENT_TYPE,
  }
}
