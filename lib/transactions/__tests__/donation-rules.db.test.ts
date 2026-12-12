/**
 * Donation rules of an association (PostgreSQL, skipped without the test
 * database server): a rule carries a donation source ('transfer' or
 * 'helloasso'), applying it copies the source and the issuer of a transfer on
 * the entry, and the ledger of 75411 shows them. A donation is a credit to
 * 75411 "Dons manuels" (ANC 2018-06, art. 320-2).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('donation_rules')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let executor: typeof import('@/lib/transactions/rule-executor')
let rules: typeof import('@/lib/transactions/manage-rules.service')
let lifecycle: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let ledger: typeof import('@/lib/reports/ledger/ledger.service')

const ids = {} as Record<string, string>
let txCounter = 0

const CODES = ['512000', '75411', '706000']
const LABEL = 'VIREMENT DE M DUPONT'

async function seed() {
  await prepareTestDatabase('donation_rules')
  txCounter = 0
  const association = await prisma.company.create({ data: { name: 'Association EBVN', slug: 'ebvn', siren: '123456789', legalType: 'ASSOCIATION' } })
  const company = await prisma.company.create({ data: { name: 'Atelier', slug: 'atelier', siren: '987654321', legalType: 'SARL' } })
  const fy = await prisma.fiscalYear.create({
    data: { companyId: association.id, year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') },
  })
  const journal = await prisma.journal.create({ data: { companyId: association.id, code: 'BQ', label: 'Banque' } })
  for (const code of CODES) {
    const account = await prisma.account.create({ data: { companyId: association.id, fiscalYearId: fy.id, code, label: code } })
    ids[code] = account.id
  }
  const connection = await prisma.bankConnection.create({ data: { companyId: association.id, login: 'login', secretKeyEncrypted: 'encrypted' } })
  const bankAccount = await prisma.bankAccount.create({ data: { bankConnectionId: connection.id, externalAccountId: 'ext', name: 'Compte courant' } })
  Object.assign(ids, { association: association.id, company: company.id, fy: fy.id, journal: journal.id, bankAccount: bankAccount.id })
}

async function transaction(side: 'debit' | 'credit', extra: Record<string, unknown> = {}) {
  txCounter += 1
  const tx = await prisma.bankTransaction.create({
    data: {
      bankAccountId: ids.bankAccount,
      externalTransactionId: `tx-${txCounter}`,
      amount: '50.00',
      side,
      date: new Date('2025-03-15T00:00:00Z'),
      label: LABEL,
      counterpartyName: 'M DUPONT',
      ...extra,
    },
  })
  return tx.id
}

/** A rule that books the whole transaction to 75411, with the given donation source. */
function donationRule(donationSource: string | null, lineDescription?: string) {
  return prisma.transactionRule.create({
    data: {
      companyId: ids.association,
      name: 'Dons',
      journalCode: 'BQ',
      donationSource,
      entryLines: { create: [{ accountCode: '75411', lineType: 'auto', amountType: 'full', order: 0, description: lineDescription }] },
    },
  })
}

async function entryOf(entryId: string) {
  return prisma.accountingEntry.findUniqueOrThrow({
    where: { id: entryId },
    include: { lines: { orderBy: { createdAt: 'asc' }, include: { account: true } } },
  })
}

