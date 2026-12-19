import { NextResponse } from 'next/server'
import { companyRoute, fromBody, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { VolunteerRateBodySchema, listVolunteerRates, setVolunteerRate } from '@/lib/expense-reports/volunteer-mileage-rates.service'

/** GET /api/expense-reports/volunteer-mileage-rates?companyId=: the association's volunteer rates by year, newest first (none proposed by Kledg). */
export const GET = companyRoute(
  { company: fromQuery(), permission: { expenses: ['validate'] } },
  async ({ companyId }) => NextResponse.json(await listVolunteerRates(companyId), { headers: NO_CACHE_HEADERS }),
)

/** PUT /api/expense-reports/volunteer-mileage-rates { companyId, year, vehicleClass, rate, source }: sets (or replaces) the rate of a year and class. */
export const PUT = companyRoute(
  { company: fromBody(), permission: { expenses: ['validate'] }, body: VolunteerRateBodySchema },
  async ({ companyId, body }) => NextResponse.json(await setVolunteerRate(companyId, body)),
)
