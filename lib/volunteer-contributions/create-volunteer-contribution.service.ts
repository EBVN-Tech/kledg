/**
 * Values a contribution volontaire en nature as a draft entry of the OD
 * journal (règlement ANC 2018-06, art. 211-3): credit of an account 87 by
 * category, debit of an account 86 by use, for the same amount, so the two
 * class 8 totals stay equal. Class 8 is outside the balance sheet and the
 * result: the entry changes neither (kinds.ts has the sources).
 *
 * The entry is the only storage: hours, rate and source of the rate live in
 * its label, there is no table. The entry stays a draft until the treasurer
 * validates it, like any entry; only validated entries count.
 *
 * Follows prepare-year-end-entries.service.ts (accounts and journal created
 * when missing, fiscal year row locked so a closing never races the write)
 * but is not an inventory entry, so it does not take the year-end lock of
 * that service. An association only (409), a closed year refused (409).
 */

import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ConflictError, ClosedFiscalYearError, NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { dayToDate, isDayWithin, requireDay } from '@/lib/accounting/entry-date'
import { getActiveFiscalYear } from '@/lib/accounting/fiscal-year-utils'
import { createEntryInTx } from '@/lib/accounting/services/entry-lifecycle.service'
import { ensureAccounts, ensureJournal } from '@/lib/accounting/fiscal-year-closure/ledger'
import { lockFiscalYearRow } from '@/lib/accounting/fiscal-year-closure/lock'
import { writeAuditLogInTx } from '@/lib/audit/in-transaction'
import { centsToDecimal, formatCentsFr, parseCents, exceedsAmountColumn } from '@/lib/utils/money'
import { formatIsoDateFr, isIsoDate } from '@/lib/utils/date'
import {
  MAX_AMOUNT_CENTS,
  MAX_DESCRIPTION_LENGTH,
  MAX_HOURS_HUNDREDTHS,
  MAX_RATE_CENTS,
  MAX_SOURCE_LENGTH,
  USE_ACCOUNTS,
  VOLUNTEER_KINDS,
  isUseAccountCode,
  kindInfo,
  parseHoursHundredths,
  valueVolunteerHours,
  volunteerLabel,
  type UseAccountCode,
  type VolunteerKind,
} from './kinds'

const OD_JOURNAL = { code: 'OD', label: 'Opérations diverses' }
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 }

export const COMPANY_NOT_SUPPORTED_MESSAGE =
  "Contributions volontaires en nature non gérées pour cette société\u00a0: elles sont propres aux associations (règlement ANC 2018-06, art. 211-1)."

const amountField = z.union([z.string().max(40), z.number()]).optional()

/** POST body. Structure only: the figures are checked, with French messages, by the service. */
const VolunteerContributionInputSchema = z.object({
  fiscalYearId: z.string().max(64).optional(),
  kind: z.enum(VOLUNTEER_KINDS),
  hours: amountField,
  rate: amountField,
  source: z.string().max(500).optional(),
  amount: amountField,
  description: z.string().max(1000).optional(),
  useAccount: z.string().max(10).optional(),
  date: z.string().max(10).optional(),
})

export const CreateVolunteerContributionSchema = VolunteerContributionInputSchema.extend({ companyId: z.string().min(1).max(64) })

export type VolunteerContributionInput = z.infer<typeof VolunteerContributionInputSchema>

export interface CreatedVolunteerContribution {
  entryId: string
  fiscalYearId: string
  kind: VolunteerKind
  amountCents: number
  label: string
  date: string
  /** Account 86 debited. */
  useAccount: UseAccountCode
  /** Account 87 credited. */
  creditAccount: string
}

const fail = (field: string, message: string): never => {
  throw new ValidationError(`${field}\u00a0: ${message}`)
}

const isBlank = (value: string | number | undefined): boolean => value === undefined || (typeof value === 'string' && value.trim() === '')

function requireHours(value: string | number | undefined): number {
  const field = "Nombre d'heures"
  if (isBlank(value)) return fail(field, "indiquez le nombre d'heures.")
  const hundredths = parseHoursHundredths(value as string | number)
  if (hundredths === null) {
    const text = String(value).trim()
    return /^\d+[.,]\d{3,}$/.test(text) ? fail(field, 'deux décimales au maximum.') : fail(field, 'saisissez un nombre, par exemple 120 ou 12,5.')
  }
  if (hundredths <= 0) return fail(field, 'le nombre d\'heures doit être supérieur à zéro.')
  if (hundredths > MAX_HOURS_HUNDREDTHS) return fail(field, 'au plus 100 000 heures.')
  return hundredths
}

function requireMoney(value: string | number | undefined, field: string, blankMessage: string): number {
  if (isBlank(value)) return fail(field, blankMessage)
  const cents = parseCents(value)
  if (cents === null) {
    return fail(field, exceedsAmountColumn(value) ? 'montant trop élevé.' : 'saisissez un montant avec deux décimales au maximum, par exemple 15,00.')
  }
  if (cents <= 0) return fail(field, 'doit être supérieur à zéro.')
  return cents
}