describe.skipIf(!available)('donation rules (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('donation_rules')
    ;({ prisma } = await import('@/lib/prisma'))
    executor = await import('@/lib/transactions/rule-executor')
    rules = await import('@/lib/transactions/manage-rules.service')
    lifecycle = await import('@/lib/accounting/services/entry-lifecycle.service')
    ledger = await import('@/lib/reports/ledger/ledger.service')
  })
  beforeEach(seed)
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  describe('managing the donation source of a rule', () => {
    const lines = [{ accountCode: '75411', lineType: 'auto', amountType: 'full' }]
    const conditions = [{ conditionType: 'label', operator: 'contains', value: 'virement' }]

    it.each(['transfer', 'helloasso', null] as const)('creates and updates a rule with the donation source %s', async (source) => {
      const created = await rules.createRule(ids.association, { name: 'Dons', conditions, entryLines: lines, donationSource: source })
      expect(created.donationSource).toBe(source)

      const other = source === 'transfer' ? 'helloasso' : 'transfer'
      const updated = await rules.updateRule(ids.association, created.id, { name: 'Dons', conditions, entryLines: lines, donationSource: other })
      expect(updated.donationSource).toBe(other)
      const cleared = await rules.updateRule(ids.association, created.id, { name: 'Dons', conditions, entryLines: lines, donationSource: null })
      expect(cleared.donationSource).toBeNull()
    })

    it('refuses any other donation source, with a French message', async () => {
      const input = { name: 'Dons', conditions, entryLines: lines, donationSource: 'cheque' } as unknown as Parameters<typeof rules.createRule>[1]
      await expect(rules.createRule(ids.association, input)).rejects.toThrow(/source du don/i)
      const created = await rules.createRule(ids.association, { name: 'Dons', conditions, entryLines: lines })
      await expect(rules.updateRule(ids.association, created.id, input)).rejects.toThrow(/source du don/i)
      expect(await prisma.transactionRule.count({ where: { donationSource: 'cheque' } })).toBe(0)
    })

    it('refuses a donation source on a rule of a company that is not an association, and keeps its other rules working', async () => {
      await expect(rules.createRule(ids.company, { name: 'Dons', conditions, entryLines: lines, donationSource: 'transfer' })).rejects.toThrow(/association/i)
      const plain = await rules.createRule(ids.company, { name: 'Ventes', conditions, entryLines: lines })
      expect(plain.donationSource).toBeNull()
      const updated = await rules.updateRule(ids.company, plain.id, { name: 'Ventes 2', conditions, entryLines: lines, donationSource: null })
      expect(updated.name).toBe('Ventes 2')
      await expect(rules.updateRule(ids.company, plain.id, { name: 'Ventes', conditions, entryLines: lines, donationSource: 'helloasso' })).rejects.toThrow(/association/i)
    })

    it('keeps the donation source when an update leaves it out, and copies it when the rule is duplicated', async () => {
      const created = await rules.createRule(ids.association, { name: 'Dons', conditions, entryLines: lines, donationSource: 'helloasso' })
      const renamed = await rules.updateRule(ids.association, created.id, { name: 'Dons HelloAsso', conditions, entryLines: lines })
      expect(renamed.donationSource).toBe('helloasso')

      const { copy } = await rules.duplicateRule(ids.association, created.id)
      expect(copy.donationSource).toBe('helloasso')
    })
  })

  describe('applying a donation rule', () => {
    it('writes the source transfer and the transaction counterparty as issuer, and describes the 75411 line', async () => {
      const rule = await donationRule('transfer')
      const txId = await transaction('credit')

      const result = await executor.applyRule(rule.id, txId, ids.association)

      expect(result).toMatchObject({ success: true })
      const entry = await entryOf(result.entryId!)
      expect([entry.donationSource, entry.donationIssuer]).toEqual(['transfer', 'M DUPONT'])
      expect(entry.lines.map((l) => [l.account.code, l.description])).toEqual([
        ['75411', 'Don par virement\u00a0: M DUPONT'],
        ['512000', LABEL],
      ])
    })

    it('writes a transfer donation without issuer when the transaction has no counterparty, without error', async () => {
      const rule = await donationRule('transfer')
      const txId = await transaction('credit', { counterpartyName: null })

      const result = await executor.applyRule(rule.id, txId, ids.association)

      expect(result).toMatchObject({ success: true })
      const entry = await entryOf(result.entryId!)
      expect([entry.donationSource, entry.donationIssuer]).toEqual(['transfer', null])
      expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don par virement')
    })

    it('writes one HelloAsso entry without issuer even when the transaction has a counterparty', async () => {
      const rule = await donationRule('helloasso')
      const txId = await transaction('credit', { label: 'VIREMENT HELLOASSO', counterpartyName: 'HELLOASSO' })

      const result = await executor.applyRule(rule.id, txId, ids.association)

      expect(result).toMatchObject({ success: true })
      const entry = await entryOf(result.entryId!)
      expect([entry.donationSource, entry.donationIssuer]).toEqual(['helloasso', null])
      expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don HelloAsso')
      expect(await prisma.accountingEntry.count()).toBe(1)
    })

    it('keeps the description of the rule line when it has one', async () => {
      const rule = await donationRule('transfer', 'Don du mois')
      const txId = await transaction('credit')

      const result = await executor.applyRule(rule.id, txId, ids.association)

      const entry = await entryOf(result.entryId!)
      expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don du mois')
      expect(entry.donationSource).toBe('transfer')
    })

    it('never posts a debit through a donation rule', async () => {
      const rule = await donationRule('helloasso')
      const txId = await transaction('debit', { label: 'VIREMENT FRAIS HELLOASSO' })

      const result = await executor.applyRule(rule.id, txId, ids.association)

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/don/i)
      expect(await prisma.accountingEntry.count()).toBe(0)
      expect((await prisma.bankTransaction.findUniqueOrThrow({ where: { id: txId } })).reconciled).toBe(false)
      const prepared = await executor.prepareRuleEntry(rule.id, txId, ids.association)
      expect(prepared.ok).toBe(false)
    })

    it('marks no entry as a donation when the rule has no donation source, or when the entry is written by hand', async () => {
      const rule = await donationRule(null)
      const txId = await transaction('credit')

      const result = await executor.applyRule(rule.id, txId, ids.association)

      const entry = await entryOf(result.entryId!)
      expect([entry.donationSource, entry.donationIssuer]).toEqual([null, null])
      expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe(LABEL)

      const manual = await lifecycle.createEntry({
        companyId: ids.association,
        journalId: ids.journal,
        date: new Date('2025-04-01T00:00:00Z'),
        description: 'Don en espèces',
        lines: [
          { accountId: ids['512000'], debit: '10.00', credit: '0.00' },
          { accountId: ids['75411'], debit: '0.00', credit: '10.00' },
        ],
      })
      const stored = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: manual.id } })
      expect([stored.donationSource, stored.donationIssuer]).toEqual([null, null])
    })

    it('creates no tiers', async () => {
      const rule = await donationRule('transfer')
      const txId = await transaction('credit')

      const result = await executor.applyRule(rule.id, txId, ids.association)

      expect(result).toMatchObject({ success: true })
      expect(await prisma.tiers.count()).toBe(0)
    })

    it('shows the description in the ledger of 75411', async () => {
      const rule = await donationRule('transfer')
      const txId = await transaction('credit')
      const { entryId } = await executor.applyRule(rule.id, txId, ids.association)
      await prisma.$transaction((tx) => lifecycle.validateEntryInTx(tx, entryId!, ids.association))

      const report = await ledger.getLedger({ companyId: ids.association, fiscalYearId: ids.fy, withLines: true })
      const donations = report.accounts.find((a) => a.account.code === '75411')!
      expect(donations.lines.map((l) => [l.entryId, l.description, l.credit])).toEqual([[entryId, 'Don par virement\u00a0: M DUPONT', 50]])
    })

    it('refuses to change the donation source or the issuer of a validated entry', async () => {
      const entry = await lifecycle.createEntry({
        companyId: ids.association,
        journalId: ids.journal,
        date: new Date('2025-04-01T00:00:00Z'),
        description: 'Don',
        lines: [
          { accountId: ids['512000'], debit: '10.00', credit: '0.00' },
          { accountId: ids['75411'], debit: '0.00', credit: '10.00' },
        ],
      })
      await prisma.accountingEntry.update({ where: { id: entry.id }, data: { donationSource: 'transfer', donationIssuer: 'M DUPONT' } })
      await prisma.$transaction((tx) => lifecycle.validateEntryInTx(tx, entry.id, ids.association))

      await expect(prisma.accountingEntry.update({ where: { id: entry.id }, data: { donationSource: 'helloasso' } })).rejects.toThrow(/KLEDG_IMMUTABLE_ENTRY/)
      await expect(prisma.accountingEntry.update({ where: { id: entry.id }, data: { donationIssuer: 'M MARTIN' } })).rejects.toThrow(/KLEDG_IMMUTABLE_ENTRY/)
      const stored = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: entry.id } })
      expect([stored.donationSource, stored.donationIssuer]).toEqual(['transfer', 'M DUPONT'])
    })

    it('lets a draft entry change its donation source and issuer', async () => {
      const rule = await donationRule('transfer')
      const txId = await transaction('credit')
      const { entryId } = await executor.applyRule(rule.id, txId, ids.association)

      const updated = await prisma.accountingEntry.update({ where: { id: entryId! }, data: { donationIssuer: 'M MARTIN' } })

      expect(updated.donationIssuer).toBe('M MARTIN')
    })
  })
})
