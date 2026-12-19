/**
 * Rules of the volunteer mileage rates (taux au km des bénévoles), shared by
 * the API (volunteer-mileage-rates.service.ts) and the settings form, so the
 * two never word a refusal differently. Pure module without imports: usable
 * in client components (the service pulls Prisma, this does not).
 *
 * Source of the rule: no official scale of volunteer mileage allowances is
 * published since loi 2022-1157 du 16 août 2022, art. 21 (CGI art. 200 refers
 * to the salaried scale, mileage-scale.ts). Owner decision of 2026-12-18
 * (plan Q26): the association sets its own rates, year by year and class of
 * vehicle, with their source. Kledg never proposes or pre-fills a value.
 *
 * A rate is kept in thousandths of a euro per km, like mileage-scale.ts: an
 * integer, never a float. Bounds not set by the plan (owner to confirm): a
 * cap of 10 € per km, so that 335 typed for 0,335 is refused, and years from
 * 2000 to next year.
 */

export const VOLUNTEER_VEHICLE_CLASSES = ['CAR', 'TWO_WHEELER'] as const
export type VolunteerVehicleClass = (typeof VOLUNTEER_VEHICLE_CLASSES)[number]

export const VOLUNTEER_VEHICLE_LABELS: Record<VolunteerVehicleClass, string> = {
  CAR: 'Voiture',
  TWO_WHEELER: 'Deux-roues (moto, scooter, cyclomoteur)',
}

/** Thousandths of a euro per km: 10 € per km. */
export const MAX_VOLUNTEER_RATE_MILLI = 10_000
export const MIN_RATE_YEAR = 2000
export const SOURCE_MAX_LENGTH = 255

/** Last year a rate can be set for: next year, for the scale voted in advance. */
export const maxRateYear = (now: Date = new Date()): number => now.getUTCFullYear() + 1

const MILLI_PER_EURO = 1000

/** The rate as shown: 2 to 3 decimals, French comma, never rounded (335 gives 0,335, 500 gives 0,50). */
export function formatRate(rateMilli: number): string {
  const decimals = String(rateMilli % MILLI_PER_EURO).padStart(3, '0')
  return `${Math.floor(rateMilli / MILLI_PER_EURO)},${decimals.endsWith('0') ? decimals.slice(0, 2) : decimals}`
}

export const RATE_MESSAGES = {
  year: 'Saisissez une année à quatre chiffres, par exemple 2026.',
  yearRange: (max: number) => `Saisissez une année entre ${MIN_RATE_YEAR} et ${max}.`,
  notNumber: 'Saisissez un taux en euros, par exemple 0,335.',
  notPositive: 'Le taux doit être supérieur à 0.',
  decimals: 'Le taux ne peut pas avoir plus de 3 décimales.',
  tooHigh: `Le taux ne peut pas dépasser ${formatRate(MAX_VOLUNTEER_RATE_MILLI)} € par km.`,
  sourceMissing: 'Indiquez la source de ce taux.',
  sourceTooLong: `La source ne peut pas dépasser ${SOURCE_MAX_LENGTH} caractères.`,
  vehicleClass: 'Choisissez le type de véhicule\u00a0: voiture ou deux-roues.',
  associationOnly: 'Le barème des bénévoles est réservé aux associations.',
} as const

export type RateResult = { ok: true; rateMilli: number } | { ok: false; error: string }

/**
 * Relative tolerance of the floating point noise of a 3 decimal rate
 * (0.29 * 1000 = 290.00000000000006). Far below the smallest real fourth
 * decimal (1e-4 euro = 0.1 thousandth), so a rate is never rounded silently.
 */
const NOISE = 1e-12

/** The rate (euros per km, at most 3 decimals) in thousandths of a euro, or why it is refused. */
export function rateMilliOf(rate: number): RateResult {
  if (!Number.isFinite(rate)) return { ok: false, error: RATE_MESSAGES.notNumber }
  if (rate <= 0) return { ok: false, error: RATE_MESSAGES.notPositive }
  const scaled = rate * MILLI_PER_EURO
  const rateMilli = Math.round(scaled)
  // A rate under half a thousandth rounds to 0: it has more than 3 decimals, and the database refuses 0
  if (rateMilli < 1 || Math.abs(scaled - rateMilli) > NOISE * Math.max(1, scaled)) return { ok: false, error: RATE_MESSAGES.decimals }
  if (rateMilli > MAX_VOLUNTEER_RATE_MILLI) return { ok: false, error: RATE_MESSAGES.tooHigh }
  return { ok: true, rateMilli }
}

const RATE_TEXT = /^-?(\d+([.,]\d*)?|[.,]\d+)$/

/** A rate typed by a user ("0,335" or "0.335"), read like rateMilliOf reads a number. */
export function parseRateText(text: string): RateResult {
  const trimmed = text.trim()
  if (!RATE_TEXT.test(trimmed)) return { ok: false, error: RATE_MESSAGES.notNumber }
  return rateMilliOf(Number(trimmed.replace(',', '.')))
}

/** Why a year is refused, null when it is fine. */
export function yearError(year: unknown, now: Date = new Date()): string | null {
  if (typeof year !== 'number' || !Number.isInteger(year)) return RATE_MESSAGES.year
  const max = maxRateYear(now)
  return year < MIN_RATE_YEAR || year > max ? RATE_MESSAGES.yearRange(max) : null
}

/** Why a source is refused (blank, or over 255 characters once trimmed), null when it is fine. */
export function sourceError(source: string): string | null {
  const trimmed = source.trim()
  if (trimmed === '') return RATE_MESSAGES.sourceMissing
  return trimmed.length > SOURCE_MAX_LENGTH ? RATE_MESSAGES.sourceTooLong : null
}

/** The class of rate of a trip's vehicle: a car, or a two-wheeler (moto and cyclomoteur alike). */
export function volunteerClassOf(vehicle: 'CAR' | 'MOTORCYCLE' | 'MOPED' | null | undefined): VolunteerVehicleClass {
  return vehicle === 'MOTORCYCLE' || vehicle === 'MOPED' ? 'TWO_WHEELER' : 'CAR'
}

const CLASS_IN_SENTENCE: Record<VolunteerVehicleClass, string> = { CAR: 'voiture', TWO_WHEELER: 'deux-roues' }

/** The class as the trip sentences name it: « voiture » or « deux-roues ». */
export const volunteerClassName = (vehicleClass: VolunteerVehicleClass): string => CLASS_IN_SENTENCE[vehicleClass]

/**
 * Why a volunteer's trip is refused when its year has no rate for the class
 * (plan Q25). One sentence for the 400 of the service and for the editor, so
 * the two never differ.
 */
export function missingRateMessage(year: number, vehicleClass: VolunteerVehicleClass): string {
  return `Aucun taux au km des bénévoles n’est saisi pour ${year} (${CLASS_IN_SENTENCE[vehicleClass]}). Ajoutez-le dans les réglages des notes de frais, carte « Barème des bénévoles ».`
}
