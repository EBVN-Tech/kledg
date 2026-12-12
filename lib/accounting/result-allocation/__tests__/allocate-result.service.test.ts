/**
 * Preview of the allocation of an association: the service reads the balances
 * and plans with the association rules (règlement ANC 2018-06 art. 331-3,
 * loi du 1er juillet 1901 art. 1). The booking of an association and of a
 * société is covered by the database tests (closing.db.test.ts,
 * fiscal-year-routes.db.test.ts).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => (await import('@/lib/__tests__/helpers/prisma-mock')).prismaModuleMock())
import { prisma } from '@/lib/prisma'
import { asPrismaMock } from '@/lib/__tests__/helpers/prisma-mock'
import { ASSOCIATION_NO_DIVIDENDS } from '../compute'
import { previewResultAllocation } from '../allocate-result.service'

const db = asPrismaMock(prisma)

const rows = (entries: Array<[code: string, debit: number, credit: number]>) =>
  entries.map(([code, debit, credit]) => ({ code, debit, credit }))

describe('result allocation preview of an association', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.company.findUniqueOrThrow.mockResolvedValue({ legalType: 'ASSOCIATION' })
    db.fiscalYear.findFirst.mockResolvedValue({
      id: 'fy-1',
      year: 2026,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
    })
    // Excédent of 12 000 € in 120, a prior déficit of 1 200 € in 119
    db.$queryRaw.mockResolvedValue(rows([['120', 0, 12000], ['119', 1200, 0]]))
  })

  it('plans the 1068 reserves, the clearing of 119 and the rest to 110, with no legal reserve', async () => {
    const { plan } = await previewResultAllocation('company-1', 'fy-1', { dividendsCents: 0, otherReservesCents: 500_000 })
    expect(plan.errors).toEqual([])
    expect(plan.legalReserveRequired).toBe(false)
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 1_200_000, creditCents: 0 },
      { code: '1068', debitCents: 0, creditCents: 500_000 },
      { code: '119', debitCents: 0, creditCents: 120_000 },
      { code: '110', debitCents: 0, creditCents: 580_000 },
    ])
  })

  it('refuses a dividend with the association message', async () => {
    const { plan } = await previewResultAllocation('company-1', 'fy-1', { dividendsCents: 100, otherReservesCents: 0 })
    expect(plan.errors).toEqual([ASSOCIATION_NO_DIVIDENDS])
    expect(plan.lines).toEqual([])
  })

  it('plans a société with the company rules', async () => {
    db.company.findUniqueOrThrow.mockResolvedValue({ legalType: 'SAS' })
    db.$queryRaw.mockResolvedValue(rows([['120', 0, 20000], ['101', 0, 100000]]))
    const { plan } = await previewResultAllocation('company-1', 'fy-1', { dividendsCents: 0, otherReservesCents: 0 })
    expect(plan.legalReserveRequired).toBe(true)
    expect(plan.legalReserveCents).toBe(100_000)
  })
})
