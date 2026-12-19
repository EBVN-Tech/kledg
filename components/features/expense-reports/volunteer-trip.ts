import { formatRate, missingRateMessage, volunteerClassOf, type VolunteerVehicleClass } from '@/lib/expense-reports/volunteer-mileage-rate-rules'

/**
 * What the editor says about a trip of a volunteer (UX spec of KL-137): the
 * rate it applies, the amount, or why it cannot compute one. Pure, so the
 * states are decided in one place and the component only renders them. The
 * amount is never recomputed here: it comes from lib/expense-reports/amounts.ts,
 * the code the server runs.
 */

export interface VolunteerRate {
  rateMilli: number
  source: string
}

export type VolunteerRatesState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; rates: ReadonlyMap<string, VolunteerRate> }

/** Key of a rate in the map, as volunteerRatesOf keys it. */
export const rateKey = (year: number, vehicleClass: VolunteerVehicleClass) => `${year}:${vehicleClass}`

/**
 * The claimant of the report as far as the trip lines are concerned: a
 * volunteer, not a volunteer, not known yet (the claimants are loading) or
 * not known at all (they did not load: no layout is guessed, a salaried one
 * would ask a volunteer for a fiscal power).
 */
export type ClaimantMode = 'volunteer' | 'pending' | 'unknown' | 'other'

export interface TripFacts {
  date: string
  vehicleType: 'CAR' | 'MOTORCYCLE' | 'MOPED'
  distanceKm: string
}

interface KnownRate {
  year: number
  vehicleClass: VolunteerVehicleClass
  rateMilli: number
  source: string
}

export type VolunteerTripView =
  | { kind: 'computing' }
  | { kind: 'uncomputed' }
  | { kind: 'refused'; message: string }
  | ({ kind: 'rate' } & KnownRate)
  | ({ kind: 'amount'; distanceKm: number; cents: number } & KnownRate)

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * @param amountCents the amount of the trip as amounts.ts computed it with the rate of the line
 */
export function volunteerTripView(trip: TripFacts, mode: Exclude<ClaimantMode, 'other'>, state: VolunteerRatesState, amountCents: number): VolunteerTripView {
  if (mode === 'pending' || (mode === 'volunteer' && state.status === 'loading')) return { kind: 'computing' }
  if (mode === 'unknown' || state.status !== 'ready' || !DAY.test(trip.date)) return { kind: 'uncomputed' }
  const year = Number(trip.date.slice(0, 4))
  const vehicleClass = volunteerClassOf(trip.vehicleType)
  const rate = state.rates.get(rateKey(year, vehicleClass))
  if (!rate) return { kind: 'refused', message: missingRateMessage(year, vehicleClass) }
  const known = { year, vehicleClass, rateMilli: rate.rateMilli, source: rate.source }
  const distanceKm = Number(trip.distanceKm)
  return distanceKm > 0 ? { kind: 'amount', ...known, distanceKm, cents: amountCents } : { kind: 'rate', ...known }
}

const PER_KM = '\u00a0€\u00a0/\u00a0km'

/** « 0,335 € / km », the rate as the settings card shows it. */
export const ratePerKm = (rateMilli: number) => `${formatRate(rateMilli)}${PER_KM}`

/** The trip counts in the totals only with an amount: a rate known (even for no distance yet) is computed. */
export const isUncounted = (view: VolunteerTripView) => view.kind === 'computing' || view.kind === 'uncomputed' || view.kind === 'refused'
