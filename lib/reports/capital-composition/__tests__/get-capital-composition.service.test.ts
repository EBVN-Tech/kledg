/**
 * An association has no share capital: the report has no rows and says why.
 * The report of a société is covered by the database tests and compute.test.ts.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => (await import('@/lib/__tests__/helpers/prisma-mock')).prismaModuleMock())
import { prisma } from '@/lib/prisma'
import { asPrismaMock } from '@/lib/__tests__/helpers/prisma-mock'
import { getCapitalComposition } from '../get-capital-composition.service'

const db = asPrismaMock(prisma)
const REASON = "Une association n'a pas de capital social\u00a0: la composition du capital ne la concerne pas."
const FY = { id: 'fy-1', year: 2026, endDate: new Date('2026-12-31T00:00:00Z') }

describe('getCapitalComposition', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.fiscalYear.findFirst.mockResolvedValue(FY)
    db.shareholder.findMany.mockResolvedValue([])
    db.entryLine.aggregate.mockResolvedValue({ _sum: { debit: null, credit: null } })
  })

  it('returns no rows and the reason for an association', async () => {
    db.company.findUnique.mockResolvedValue({ name: 'Les Amis du Quai', siren: '123456782', legalType: 'ASSOCIATION', shareCapital: null, totalShares: null, shareNominalValue: null })

    const report = await getCapitalComposition('company-1')

    expect(report.unsupportedReason).toBe(REASON)
    expect(report.rows).toEqual([])
    expect(report.checks).toEqual([])
    expect(report.company.legalType).toBe('ASSOCIATION')
  })

  it('has no reason for a société, with its usual check when nobody holds shares', async () => {
    db.company.findUnique.mockResolvedValue({ name: 'Atelier', siren: '123456782', legalType: 'SAS', shareCapital: null, totalShares: null, shareNominalValue: null })

    const report = await getCapitalComposition('company-1')

    expect(report.unsupportedReason).toBeNull()
    expect(report.checks.join(' ')).toMatch(/Aucun actionnaire/)
  })
})
