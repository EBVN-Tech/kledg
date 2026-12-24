import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { companyOfForeignResource } from '@/lib/api/resources'
import { UpdateForeignResourceBody, deleteForeignResource, updateForeignResource } from '@/lib/foreign-resources/manage-foreign-resources.service'

const company = fromResource(companyOfForeignResource)

/** PATCH /api/foreign-resources/[id]: changes the mentions sent, under the rules of the creation. */
export const PATCH = companyRoute(
  { company, permission: { entries: ['create'] }, body: UpdateForeignResourceBody },
  async ({ params, companyId, body }) => NextResponse.json(await updateForeignResource(companyId, params.id as string, body)),
)

/** DELETE /api/foreign-resources/[id]: removes the record (204); the entry is untouched. */
export const DELETE = companyRoute({ company, permission: { entries: ['create'] } }, async ({ params, companyId }) => {
  await deleteForeignResource(companyId, params.id as string)
  return new NextResponse(null, { status: 204 })
})
