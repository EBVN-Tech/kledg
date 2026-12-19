import { NextResponse } from 'next/server'
import { companyRoute, fromBody } from '@/lib/api/route'
import { PrepareFundEntrySchema } from '@/lib/dedicated-funds/prepare-fund-entry.service'

export const POST = companyRoute({ company: fromBody(), permission: { entries: ['create'] }, body: PrepareFundEntrySchema }, async () => NextResponse.json({}, { status: 200 }))
