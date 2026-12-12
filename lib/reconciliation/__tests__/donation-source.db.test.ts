/**
 * Donation source on an entry posted from the reconciliation dialog
 * (PostgreSQL, skipped without the test database server): the dialog sends the
 * `ruleId` of the rule that prefilled it, and the entry keeps the rule's
 * donation source and issuer exactly as applyRule writes them (ANC 2018-06,
 * art. 320-2: a donation is a credit to 75411 "Dons manuels").
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('reconciliation_donation')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let service: typeof import('../service')

const ids = {} as Record<string, string>
let txCounter = 0

const CODES = ['512000', '75411', '606000']
const LABEL = 'VIREMENT DE M DUPONT'

async function seed() {
  await prepareTestDatabase('reconciliation_donation')
  txCounter = 0
  const association = await prisma.company.create({ data: { name: 'Association EBVN', slug: 'ebvn', siren: '123456789', legalType: 'ASSOCIATION' } })
  const other = await prisma.company.create({ data: { name: 'Association Voisine', slug: 'voisine', siren: '987654321', legalType: 'ASSOCIATION' } })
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
  Object.assign(ids, { association: association.id, other: other.id, fy: fy.id, journal: journal.id, bankAccount: bankAccount.id })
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

function rule(companyId: string, donationSource: string | null) {
  return prisma.transactionRule.create({
    data: {
      companyId,
      name: 'Dons',
      journalCode: 'BQ',
      donationSource,
      entryLines: { create: [{ accountCode: '75411', lineType: 'auto', amountType: 'full', order: 0 }] },
    },
  })
}

/** What the dialog posts for a credit: the 75411 line in credit for the whole amount. */
function donationInput(ruleId: string | null, description?: string) {
  return {
    journalId: ids.journal,
    date: '2025-03-15',
    lines: [{ accountId: ids['75411'], debit: null, credit: 5000, ...(description && { description }) }],
    ...(ruleId && { ruleId }),
  }
}

async function entryOf(entryId: string) {
  return prisma.accountingEntry.findUniqueOrThrow({
    where: { id: entryId },
    include: { lines: { orderBy: { createdAt: 'asc' }, include: { account: true } } },
  })
}

const lineDescriptions = (entry: Awaited<ReturnType<typeof entryOf>>) => entry.lines.map((l) => [l.account.code, l.description])

describe.skipIf(!available)('donation source of an entry posted from the reconciliation dialog (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('reconciliation_donation')
    ;({ prisma } = await import('@/lib/prisma'))
    service = await import('../service')
  })
  beforeEach(seed)
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('writes the source transfer and the counterparty as issuer, and describes the 75411 line like applyRule', async () => {
    const donation = await rule(ids.association, 'transfer')
    const txId = await transaction('credit')

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(donation.id))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual(['transfer', 'M DUPONT'])
    expect(lineDescriptions(entry)).toEqual([
      ['512000', LABEL],
      ['75411', 'Don par virement : M DUPONT'],
    ])
  })

  it('writes the source helloasso without issuer, even when the transaction has a counterparty', async () => {
    const donation = await rule(ids.association, 'helloasso')
    const txId = await transaction('credit', { label: 'VIREMENT HELLOASSO', counterpartyName: 'HELLOASSO' })

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(donation.id))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual(['helloasso', null])
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don HelloAsso')
  })

  it('writes a transfer donation without issuer when the transaction has no counterparty', async () => {
    const donation = await rule(ids.association, 'transfer')
    const txId = await transaction('credit', { counterpartyName: null })

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(donation.id))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual(['transfer', null])
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don par virement')
  })

  it('keeps the description the treasurer typed on the line, and the donation source', async () => {
    const donation = await rule(ids.association, 'transfer')
    const txId = await transaction('credit')

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(donation.id, 'Don du mois'))

    const entry = await entryOf(created.id)
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe('Don du mois')
    expect(entry.donationSource).toBe('transfer')
  })

  it('leaves both fields null without a ruleId', async () => {
    await rule(ids.association, 'transfer')
    const txId = await transaction('credit')

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(null))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual([null, null])
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe(LABEL)
  })

  it('leaves both fields null with the donation rule of another company', async () => {
    const foreign = await rule(ids.other, 'transfer')
    const txId = await transaction('credit')

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(foreign.id))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual([null, null])
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe(LABEL)
  })

  it('leaves both fields null with a rule that has no donation source', async () => {
    const plain = await rule(ids.association, null)
    const txId = await transaction('credit')

    const created = await service.reconcileWithNewEntry(ids.association, txId, donationInput(plain.id))

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual([null, null])
    expect(entry.lines.find((l) => l.account.code === '75411')?.description).toBe(LABEL)
  })

  it('never gives a donation source to a debit, and still posts it', async () => {
    const donation = await rule(ids.association, 'helloasso')
    const txId = await transaction('debit', { label: 'VIREMENT FRAIS HELLOASSO' })
    const input = { journalId: ids.journal, date: '2025-03-15', lines: [{ accountId: ids['606000'], debit: 5000, credit: null }], ruleId: donation.id }

    const created = await service.reconcileWithNewEntry(ids.association, txId, input)

    const entry = await entryOf(created.id)
    expect([entry.donationSource, entry.donationIssuer]).toEqual([null, null])
    expect(lineDescriptions(entry)).toEqual([
      ['512000', 'VIREMENT FRAIS HELLOASSO'],
      ['606000', 'VIREMENT FRAIS HELLOASSO'],
    ])
  })
})
