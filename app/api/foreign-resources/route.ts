import { NextResponse } from 'next/server'
import { companyRoute, fromBody, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { CreateForeignResourceBody, createForeignResource } from '@/lib/foreign-resources/manage-foreign-resources.service'
import { ForeignResourcesQuerySchema, listForeignResources } from '@/lib/foreign-resources/list-foreign-resources.service'

/** GET /api/foreign-resources?companyId=&fiscalYearId=&entryId=: the resources received from abroad in the year, grouped by country with their totals, or the reason a company has none. With entryId, those of the entry and the amount left on it. */
export const GET = companyRoute(
  { company: fromQuery(), permission: { entries: ['read'] }, query: ForeignResourcesQuerySchema },
  async ({ companyId, query }) => NextResponse.json(await listForeignResources(companyId, query), { headers: NO_CACHE_HEADERS }),
)

/** POST /api/foreign-resources { companyId, fiscalYearId, country, nature, ... }: records a resource (201). 409 for a company or an association without a worship regime, 400 for mentions that break a rule. */
export const POST = companyRoute(
  { company: fromBody(), permission: { entries: ['create'] }, body: CreateForeignResourceBody },
  async ({ companyId, user, body }) => NextResponse.json(await createForeignResource(companyId, user.id, body), { status: 201 }),
)
