import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { companyOfExpenseReport } from '@/lib/api/resources'
import { routeActor } from '@/lib/expense-reports/actor'
import { listExpenseWaivers, recordExpenseWaiver, waiverFormInput } from '@/lib/expense-reports/expense-waiver.service'

/** GET /api/expense-reports/[id]/waivers: what remains to waive, the waivers recorded and the warnings (stub). */
export const GET = companyRoute({ company: fromResource(companyOfExpenseReport), permission: { entries: ['read'] } }, async (ctx) =>
  NextResponse.json(await listExpenseWaivers(ctx.companyId, ctx.params.id as string, routeActor(ctx)), { headers: NO_CACHE_HEADERS }),
)

/** POST /api/expense-reports/[id]/waivers (multipart: amount, date, declaration): records a waiver (stub). */
export const POST = companyRoute(
  { company: fromResource(companyOfExpenseReport), permission: { expenses: ['validate'], entries: ['create', 'validate'] }, multipart: true },
  async (ctx) => NextResponse.json(await recordExpenseWaiver(ctx.companyId, ctx.params.id as string, await waiverFormInput(await ctx.request.formData()), { userId: ctx.user.id }), { status: 201 }),
)
