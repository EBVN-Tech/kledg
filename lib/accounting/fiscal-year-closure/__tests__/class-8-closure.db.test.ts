/**
 * Closing check on class 8 against PostgreSQL (skipped without the server).
 *
 * An association values contributions volontaires en nature on accounts 86
 * (debit, by use) and 87 (credit, by category): when the two totals are
 * equal the check has nothing to say about them, when they differ it gives
 * one warning with both totals (ANC 2018-06 art. 211-3). Accounts 80, 88 and
 * 89 keep the warning of every class 8 account: they are not carried
 * forward. A company keeps the per-account warning on every class 8
 * account. Only validated entries count.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('closing_class_8')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let validate: typeof import('../validate-fiscal-year-closure.service').validateFiscalYearClosure
let createEntry: typeof import('@/lib/accounting/services/entry-lifecycle.service').createEntry

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const AFTER_YEAR = new Date('2026-01-15T10:00:00Z')

const CHART: Array<[string, string]> = [
  ['4011', 'Fournisseurs'],
  ['80', 'Engagements donnés'],
  ['864', 'Personnel bénévole'],
  ['862', 'Prestations en nature'],
  ['871', 'Prestations en nature'],
  ['875', 'Bénévolat'],
  ['88', 'Résultat en instance'],
]

let seq = 0

describe.skipIf(!available)('closing check on class 8 (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('closing_class_8')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ validateFiscalYearClosure: validate } = await import('../validate-fiscal-year-closure.service'))
    ;({ createEntry } = await import('@/lib/accounting/services/entry-lifecycle.service'))
  })

  beforeEach(async () => {
    await prepareTestDatabase('closing_class_8')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  async function setup(legalType: 'ASSOCIATION' | 'SAS') {
    seq += 1
    const company = await prisma.company.create({ data: { name: `Société ${seq}`, slug: `societe-${seq}`, siren: String(990000000 + seq), legalType } })
    const fy = await prisma.fiscalYear.create({ data: { companyId: company.id, year: 2025, startDate: day('2025-01-01'), endDate: day('2025-12-31') } })
    const accounts = new Map<string, string>()
    for (const [code, label] of CHART) {
      accounts.set(code, (await prisma.account.create({ data: { companyId: company.id, fiscalYearId: fy.id, code, label, isPCG: true } })).id)
    }
    const journal = await prisma.journal.create({ data: { companyId: company.id, code: 'OD', label: 'Opérations diverses' } })

    /** Books a class 8 line against 4011 so the entry balances (class 8 sits outside the statements). */
    const book = (code: string, side: 'debit' | 'credit', amount: number, status: 'draft' | 'validated' = 'validated') =>
      createEntry({
        companyId: company.id, fiscalYearId: fy.id, journalId: journal.id, date: day('2025-12-31'), description: `Classe 8 ${code}`, status,
        lines: [
          { accountId: accounts.get(code)!, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0 },
          { accountId: accounts.get('4011')!, debit: side === 'credit' ? amount : 0, credit: side === 'debit' ? amount : 0 },
        ],
      })
    const warnings = async () => (await validate(company.id, fy.id, prisma, AFTER_YEAR)).warnings
    return { book, warnings }
  }

  const class8 = (all: string[]) => all.filter((w) => w.includes('classe 8') || w.includes('Contributions volontaires'))

  it('says nothing about 86 and 87 when an association has equal totals', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('864', 'debit', 1800)
    await book('875', 'credit', 1800)
    expect(class8(await warnings())).toEqual([])
  })

  it('compares the totals of the classes, not the accounts one by one', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('862', 'debit', 300)
    await book('864', 'debit', 1500)
    await book('871', 'credit', 300)
    await book('875', 'credit', 1500)
    expect(class8(await warnings())).toEqual([])
  })

  it('gives one warning with both totals and the article when the totals differ', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('864', 'debit', 1800)
    await book('875', 'credit', 1500)
    expect(class8(await warnings())).toEqual([
      'Contributions volontaires en nature\u00a0: le total des comptes 86 (1 800,00 €) et celui des comptes 87 (1 500,00 €) diffèrent. Le règlement ANC 2018-06 (art. 211-3) veut deux totaux égaux\u00a0: corrigez-les dans Contributions en nature.',
    ])
  })

  it('warns when only one side is booked, with 0,00 € for the other', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('875', 'credit', 250.5)
    const [warning] = class8(await warnings())
    expect(warning).toContain('comptes 86 (0,00 €)')
    expect(warning).toContain('comptes 87 (250,50 €)')
  })

  it('leaves drafts out of the totals', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('864', 'debit', 1800)
    await book('875', 'credit', 1800)
    await book('864', 'debit', 999, 'draft')
    expect(class8(await warnings())).toEqual([])
  })

  it('keeps the existing warning for accounts 80 and 88 of an association, next to equal 86 and 87', async () => {
    const { book, warnings } = await setup('ASSOCIATION')
    await book('864', 'debit', 100)
    await book('875', 'credit', 100)
    await book('88', 'debit', 42)
    await book('80', 'credit', 10)
    expect(class8(await warnings())).toEqual([
      "Le compte 80 (classe 8) a un solde de -10,00 €\u00a0: il n'est pas reporté sur l'exercice suivant.",
      "Le compte 88 (classe 8) a un solde de 42,00 €\u00a0: il n'est pas reporté sur l'exercice suivant.",
    ])
  })

  it('keeps the per-account warning on 864 and 875 for a company', async () => {
    const { book, warnings } = await setup('SAS')
    await book('864', 'debit', 500)
    expect(class8(await warnings())).toEqual([
      "Le compte 864 (classe 8) a un solde de 500,00 €\u00a0: il n'est pas reporté sur l'exercice suivant.",
    ])
  })
})
