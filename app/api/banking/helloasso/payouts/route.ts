import { NextResponse } from 'next/server'
import { companyRoute, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { listHelloAssoPayouts } from '@/lib/banking/helloasso-lettering.service'

/**
 * GET /api/banking/helloasso/payouts?companyId=
 * The HelloAsso payouts, newest first, and where the lettering of each stands
 * (lib/banking/helloasso-lettering.service.ts).
 */
export const GET = companyRoute(
  { company: fromQuery(), permission: { banking: ['read'] } },
  async ({ companyId }) => NextResponse.json(await listHelloAssoPayouts(companyId), { headers: NO_CACHE_HEADERS }),
)
