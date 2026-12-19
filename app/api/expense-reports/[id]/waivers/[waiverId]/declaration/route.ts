import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { companyOfExpenseReport } from '@/lib/api/resources'

/** Stub: the red tests of KL-139 fail against it. */
export const GET = companyRoute({ company: fromResource(companyOfExpenseReport), permission: { entries: ['read'] } }, async () =>
  NextResponse.json({ error: 'not implemented' }, { status: 500 }),
)
