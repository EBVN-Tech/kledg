/**
 * The "Fonds dédiés" axis of an association against PostgreSQL (ANC 2018-06
 * art. 132-1; skipped without the server): created once, idempotent, refused
 * for a company that is not an association, marking an axis of the same name,
 * at most one per company (service and partial unique index).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('dedicated_funds_axis')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let funds: typeof import('../funds-axis.service')
let manage: typeof import('@/lib/analytics/manage-analytics.service')

describe.skipIf(!available)('dedicated funds axis (PostgreSQL)', () => {
  let assoId: string
  let companyId: string
  let otherAssoId: string

  beforeAll(async () => {
    await prepareTestDatabase('dedicated_funds_axis')
    ;({ prisma } = await import('@/lib/prisma'))
    funds = await import('../funds-axis.service')
    manage = await import('@/lib/analytics/manage-analytics.service')
  })

  beforeEach(async () => {
    await prepareTestDatabase('dedicated_funds_axis')
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso', siren: '950000001', legalType: 'ASSOCIATION' } })).id
    otherAssoId = (await prisma.company.create({ data: { name: 'Autre asso', slug: 'autre-asso', siren: '950000002', legalType: 'ASSOCIATION' } })).id
    companyId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas', siren: '950000003', legalType: 'SAS' } })).id
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('creates the axis "Fonds dédiés" marked DEDICATED_FUNDS for an association and audits it', async () => {
    const { axis, created } = await funds.ensureDedicatedFundsAxis(assoId)
    expect(created).toBe(true)
    expect(axis.name).toBe('Fonds dédiés')
    const row = await prisma.analyticAxis.findUniqueOrThrow({ where: { id: axis.id } })
    expect(row.purpose).toBe('DEDICATED_FUNDS')
    expect(row.companyId).toBe(assoId)
    const audit = await prisma.auditLog.findFirst({ where: { companyId: assoId, action: 'ANALYTIC_AXIS_CREATE' } })
    expect(audit).not.toBeNull()
  })

  it('is idempotent: a second call returns the existing axis', async () => {
    const first = await funds.ensureDedicatedFundsAxis(assoId)
    const second = await funds.ensureDedicatedFundsAxis(assoId)
    expect(second.created).toBe(false)
    expect(second.axis.id).toBe(first.axis.id)
    expect(await prisma.analyticAxis.count({ where: { companyId: assoId } })).toBe(1)
  })

  it('stays idempotent when two calls run at once', async () => {
    const [a, b] = await Promise.all([funds.ensureDedicatedFundsAxis(assoId), funds.ensureDedicatedFundsAxis(assoId)])
    expect(a.axis.id).toBe(b.axis.id)
    expect([a.created, b.created].sort()).toEqual([false, true])
  })

  it('refuses a company that is not an association with a 409 in French', async () => {
    await expect(funds.ensureDedicatedFundsAxis(companyId)).rejects.toMatchObject({ statusCode: 409, message: 'Seule une association peut avoir un axe Fonds dédiés.' })
    expect(await prisma.analyticAxis.count({ where: { companyId } })).toBe(0)
  })

  it('marks an existing axis named "Fonds dédiés" instead of creating a second one', async () => {
    const existing = await manage.createAnalyticAxis(assoId, { name: 'Fonds dédiés', tags: ['Camp'] })
    const { axis, created } = await funds.ensureDedicatedFundsAxis(assoId)
    expect(created).toBe(false)
    expect(axis.id).toBe(existing.id)
    expect(axis.tags.map((t) => t.name)).toEqual(['Camp'])
    expect((await prisma.analyticAxis.findUniqueOrThrow({ where: { id: existing.id } })).purpose).toBe('DEDICATED_FUNDS')
    expect(await prisma.analyticAxis.count({ where: { companyId: assoId } })).toBe(1)
  })

  it('does not touch the axis of another company', async () => {
    const mine = await funds.ensureDedicatedFundsAxis(assoId)
    const theirs = await funds.ensureDedicatedFundsAxis(otherAssoId)
    expect(theirs.created).toBe(true)
    expect(theirs.axis.id).not.toBe(mine.axis.id)
  })

  it('lets the database refuse a second DEDICATED_FUNDS axis for one company, and allows plain axes beside it', async () => {
    await funds.ensureDedicatedFundsAxis(assoId)
    await expect(prisma.analyticAxis.create({ data: { companyId: assoId, name: 'Autre', purpose: 'DEDICATED_FUNDS' } })).rejects.toThrow()
    await expect(prisma.analyticAxis.create({ data: { companyId: assoId, name: 'Projets' } })).resolves.toBeTruthy()
  })

  it('keeps working once the axis is renamed', async () => {
    const { axis } = await funds.ensureDedicatedFundsAxis(assoId)
    await manage.updateAnalyticAxis(assoId, axis.id, { name: 'Mes projets' })
    const again = await funds.ensureDedicatedFundsAxis(assoId)
    expect(again.created).toBe(false)
    expect(again.axis.name).toBe('Mes projets')
  })
})
