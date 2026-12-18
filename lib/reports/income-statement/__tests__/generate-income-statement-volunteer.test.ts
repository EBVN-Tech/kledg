/**
 * The block "Contributions volontaires en nature" (ANC 2018-06, art. 211-3 and
 * 422-1) is attached to the income statement of an association only.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: { company: { findUnique: vi.fn() } } }))
vi.mock('../../statements/load', () => ({
  loadFiscalYearOf: vi.fn(),
  loadStatementAccounts: vi.fn(),
}))
vi.mock('../../statements/layout-upgrade', () => ({ upgradeLayoutIfUntouched: vi.fn() }))
vi.mock('../config/get-income-statement-config.service', () => ({ getIncomeStatementConfig: vi.fn() }))

import { prisma } from '@/lib/prisma'
import { loadFiscalYearOf, loadStatementAccounts } from '../../statements/load'
import { upgradeLayoutIfUntouched } from '../../statements/layout-upgrade'
import { getIncomeStatementConfig } from '../config/get-income-statement-config.service'
import { generateIncomeStatement } from '../generate-income-statement.service'

const classEight = [
  { code: '875', debitCents: 0, creditCents: 4_000 },
  { code: '864', debitCents: 4_000, creditCents: 0 },
]

function givenCompany(legalType: string | null, accounts: typeof classEight) {
  vi.mocked(prisma.company.findUnique).mockResolvedValue({ legalType } as never)
  vi.mocked(loadStatementAccounts).mockResolvedValue(accounts)
}

describe('generateIncomeStatement: volunteer contributions block', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(loadFiscalYearOf).mockResolvedValue({ id: 'fy', startDate: new Date(), endDate: new Date() } as never)
    vi.mocked(upgradeLayoutIfUntouched).mockResolvedValue('default' as never)
    vi.mocked(getIncomeStatementConfig).mockResolvedValue({ lines: [] } as never)
  })

  it('attaches the block to the income statement of an association', async () => {
    givenCompany('ASSOCIATION', classEight)

    const statement = await generateIncomeStatement('company', 'fy')

    expect(statement.volunteerContributions?.byCategory.totalCents).toBe(4_000)
    expect(statement.volunteerContributions?.byDestination.totalCents).toBe(4_000)
  })

  it('has no block for a company, whatever its class 8 balances are', async () => {
    givenCompany('SAS', classEight)

    const statement = await generateIncomeStatement('company', 'fy')

    expect(statement.volunteerContributions).toBeNull()
  })

  it('has no block for an association whose 86 and 87 balances are all zero', async () => {
    givenCompany('ASSOCIATION', [])

    const statement = await generateIncomeStatement('company', 'fy')

    expect(statement.volunteerContributions).toBeNull()
  })
})
