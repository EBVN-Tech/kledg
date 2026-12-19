/** Stub: the red tests run against it (replaced by the implementation in the next commit). */

export const VOLUNTEER_VEHICLE_CLASSES = ['CAR', 'TWO_WHEELER'] as const
export type VolunteerVehicleClass = (typeof VOLUNTEER_VEHICLE_CLASSES)[number]
export const VOLUNTEER_VEHICLE_LABELS: Record<VolunteerVehicleClass, string> = { CAR: '', TWO_WHEELER: '' }
export const MAX_VOLUNTEER_RATE_MILLI = 0
export const MIN_RATE_YEAR = 0
export const SOURCE_MAX_LENGTH = 0
export const maxRateYear = (_now: Date = new Date()): number => 0
export const RATE_MESSAGES = { year: '', yearRange: (_max: number) => '', notNumber: '', notPositive: '', decimals: '', tooHigh: '', sourceMissing: '', sourceTooLong: '', vehicleClass: '', associationOnly: '' }
export type RateResult = { ok: true; rateMilli: number } | { ok: false; error: string }
export const rateMilliOf = (_rate: number): RateResult => ({ ok: false, error: '' })
export const parseRateText = (_text: string): RateResult => ({ ok: false, error: '' })
export const formatRate = (_rateMilli: number): string => ''
export const yearError = (_year: unknown, _now: Date = new Date()): string | null => 'stub'
export const sourceError = (_source: string): string | null => 'stub'
