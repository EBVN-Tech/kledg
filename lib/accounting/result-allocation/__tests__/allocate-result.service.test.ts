/**
 * An association cannot allocate its result in Kledg yet (the allocation by
 * the general assembly is a later epic): the service refuses before any
 * computation and writes nothing. The booking of a société is covered by the
 * database tests (closing.db.test.ts, fiscal-year-routes.db.test.ts).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => (await import('@/lib/__tests__/helpers/prisma-mock')).prismaModuleMock())
import { prisma } from '@/lib/prisma'
import { asPrismaMock } from '@/lib/__tests__/helpers/prisma-mock'
import { ValidationError } from '@/lib/accounting/errors'
import { allocateResult, previewResultAllocation } from '../allocate-result.service'

const db = asPrismaMock(prisma)
const REFUSAL = "L'affectation du résultat n'est pas encore gérée pour les associations dans Kledg."

describe('result allocation of an association', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.company.findUniqueOrThrow.mockResolvedValue({ legalType: 'ASSOCIATION' })
  })

  it('refuses to allocate with a 400 and writes no entry', async () => {
    const attempt = allocateResult('company-1', 'fy-1', { date: '2026-03-01', dividendsCents: 0, otherReservesCents: 0 })
    await expect(attempt).rejects.toBeInstanceOf(ValidationError)
    await expect(attempt).rejects.toMatchObject({ statusCode: 400, message: REFUSAL })
    expect(db.accountingEntry.create).not.toHaveBeenCalled()
    expect(db.auditLog.create).not.toHaveBeenCalled()
  })

  it('refuses the preview too, before reading any balance', async () => {
    await expect(previewResultAllocation('company-1', 'fy-1')).rejects.toMatchObject({ statusCode: 400, message: REFUSAL })
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
