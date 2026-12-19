import { NextResponse } from 'next/server'
import { companyRoute, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { DedicatedFundsQuerySchema, getDedicatedFundsOverview } from '@/lib/dedicated-funds/get-dedicated-funds-overview.service'

/** GET /api/dedicated-funds?companyId=&fiscalYearId=: the funds of an association by tag (opening, reports, utilisations, closing), or the reason a company has none. */
export const GET = companyRoute(
  { company: fromQuery(), permission: { reports: ['read'] }, query: DedicatedFundsQuerySchema },
  async ({ companyId, query }) => NextResponse.json(await getDedicatedFundsOverview(companyId, query), { headers: NO_CACHE_HEADERS }),
)
