import { NextResponse } from 'next/server'
import { companyRoute, fromBody, fromQuery } from '@/lib/api/route'
import { NO_CACHE_HEADERS } from '@/lib/api/cache-headers'
import { CreateVolunteerContributionSchema, createVolunteerContribution } from '@/lib/volunteer-contributions/create-volunteer-contribution.service'
import { VolunteerContributionsQuerySchema, listVolunteerContributions } from '@/lib/volunteer-contributions/list-volunteer-contributions.service'

/** GET /api/volunteer-contributions?companyId=&fiscalYearId=: the entries of the year on accounts 86 and 87 with the two totals, or the reason a company has none. */
export const GET = companyRoute(
  { company: fromQuery(), permission: { entries: ['read'] }, query: VolunteerContributionsQuerySchema },
  async ({ companyId, query }) => NextResponse.json(await listVolunteerContributions(companyId, query), { headers: NO_CACHE_HEADERS }),
)

/** POST /api/volunteer-contributions { companyId, kind, ... }: values a contribution as a draft OD entry (201). 409 for a company or a closed year, 400 for figures Kledg cannot book. */
export const POST = companyRoute(
  { company: fromBody(), permission: { entries: ['create'] }, body: CreateVolunteerContributionSchema },
  async ({ companyId, body }) => {
    const { companyId: _companyId, ...input } = body
    return NextResponse.json(await createVolunteerContribution(companyId, input), { status: 201 })
  },
)
