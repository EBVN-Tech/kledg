/**
 * An association is not subject to corporate tax (BOI-IS-CHAMP-10-50-10-10):
 * the legal form decides before the recorded regime, with or without a
 * fiscal year, and the simple home estimate is null.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const loadDeadlineContext = vi.fn()
vi.mock('@/lib/deadlines/load-deadlines.service', () => ({ loadDeadlineContext: (...args: unknown[]) => loadDeadlineContext(...args) }))

vi.mock('@/lib/prisma', async () => (await import('@/lib/__tests__/helpers/prisma-mock')).prismaModuleMock())

import { prisma } from '@/lib/prisma'
import { asPrismaMock } from '@/lib/__tests__/helpers/prisma-mock'
import { corporateTaxStatusOf, estimateCorporateTax, loadCorporateTax } from '../load-corporate-tax.service'

const NOW = new Date('2027-02-10T10:00:00Z')
const FY = { id: 'fy26', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', isClosed: false }

function company(legalType: string | null, corporateTaxRegime: string | null) {
  return { legalType, vatRegime: null, isVatExempt: true, corporateTaxRegime, foundationDate: '2020-01-01', regimeHistory: [] }
}

function context(legalType: string | null, corporateTaxRegime: string | null, fiscalYears: unknown[]) {
  return { company: company(legalType, corporateTaxRegime), fiscalYears }
}

const db = asPrismaMock(prisma)

beforeEach(() => {
  loadDeadlineContext.mockReset()
  db.corporateTaxReturn.findMany.mockResolvedValue([])
})

describe('corporateTaxStatusOf, association', () => {
  it('is not subject even with a normal or simplified regime recorded', () => {
    for (const regime of [null, 'normal', 'simplified', 'income_tax', 'micro']) {
      expect(corporateTaxStatusOf(company('ASSOCIATION', regime), FY)).toEqual({ status: 'not-subject' })
    }
  })

  it('still asks the regime of a company at IS, and keeps the company at IR not subject', () => {
    expect(corporateTaxStatusOf(company('SARL', 'simplified'), FY)).toEqual({ status: 'ready', regime: 'simplified' })
    expect(corporateTaxStatusOf(company('SARL', null), FY)).toEqual({ status: 'missing-regime' })
    expect(corporateTaxStatusOf(company('EI', null), FY)).toEqual({ status: 'not-subject' })
  })
})

describe('loadCorporateTax, association', () => {
  it('returns not-subject with the association reason, with a fiscal year and a regime recorded', async () => {
    loadDeadlineContext.mockResolvedValue(context('ASSOCIATION', 'simplified', [FY]))
    const view = await loadCorporateTax('c1', {}, { now: NOW })
    expect(view).toMatchObject({ status: 'not-subject', notSubjectReason: 'association', computation: null, fiscalYear: null })
  })

  it('returns not-subject, not no-fiscal-year, for an association without fiscal year', async () => {
    loadDeadlineContext.mockResolvedValue(context('ASSOCIATION', null, []))
    const view = await loadCorporateTax('c1', { fiscalYearId: 'fy26' }, { now: NOW })
    expect(view).toMatchObject({ status: 'not-subject', notSubjectReason: 'association' })
  })

  it('keeps the income-tax reason for a company at IR', async () => {
    loadDeadlineContext.mockResolvedValue(context('EI', null, [FY]))
    const view = await loadCorporateTax('c1', {}, { now: NOW })
    expect(view).toMatchObject({ status: 'not-subject', notSubjectReason: 'income-tax' })
  })

  it('estimates nothing for an association', async () => {
    loadDeadlineContext.mockResolvedValue(context('ASSOCIATION', 'normal', [FY]))
    expect(await estimateCorporateTax('c1', 'fy26', NOW)).toBeNull()
  })
})
