/**
 * Definition of Done line 10 of the dedicated funds and contributions volontaires
 * en nature epic (docs/associations.md), against PostgreSQL (skipped without the
 * server):
 *
 * - an association without any fund or contribution gets, through the public
 *   services, what it got before the epic: an income statement without the
 *   `volunteerContributions` block, an annexe without the two association notes
 *   (and no question about their methods), and a closing without any class 8,
 *   contribution or fund warning;
 * - a company of the same instance is not affected: no block, no note, and its
 *   class 8 account keeps the per-account closing warning.
 *
 * Sources: ANC 2018-06 art. 410-2 (a block or a note with nothing to show is
 * left out), art. 211-3 (contributions volontaires en nature, classes 86 and
 * 87), art. 431-6 (fonds dédiés), art. 431-10 (methods of the contributions).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('anc_funds_dod')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let generateIncomeStatement: typeof import('@/lib/reports/income-statement/generate-income-statement.service').generateIncomeStatement
let getAnnexe: typeof import('@/lib/annexe/get-annexe.service').getAnnexe
let validateFiscalYearClosure: typeof import('@/lib/accounting/fiscal-year-closure/validate-fiscal-year-closure.service').validateFiscalYearClosure
let createEntry: typeof import('@/lib/accounting/services/entry-lifecycle.service').createEntry

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const AFTER_YEAR = new Date('2026-01-15T10:00:00Z')

/** The notes an association gets from the epic (lib/annexe/association-notes.ts). */
const EPIC_NOTE_IDS = ['dedicated-funds', 'volunteer-contributions']
const EPIC_MISSING_ID = 'volunteerContributionMethods'

const CHART: Array<[string, string]> = [
  ['512', 'Banque'],
  ['606', 'Achats non stockés'],
  ['706', 'Prestations de services'],
  ['756', 'Cotisations'],
  ['4011', 'Fournisseurs'],
  ['864', 'Personnel bénévole'],
  ['194', 'Fonds dédiés sur subventions de fonctionnement'],
  ['6894', 'Engagements à réaliser sur subventions attribuées'],
]

let seq = 0

describe.skipIf(!available)('DoD 10: an association without fund or contribution, and a company, are unchanged (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('anc_funds_dod')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ generateIncomeStatement } = await import('@/lib/reports/income-statement/generate-income-statement.service'))
    ;({ getAnnexe } = await import('@/lib/annexe/get-annexe.service'))
    ;({ validateFiscalYearClosure } = await import('@/lib/accounting/fiscal-year-closure/validate-fiscal-year-closure.service'))
    ;({ createEntry } = await import('@/lib/accounting/services/entry-lifecycle.service'))
  })

  beforeEach(async () => {
    await prepareTestDatabase('anc_funds_dod')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  async function setup(legalType: 'ASSOCIATION' | 'SAS') {
    seq += 1
    const company = await prisma.company.create({ data: { name: `Entité ${seq}`, slug: `entite-${seq}`, siren: String(980000000 + seq), legalType } })
    const fy = await prisma.fiscalYear.create({ data: { companyId: company.id, year: 2025, startDate: day('2025-01-01'), endDate: day('2025-12-31') } })
    const accounts = new Map<string, string>()
    for (const [code, label] of CHART) {
      accounts.set(code, (await prisma.account.create({ data: { companyId: company.id, fiscalYearId: fy.id, code, label, isPCG: true } })).id)
    }
    const journal = await prisma.journal.create({ data: { companyId: company.id, code: 'OD', label: 'Opérations diverses' } })

    /** A validated entry: one debit line and one credit line of the same amount. */
    const book = (debit: string, credit: string, amount: number, date = '2025-06-30') =>
      createEntry({
        companyId: company.id, fiscalYearId: fy.id, journalId: journal.id, date: day(date), description: `${debit} contre ${credit}`, status: 'validated',
        lines: [
          { accountId: accounts.get(debit)!, debit: amount, credit: 0 },
          { accountId: accounts.get(credit)!, debit: 0, credit: amount },
        ],
      })

    return {
      book,
      incomeStatement: () => generateIncomeStatement(company.id, fy.id),
      annexe: () => getAnnexe(company.id, fy.id, null, AFTER_YEAR),
      warnings: async () => (await validateFiscalYearClosure(company.id, fy.id, prisma, AFTER_YEAR)).warnings,
    }
  }

  /** Warnings about class 8, the contributions or the dedicated funds. */
  const epicWarnings = (all: string[]) =>
    all.filter((w) => /classe 8|Contributions volontaires|fonds dédiés|Fonds dédiés/i.test(w))

  describe('an association with no fund and no contribution', () => {
    async function ordinaryYear() {
      const entity = await setup('ASSOCIATION')
      await entity.book('512', '756', 1_000)
      await entity.book('606', '512', 400)
      return entity
    }

    it('has an income statement with its result and without the contributions block', async () => {
      const { incomeStatement } = await ordinaryYear()
      const statement = await incomeStatement()
      expect(statement.totalProduits).toBe(1_000)
      expect(statement.totalCharges).toBe(400)
      expect(statement.netResult).toBe(600)
      expect(statement.volunteerContributions).toBeNull()
    })

    it('has an annexe without the dedicated funds note, the contributions note or their question', async () => {
      const { annexe } = await ordinaryYear()
      const view = await annexe()
      expect(view.annexe.notes.length).toBeGreaterThan(0)
      expect(view.annexe.notes.map((n) => n.id).filter((id) => EPIC_NOTE_IDS.includes(id))).toEqual([])
      expect(view.annexe.missing.map((m) => m.id)).not.toContain(EPIC_MISSING_ID)
    })

    it('has no class 8, contribution or fund warning at the closing', async () => {
      const { warnings } = await ordinaryYear()
      expect(epicWarnings(await warnings())).toEqual([])
    })
  })

  describe('a company with balances on 864 and 6894', () => {
    async function oddYear() {
      const entity = await setup('SAS')
      await entity.book('512', '706', 1_000)
      await entity.book('864', '4011', 500)
      await entity.book('6894', '194', 300)
      return entity
    }

    it('has no contributions block on its income statement', async () => {
      const { incomeStatement } = await oddYear()
      const statement = await incomeStatement()
      expect(statement.totalProduits).toBe(1_000)
      expect(statement.volunteerContributions).toBeNull()
    })

    it('has no dedicated funds note and no contributions note in its annexe', async () => {
      const { annexe } = await oddYear()
      const view = await annexe()
      expect(view.annexe.notes.length).toBeGreaterThan(0)
      expect(view.annexe.notes.map((n) => n.id).filter((id) => EPIC_NOTE_IDS.includes(id))).toEqual([])
      expect(view.annexe.missing.map((m) => m.id)).not.toContain(EPIC_MISSING_ID)
    })

    it('keeps the class 8 warning of account 864 at the closing', async () => {
      const { warnings } = await oddYear()
      expect(epicWarnings(await warnings())).toEqual([
        "Le compte 864 (classe 8) a un solde de 500,00 €\u00a0: il n'est pas reporté sur l'exercice suivant.",
      ])
    })
  })
})
