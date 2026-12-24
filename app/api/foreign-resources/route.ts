import { NextResponse } from 'next/server'
import { companyRoute, fromBody, fromQuery } from '@/lib/api/route'

export const GET = companyRoute({ company: fromQuery(), permission: { entries: ['read'] } }, async () => new NextResponse(null, { status: 501 }))

export const POST = companyRoute({ company: fromBody(), permission: { entries: ['create'] } }, async () => new NextResponse(null, { status: 501 }))
