import { NextResponse } from 'next/server'
import { companyRoute, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'

export const GET = companyRoute({ company: fromQuery(), permission: { banking: ['read'] } }, async () =>
  NextResponse.json({ payouts: [] }, { headers: NO_CACHE_HEADERS }),
)
