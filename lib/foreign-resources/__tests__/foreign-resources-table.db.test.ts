/**
 * Table foreign_resources (migration 20270129090000_foreign_resources): the
 * database holds the closed lists, a country of two letters, an amount above
 * 0 and a fiscal year of the same company, whatever writes to it. Its row
 * level security is checked by lib/rls/__tests__.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Client } from 'pg'

const url = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  return useTestDatabase('foreign_resources_table')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

const VALID = {
  companyId: 'fr-company',
  fiscalYearId: 'fr-year',
  country: 'CH',
  contributorKind: 'legal_person',
  nature: 'kind_goods',
  channel: 'direct',
  paymentMethod: null as string | null,
  amount: '10.00',
}

describe.skipIf(!available)('table foreign_resources (PostgreSQL)', () => {
  let db: Client
  let ids = 0

  const insert = (over: Partial<typeof VALID> = {}) => {
    const row: Record<string, unknown> = { id: `r-${++ids}`, date: '2026-03-01', updatedAt: new Date(), ...VALID, ...over }
    const columns = Object.keys(row)
    return db.query(
      `INSERT INTO "foreign_resources" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    )
  }

  beforeAll(async () => {
    await prepareTestDatabase('foreign_resources_table')
    db = new Client({ connectionString: url })
    await db.connect()
    for (const [company, year, siren] of [['fr-company', 'fr-year', '980000031'], ['fr-other', 'fr-other-year', '980000032']]) {
      await db.query(`INSERT INTO "companies" ("id", "name", "slug", "siren", "updatedAt") VALUES ($1, $1, $1, $2, now())`, [company, siren])
      await db.query(
        `INSERT INTO "fiscal_years" ("id", "companyId", "year", "startDate", "endDate", "updatedAt") VALUES ($1, $2, 2026, '2026-01-01', '2026-12-31', now())`,
        [year, company],
      )
    }
  }, 60_000)

  afterAll(async () => {
    await db?.end()
  })

  it('takes a row with the listed values, with or without a payment method', async () => {
    await expect(insert()).resolves.toMatchObject({ rowCount: 1 })
    await expect(insert({ nature: 'equity', paymentMethod: 'cheque' })).resolves.toMatchObject({ rowCount: 1 })
  })

  it.each([
    ['contributorKind', 'state', 'foreign_resources_contributor_kind_check'],
    ['nature', 'cash_crypto', 'foreign_resources_nature_check'],
    ['channel', 'both', 'foreign_resources_channel_check'],
    ['paymentMethod', 'barter', 'foreign_resources_payment_method_check'],
    ['country', 'CHE', 'foreign_resources_country_check'],
    ['country', 'ch', 'foreign_resources_country_check'],
    ['amount', '0.00', 'foreign_resources_amount_check'],
    ['amount', '-1.00', 'foreign_resources_amount_check'],
  ])('refuses %s = %s', async (column, value, constraint) => {
    await expect(insert({ [column]: value })).rejects.toMatchObject({ constraint })
  })

  it('refuses the fiscal year of another company', async () => {
    await expect(insert({ fiscalYearId: 'fr-other-year' })).rejects.toMatchObject({ constraint: 'foreign_resources_fiscalYearId_companyId_fkey' })
  })
})
