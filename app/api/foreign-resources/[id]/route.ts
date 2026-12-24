import { NextResponse } from 'next/server'
import { companyRoute, fromResource } from '@/lib/api/route'
import { prisma } from '@/lib/prisma'

const company = fromResource((id) => prisma.foreignResource.findUnique({ where: { id }, select: { companyId: true } }))

export const PATCH = companyRoute({ company, permission: { entries: ['create'] } }, async () => new NextResponse(null, { status: 501 }))

export const DELETE = companyRoute({ company, permission: { entries: ['create'] } }, async () => new NextResponse(null, { status: 501 }))
