import { companyRoute, fromResource } from '@/lib/api/route'
import { downloadResponse } from '@/lib/api/download'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { companyOfExpenseReport } from '@/lib/api/resources'
import { enforceRateLimit } from '@/lib/rate-limit'
import { routeActor } from '@/lib/expense-reports/actor'
import { generateWaiverDeclaration, WaiverDeclarationQuerySchema } from '@/lib/expense-reports/waiver-declaration.service'

/**
 * GET /api/expense-reports/[id]/waiver-declaration?amount=: the volunteer's waiver declaration as a PDF (same right as
 * the report). Without `amount`, for the remaining amount. 400 for an invalid amount, 409 unless the report is posted and its claimant a volunteer.
 */
export const GET = companyRoute(
  { company: fromResource(companyOfExpenseReport), permission: { entries: ['read'] }, query: WaiverDeclarationQuerySchema },
  async (ctx) => {
    await enforceRateLimit('export', ctx.user.id)
    return downloadResponse(await generateWaiverDeclaration(ctx.companyId, ctx.params.id as string, routeActor(ctx), ctx.query.amountCents), NO_CACHE_HEADERS)
  },
)