function requireText(value: string | undefined, field: string, blankMessage: string, max: number): string {
  const text = value?.trim() ?? ''
  if (text === '') return fail(field, blankMessage)
  if (text.length > max) return fail(field, `${max} caractères au maximum.`)
  return text
}

interface Valued {
  amountCents: number
  label: string
}

/** Amount and label of the entry, refusing every figure Kledg cannot book. */
function value(input: VolunteerContributionInput): Valued {
  if (input.kind === 'benevolat') {
    const hoursHundredths = requireHours(input.hours)
    const rateCents = requireMoney(input.rate, 'Taux horaire', "indiquez le taux horaire.")
    if (rateCents > MAX_RATE_CENTS) fail('Taux horaire', "au plus 9 999,99 € de l'heure.")
    const source = requireText(input.source, 'Source du taux', "indiquez d'où vient le taux, par exemple « SMIC horaire brut 2026 ».", MAX_SOURCE_LENGTH)
    const amountCents = valueVolunteerHours(hoursHundredths, rateCents)
    if (amountCents < 1) fail('Montant valorisé', 'inférieur à 0,01 €.')
    if (amountCents > MAX_AMOUNT_CENTS) fail('Montant valorisé', `supérieur à ${formatCentsFr(MAX_AMOUNT_CENTS)}.`)
    return { amountCents, label: volunteerLabel({ kind: 'benevolat', hoursHundredths, rateCents, source }) }
  }
  const amountCents = requireMoney(input.amount, 'Montant', 'indiquez le montant.')
  if (amountCents > MAX_AMOUNT_CENTS) fail('Montant', `supérieur à ${formatCentsFr(MAX_AMOUNT_CENTS)}.`)
  const description = requireText(input.description, 'Description', 'décrivez la prestation ou le bien reçu.', MAX_DESCRIPTION_LENGTH)
  return { amountCents, label: volunteerLabel({ kind: input.kind, description }) }
}

function useAccountOf(input: VolunteerContributionInput): UseAccountCode {
  const info = kindInfo(input.kind)
  if (info.useIsFixed || input.useAccount === undefined) return info.defaultUseAccount
  if (!isUseAccountCode(input.useAccount)) {
    return fail('Destination', `choisissez l'un des comptes ${USE_ACCOUNTS.map((a) => a.code).join(', ')}.`)
  }
  return input.useAccount
}

async function resolveFiscalYearId(companyId: string, requested: string | undefined): Promise<string> {
  if (requested) return requested
  const active = await getActiveFiscalYear(companyId)
  if (!active) throw new NotFoundError('Aucun exercice ouvert pour cette association.')
  return active.id
}

export async function createVolunteerContribution(companyId: string, input: VolunteerContributionInput): Promise<CreatedVolunteerContribution> {
  const fiscalYearId = await resolveFiscalYearId(companyId, input.fiscalYearId)

  const created = await prisma.$transaction(async (tx) => {
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
    if (!company) throw new NotFoundError('Société introuvable')
    if (company.legalType !== 'ASSOCIATION') throw new ConflictError(COMPANY_NOT_SUPPORTED_MESSAGE)

    const locked = await lockFiscalYearRow(tx, fiscalYearId, companyId)
    if (!locked) throw new NotFoundError('Exercice introuvable pour cette société.')
    if (locked.closed) throw new ClosedFiscalYearError(locked.year)

    const { amountCents, label } = value(input)
    const useAccount = useAccountOf(input)
    const start = requireDay(locked.startDate)
    const end = requireDay(locked.endDate)
    const day = input.date === undefined || input.date === '' ? end : input.date
    if (!isIsoDate(day)) fail('Date', 'utilisez le format AAAA-MM-JJ.')
    if (!isDayWithin(day, start, end)) fail('Date', `la date doit être dans l'exercice, du ${formatIsoDateFr(start)} au ${formatIsoDateFr(end)}.`)

    const info = kindInfo(input.kind)
    const useLabel = USE_ACCOUNTS.find((a) => a.code === useAccount)!.label
    const journal = await ensureJournal(tx, companyId, OD_JOURNAL)
    const accountIds = await ensureAccounts(tx, companyId, fiscalYearId, [
      { code: useAccount, label: useLabel },
      { code: info.creditAccount, label: info.creditLabel },
    ])
    const amount = centsToDecimal(amountCents)
    const entry = await createEntryInTx(tx, {
      companyId,
      fiscalYearId,
      journalId: journal.id,
      date: dayToDate(day),
      description: label,
      status: 'draft',
      lines: [
        { accountId: accountIds.get(useAccount) as string, debit: amount, credit: '0', description: label },
        { accountId: accountIds.get(info.creditAccount) as string, debit: '0', credit: amount, description: label },
      ],
    })
    await writeAuditLogInTx(tx, 'info', `Contribution volontaire en nature valued: ${label}`, {
      action: 'VOLUNTEER_CONTRIBUTION_CREATE',
      companyId,
      metadata: { entryId: entry.id, fiscalYearId, kind: input.kind, amountCents, useAccount, creditAccount: info.creditAccount },
    })
    return { entryId: entry.id, fiscalYearId, kind: input.kind, amountCents, label, date: day, useAccount, creditAccount: info.creditAccount }
  }, TX_OPTIONS)

  return created
}
