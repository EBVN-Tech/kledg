import { NextResponse } from 'next/server'
import { companyRoute, fromBody } from '@/lib/api/route'
import { PrepareFundEntrySchema, prepareFundEntry } from '@/lib/dedicated-funds/prepare-fund-entry.service'

/** POST /api/dedicated-funds/entries { companyId, fiscalYearId, tagId, kind, amountCents }: the draft entry of a report or a utilisation of a dedicated fund (201), or the entry the year already holds for it (200). */
export const POST = companyRoute({ company: fromBody(), permission: { entries: ['create'] }, body: PrepareFundEntrySchema }, async ({ companyId, body }) => {
  const result = await prepareFundEntry(companyId, body)
  return NextResponse.json(result, { status: result.created ? 201 : 200 })
})
