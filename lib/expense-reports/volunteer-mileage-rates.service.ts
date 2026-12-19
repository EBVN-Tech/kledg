/**
 * Volunteer mileage rates (taux au km des bénévoles) of an association: one
 * rate per year and class of vehicle (voiture, deux-roues), set by the
 * administrator with its source, in thousandths of a euro per km.
 *
 * Source of the rule: no official scale of volunteer mileage allowances is
 * published since loi 2022-1157 du 16 août 2022, art. 21 (CGI art. 200 refers
 * to the salaried scale, mileage-scale.ts). Owner decision of 2026-12-18
 * (plan Q26): the association sets its own rates. Kledg never pre-fills or
 * proposes one: a year without rate has none, and the trip of a volunteer
 * that year is refused (next sub-issue, through volunteerRatesOf).
 *
 * Invariants owned here:
 * - one rate per (company, year, class); setting it again replaces it
 *   (volunteer_mileage_rates_companyId_year_vehicleClass_key);
 * - only an association has them (a company gets « réservé aux
 *   associations »), and a company never reads or writes another's (the
 *   queries are scoped by companyId, the table has row level security);
 * - the rate is an integer above 0 (also checked by the database), the
 *   rules and their French messages are in volunteer-mileage-rate-rules.ts,
 *   shared with the settings form.
 */

import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { NotFoundError, ValidationError } from '@/lib/accounting/errors'
import { writeAuditLog } from '@/lib/audit'
import {
  RATE_MESSAGES,
  VOLUNTEER_VEHICLE_CLASSES,
  rateMilliOf,
  sourceError,
  yearError,
  type VolunteerVehicleClass,
} from './volunteer-mileage-rate-rules'

type Db = Prisma.TransactionClient | typeof prisma

/** Body of PUT /api/expense-reports/volunteer-mileage-rates. */
export const VolunteerRateBodySchema = z.object({
  year: z.number({ error: RATE_MESSAGES.year }).superRefine((year, ctx) => {
    const error = yearError(year)
    if (error) ctx.addIssue({ code: 'custom', message: error })
  }),
  vehicleClass: z.enum(VOLUNTEER_VEHICLE_CLASSES, { error: RATE_MESSAGES.vehicleClass }),
  rate: z.number({ error: RATE_MESSAGES.notNumber }).superRefine((rate, ctx) => {
    const result = rateMilliOf(rate)
    if (!result.ok) ctx.addIssue({ code: 'custom', message: result.error })
  }),
  source: z
    .string({ error: RATE_MESSAGES.sourceMissing })
    .trim()
    .superRefine((source, ctx) => {
      const error = sourceError(source)
      if (error) ctx.addIssue({ code: 'custom', message: error })
    }),
})
export type VolunteerRateInput = z.infer<typeof VolunteerRateBodySchema>

export interface VolunteerRate {
  year: number
  vehicleClass: VolunteerVehicleClass
  /** Thousandths of a euro per km. */
  rateMilli: number
  /** Euros per km, for display and the API. */
  rate: number
  source: string
}

const SELECT = { year: true, vehicleClass: true, rateMilli: true, source: true } satisfies Prisma.VolunteerMileageRateSelect

type Row = Prisma.VolunteerMileageRateGetPayload<{ select: typeof SELECT }>

function toRate(row: Row): VolunteerRate {
  return { year: row.year, vehicleClass: row.vehicleClass as VolunteerVehicleClass, rateMilli: row.rateMilli, rate: row.rateMilli / 1000, source: row.source }
}

async function assertAssociation(db: Db, companyId: string) {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (!company) throw new NotFoundError('Société introuvable')
  if (company.legalType !== 'ASSOCIATION') throw new ValidationError(RATE_MESSAGES.associationOnly)
}

/** The rates of the association by year, newest first (an empty list when none: Kledg proposes no value). */
export async function listVolunteerRates(companyId: string): Promise<{ years: Array<{ year: number; rates: VolunteerRate[] }> }> {
  await assertAssociation(prisma, companyId)
  const rows = await prisma.volunteerMileageRate.findMany({
    where: { companyId },
    select: SELECT,
    orderBy: [{ year: 'desc' }, { vehicleClass: 'asc' }],
    take: 1000,
  })
  const years = new Map<number, VolunteerRate[]>()
  for (const row of rows) years.set(row.year, [...(years.get(row.year) ?? []), toRate(row)])
  return { years: [...years].map(([year, rates]) => ({ year, rates })) }
}

/** Sets the rate of a year and class, replacing the one already there. */
export async function setVolunteerRate(companyId: string, input: VolunteerRateInput): Promise<VolunteerRate> {
  await assertAssociation(prisma, companyId)
  const result = rateMilliOf(input.rate)
  if (!result.ok) throw new ValidationError(result.error)
  const key = { companyId, year: input.year, vehicleClass: input.vehicleClass }
  const row = await prisma.volunteerMileageRate.upsert({
    where: { companyId_year_vehicleClass: key },
    create: { ...key, rateMilli: result.rateMilli, source: input.source },
    update: { rateMilli: result.rateMilli, source: input.source },
    select: SELECT,
  })
  await writeAuditLog('info', `Volunteer mileage rate set: ${input.year} ${input.vehicleClass}`, {
    action: 'SET_VOLUNTEER_MILEAGE_RATE',
    companyId,
    metadata: { year: input.year, vehicleClass: input.vehicleClass, rateMilli: result.rateMilli },
  })
  return toRate(row)
}

/**
 * The rates of some years for the trips of a volunteer, keyed `<year>:<class>`.
 * A year or class missing from the map has no rate: the caller refuses the
 * trip, it never falls back to the salaried scale.
 */
export async function volunteerRatesOf(db: Db, companyId: string, years: number[]): Promise<Map<string, { rateMilli: number; source: string }>> {
  const rows = await db.volunteerMileageRate.findMany({ where: { companyId, year: { in: years } }, select: SELECT })
  return new Map(rows.map((row) => [`${row.year}:${row.vehicleClass}`, { rateMilli: row.rateMilli, source: row.source }]))
}
