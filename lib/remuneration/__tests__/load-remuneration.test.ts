/**
 * The remuneration simulator does not cover an association: the service
 * answers "unsupported-form" with the reason, before it looks at the impôt
 * sur les sociétés status. The simulation of the other forms is covered by
 * the database tests (remuneration.db.test.ts).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => (await import('@/lib/__tests__/helpers/prisma-mock')).prismaModuleMock())
vi.mock('@/lib/corporate-tax/load-corporate-tax.service', () => ({ buildCorporateTax: vi.fn() }))
import { prisma } from '@/lib/prisma'
import { asPrismaMock } from '@/lib/__tests__/helpers/prisma-mock'
import { buildCorporateTax } from '@/lib/corporate-tax/load-corporate-tax.service'
import { loadRemuneration } from '../load-remuneration.service'

const db = asPrismaMock(prisma)
const FY = { id: 'fy-1', year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z'), isClosed: false }

describe('loadRemuneration for an association', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.company.findUnique.mockResolvedValue({ legalType: 'ASSOCIATION', shareCapital: null })
    db.fiscalYear.findMany.mockResolvedValue([FY])
  })

  it('answers unsupported-form with the reason, before the corporate tax status', async () => {
    const view = await loadRemuneration('company-1', {}, { now: new Date('2026-10-05T10:00:00Z') })

    expect(view.status).toBe('unsupported-form')
    expect(view.statusReason).toBe('La rémunération et les dividendes ne sont pas gérés pour les associations dans Kledg.')
    expect(view.legalType).toBe('ASSOCIATION')
    expect(view.simulation).toBeNull()
    expect(buildCorporateTax).not.toHaveBeenCalled()
  })

  it('refuses even when the association has no fiscal year yet', async () => {
    db.fiscalYear.findMany.mockResolvedValue([])
    const view = await loadRemuneration('company-1', {}, { now: new Date('2026-10-05T10:00:00Z') })
    expect(view.status).toBe('unsupported-form')
  })
})
