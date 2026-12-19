import { NextResponse } from 'next/server'
import { companyRoute, fromBody } from '@/lib/api/route'
import { ensureDedicatedFundsAxis } from '@/lib/dedicated-funds/funds-axis.service'

/** POST /api/dedicated-funds/axis { companyId }: the "Fonds dédiés" axis of an association, created once (201), the existing one afterwards (200). 409 for a company. */
export const POST = companyRoute({ company: fromBody(), permission: { ledger: ['manage'] } }, async ({ companyId }) => {
  const { axis, created } = await ensureDedicatedFundsAxis(companyId)
  return NextResponse.json({ axis, created }, { status: created ? 201 : 200 })
})
