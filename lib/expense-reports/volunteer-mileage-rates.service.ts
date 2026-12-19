/** Stub: the red tests run against it (replaced by the implementation in the next commit). */

import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import type { prisma } from '@/lib/prisma'
import type { VolunteerVehicleClass } from './volunteer-mileage-rate-rules'

type Db = Prisma.TransactionClient | typeof prisma

export const VolunteerRateBodySchema = z.object({ year: z.number(), vehicleClass: z.string(), rate: z.number(), source: z.string() })
export type VolunteerRateInput = z.infer<typeof VolunteerRateBodySchema>
export interface VolunteerRate {
  year: number
  vehicleClass: VolunteerVehicleClass
  rateMilli: number
  rate: number
  source: string
}
export async function listVolunteerRates(_companyId: string): Promise<{ years: Array<{ year: number; rates: VolunteerRate[] }> }> {
  return { years: [{ year: 0, rates: [] }] }
}
export async function setVolunteerRate(_companyId: string, _input: VolunteerRateInput): Promise<VolunteerRate> {
  return { year: 0, vehicleClass: 'CAR', rateMilli: 0, rate: 0, source: '' }
}
export async function volunteerRatesOf(_db: Db, _companyId: string, _years: number[]): Promise<Map<string, { rateMilli: number; source: string }>> {
  return new Map()
}
