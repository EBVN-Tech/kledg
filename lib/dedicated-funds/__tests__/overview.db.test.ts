/**
 * What GET /api/dedicated-funds returns to the page (skipped without the
 * server): the refusal of a company, the fiscal years of the selector, the
 * year read (the active one by default) and the funds of an association.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('dedicated_funds_overview')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let overview: typeof import('../get-dedicated-funds-overview.service')
let axisService: typeof import('../funds-axis.service')

describe.skipIf(!available)('dedicated funds overview (PostgreSQL)', () => {
  let assoId: string
  let companyId: string
  let closedYearId: string
  let openYearId: string

  beforeAll(async () => {
    await prepareTestDatabase('dedicated_funds_overview')
    ;({ prisma } = await import('@/lib/prisma'))
    overview = await import('../get-dedicated-funds-overview.service')
    axisService = await import('../funds-axis.service')
  })

  beforeEach(async () => {
    await prepareTestDatabase('dedicated_funds_overview')
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso', siren: '970000001', legalType: 'ASSOCIATION' } })).id
    companyId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas', siren: '970000002', legalType: 'SAS' } })).id
    closedYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') } })).id
    openYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })).id
    await prisma.fiscalYear.update({ where: { id: closedYearId }, data: { isClosed: true, closedAt: new Date('2026-02-01T00:00:00Z') } })
    await prisma.fiscalYear.create({ data: { companyId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('refuses a company with the reason of the page, no fiscal year and no report', async () => {
    const result = await overview.getDedicatedFundsOverview(companyId)
    expect(result.unsupportedReason).toBe('Les fonds dédiés sont propres aux associations (règlement ANC 2018-06, art. 132-1). Cette société n\'est pas une association.')
    expect(result.fiscalYears).toEqual([])
    expect(result.report).toBeNull()
  })

  it('lists the fiscal years, latest first, and reads the active one by default', async () => {
    const result = await overview.getDedicatedFundsOverview(assoId)
    expect(result.unsupportedReason).toBeNull()
    expect(result.fiscalYears.map((y) => y.year)).toEqual([2026, 2025])
    expect(result.report?.fiscalYear.id).toBe(openYearId)
    expect(result.report?.axis).toBeNull()
  })

  it('reads the fiscal year asked and gives the funds axis once created', async () => {
    await axisService.ensureDedicatedFundsAxis(assoId)
    const result = await overview.getDedicatedFundsOverview(assoId, { fiscalYearId: closedYearId })
    expect(result.report?.fiscalYear.id).toBe(closedYearId)
    expect(result.report?.axis?.name).toBe('Fonds dédiés')
  })

  it('answers 404 for a fiscal year of another company', async () => {
    const foreign = await prisma.fiscalYear.findFirstOrThrow({ where: { companyId } })
    await expect(overview.getDedicatedFundsOverview(assoId, { fiscalYearId: foreign.id })).rejects.toMatchObject({ statusCode: 404 })
  })

  it('has no report for an association without fiscal year', async () => {
    const empty = await prisma.company.create({ data: { name: 'Neuve', slug: 'neuve', siren: '970000003', legalType: 'ASSOCIATION' } })
    const result = await overview.getDedicatedFundsOverview(empty.id)
    expect(result.fiscalYears).toEqual([])
    expect(result.report).toBeNull()
    expect(result.unsupportedReason).toBeNull()
  })
})
