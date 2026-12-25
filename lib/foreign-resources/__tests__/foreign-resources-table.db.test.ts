/**
 * Table foreign_resources (migration 20270129090000_foreign_resources): the
 * database holds the closed lists, a country of two letters, an amount above
 * 0 and a fiscal year of the same company, whatever writes to it, and refuses
 * an edit of an entry that would leave its records behind. Its row level
 * security is checked by lib/rls/__tests__.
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

  const insert = (over: Partial<typeof VALID> & { entryId?: string } = {}) => {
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
    await db.query(`INSERT INTO "journals" ("id", "companyId", "code", "label", "updatedAt") VALUES ('fr-journal', 'fr-company', 'BQ', 'Banque', now())`)
    await db.query(
      `INSERT INTO "accounts" ("id", "companyId", "fiscalYearId", "code", "label", "updatedAt") VALUES ('fr-account', 'fr-company', 'fr-year', '512000', 'Banque', now())`,
    )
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

  /** A draft entry of 100,00 € at the debit, on two lines of 60 and 40. */
  async function draft(id: string) {
    await db.query(
      `INSERT INTO "accounting_entries" ("id", "entryNumber", "date", "journalId", "companyId", "fiscalYearId", "updatedAt")
       VALUES ($1, $1, '2026-03-01', 'fr-journal', 'fr-company', 'fr-year', now())`,
      [id],
    )
    for (const [line, debit, credit] of [['a', 60, 0], ['b', 40, 0], ['c', 0, 100]] as const) {
      await db.query(
        `INSERT INTO "entry_lines" ("id", "accountingEntryId", "accountingEntryNumber", "accountId", "accountFiscalYearId", "debit", "credit", "updatedAt")
         VALUES ($1, $2, $2, 'fr-account', 'fr-year', $3, $4, now())`,
        [`${id}-${line}`, id, debit, credit],
      )
    }
    return id
  }

  it('refuses any write that lowers the debit of an entry below its records', async () => {
    const entryId = await draft('fr-lowered')
    await insert({ entryId, amount: '60.00' })
    const refused = { message: expect.stringContaining('KLEDG_INVALID_ENTRY') }
    await expect(db.query(`UPDATE "entry_lines" SET "debit" = 1 WHERE "id" = 'fr-lowered-a'`)).rejects.toMatchObject(refused)
    await expect(db.query(`DELETE FROM "entry_lines" WHERE "id" = 'fr-lowered-a'`)).rejects.toMatchObject(refused)
    // 60,00 € left at the debit: the record still fits
    await expect(db.query(`DELETE FROM "entry_lines" WHERE "id" = 'fr-lowered-b'`)).resolves.toMatchObject({ rowCount: 1 })
  })

  it('waits for a record being written before judging a deleted line', async () => {
    const entryId = await draft('fr-racing')
    const writer = new Client({ connectionString: url })
    await writer.connect()
    try {
      // As the service does: the entry locked, then the record inserted
      await writer.query('BEGIN')
      await writer.query(`SELECT 1 FROM "accounting_entries" WHERE "id" = $1 FOR UPDATE`, [entryId])
      await writer.query(
        `INSERT INTO "foreign_resources" ("id", "companyId", "fiscalYearId", "entryId", "country", "contributorKind", "nature", "channel", "date", "amount", "updatedAt")
         VALUES ('r-racing', 'fr-company', 'fr-year', $1, 'CH', 'legal_person', 'kind_goods', 'direct', '2026-03-01', 100, now())`,
        [entryId],
      )
      const deletion = db.query(`DELETE FROM "entry_lines" WHERE "id" = 'fr-racing-a'`).then(
        () => 'deleted',
        (error: Error) => error.message,
      )
      await new Promise((resolve) => setTimeout(resolve, 300))
      await writer.query('COMMIT')
      await expect(deletion).resolves.toContain('KLEDG_INVALID_ENTRY')
    } finally {
      await writer.end()
    }
  })
})
