import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { fileResponseHeaders } from '@/lib/api/files'
import { companyOfExpenseReport } from '@/lib/api/resources'
import { routeActor } from '@/lib/expense-reports/actor'
import { readWaiverDeclaration } from '@/lib/expense-reports/expense-waiver.service'

/**
 * GET /api/expense-reports/[id]/waivers/[waiverId]/declaration: the signed declaration of a waiver, inline with its
 * content type (PDF, JPEG or PNG), for whoever reads the report (same right as GET .../waivers). 404 for a waiver of
 * another report or of another company.
 */
export const GET = companyRoute({ company: fromResource(companyOfExpenseReport), permission: { entries: ['read'] } }, async (ctx) => {
  const file = await readWaiverDeclaration(ctx.companyId, ctx.params.id as string, ctx.params.waiverId as string, routeActor(ctx))
  return new NextResponse(new Uint8Array(file.bytes), { headers: fileResponseHeaders(file.contentType, file.fileName) })
})
