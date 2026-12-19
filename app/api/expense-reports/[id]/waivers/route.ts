import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { companyOfExpenseReport } from '@/lib/api/resources'
import { routeActor } from '@/lib/expense-reports/actor'
import { listExpenseWaivers, recordExpenseWaiver, waiverInputOf } from '@/lib/expense-reports/expense-waiver.service'

/**
 * GET /api/expense-reports/[id]/waivers: what remains to waive on the report, the waivers recorded (amount, date,
 * entry number, declaration file) and the warnings (same right as the report).
 */
export const GET = companyRoute({ company: fromResource(companyOfExpenseReport), permission: { entries: ['read'] } }, async (ctx) =>
  NextResponse.json(await listExpenseWaivers(ctx.companyId, ctx.params.id as string, routeActor(ctx)), { headers: NO_CACHE_HEADERS }),
)

/**
 * POST /api/expense-reports/[id]/waivers (multipart: amount in euros, date yyyy-mm-dd, declaration file PDF, JPEG or PNG):
 * records the waiver of a volunteer on a posted report as a validated entry (4681 debit, 75412 credit), and letters the
 * report once it is fully waived (lib/expense-reports/expense-waiver.service.ts). 400 for an invalid amount, date or
 * file, 409 when the report cannot be waived.
 */
export const POST = companyRoute(
  // The wrapper caps the body at the upload limit before the form is parsed.
  { company: fromResource(companyOfExpenseReport), permission: { expenses: ['validate'], entries: ['create', 'validate'] }, multipart: true },
  async (ctx) => {
    const input = await waiverInputOf(await ctx.request.formData())
    return NextResponse.json(await recordExpenseWaiver(ctx.companyId, ctx.params.id as string, input, { userId: ctx.user.id }), { status: 201 })
  },
)
