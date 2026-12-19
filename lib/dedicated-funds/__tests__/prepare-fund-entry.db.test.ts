/**
 * Preparation of the draft entry of a report or a utilisation of a dedicated
 * fund (ANC 2018-06 art. 132-1, 132-3, 320-2), against PostgreSQL (skipped
 * without the server). Summer camp of the issue: subvention 74 of 10 000 EUR,
 * tagged charges of 5 000 EUR.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('fund_closure_prepare')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { NO_FUND_REASON, SEVERAL_NATURES_REASON } from '../proposal'
import type { FundsBooks } from './helpers/funds-books'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let prepare: typeof import('../prepare-fund-entry.service')
let funds: typeof import('../get-dedicated-funds.service')
let manage: typeof import('@/lib/analytics/manage-analytics.service')
let entries: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let seed: typeof import('./helpers/funds-books').seedFundsBooks

describe.skipIf(!available)('prepare the entry of a dedicated fund (PostgreSQL)', () => {
  let b: FundsBooks

  beforeAll(async () => {
    await prepareTestDatabase('fund_closure_prepare')
    ;({ prisma } = await import('@/lib/prisma'))
    prepare = await import('../prepare-fund-entry.service')
    funds = await import('../get-dedicated-funds.service')
    manage = await import('@/lib/analytics/manage-analytics.service')
    entries = await import('@/lib/accounting/services/entry-lifecycle.service')
    ;({ seedFundsBooks: seed } = await import('./helpers/funds-books'))
  })

  beforeEach(async () => {
    await prepareTestDatabase('fund_closure_prepare')
    b = await seed(prisma, { siren: '962000001', slug: 'closure-prepare' })
    await b.post(b.fy2026, '2026-03-01', '512000', '741000', '10000.00', { tag: { code: '741000', tagId: b.tags.camp } })
    await b.post(b.fy2026, '2026-06-01', '6064', '512000', '5000.00', { tag: { code: '6064', tagId: b.tags.camp } })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  const input = (over: Partial<Parameters<typeof prepare.prepareFundEntry>[1]> = {}) => ({ fiscalYearId: b.fy2026, tagId: b.tags.camp, kind: 'report' as const, amountCents: 500_000, ...over })

  const entryOf = (id: string) =>
    prisma.accountingEntry.findUniqueOrThrow({
      where: { id },
      include: { journal: true, lines: { include: { account: true, allocations: true }, orderBy: { createdAt: 'asc' } } },
    })

  const fundEntries = () => prisma.accountingEntry.findMany({ where: { companyId: b.companyId, lines: { some: { account: { code: { in: ['6894', '7894'] } } } } } })

  /** The report of 5 000 EUR of 2026, validated: the fund at the opening of 2027. */
  async function validatedReport() {
    const { entryId } = await prepare.prepareFundEntry(b.companyId, input())
    await entries.validateEntries(b.companyId, [entryId])
    return entryId
  }

  it('creates one draft entry in the OD journal, dated the last day of the year, 689x debit and 19x credit', async () => {
    const result = await prepare.prepareFundEntry(b.companyId, input())
    expect(result).toMatchObject({ created: true, status: 'draft', kind: 'report', amountCents: 500_000 })
    const entry = await entryOf(result.entryId)
    expect(entry.status).toBe('draft')
    expect(entry.journal.code).toBe('OD')
    expect(entry.date.toISOString().slice(0, 10)).toBe('2026-12-31')
    expect(entry.description).toBe("Report en fonds dédiés\u00a0: Camp d'été")
    expect(entry.lines.map((l) => [l.account.code, l.debit.toString(), l.credit.toString()])).toEqual([
      ['6894', '5000', '0'],
      ['194', '0', '5000'],
    ])
  })

  it('creates the missing accounts of the year with their official label', async () => {
    const { entryId } = await prepare.prepareFundEntry(b.companyId, input())
    const entry = await entryOf(entryId)
    expect(entry.lines.map((l) => l.account.label)).toEqual(["Reports en fonds dédiés sur subventions d'exploitation", "Fonds dédiés sur subventions d'exploitation"])
  })

  it('tags the 689x line 100 % to the fund and nothing else, and audits the change', async () => {
    const { entryId } = await prepare.prepareFundEntry(b.companyId, input())
    const entry = await entryOf(entryId)
    const tagged = entry.lines.find((l) => l.account.code === '6894')!
    expect(tagged.allocations.map((a) => [a.tagId, a.axisId, a.amount.toString()])).toEqual([[b.tags.camp, b.axisId, '5000']])
    expect(entry.lines.find((l) => l.account.code === '194')!.allocations).toEqual([])
    const audit = await prisma.auditLog.findMany({ where: { companyId: b.companyId, action: { in: ['ANALYTIC_ALLOCATIONS_UPDATE', 'PREPARE_DEDICATED_FUND_ENTRY'] } }, select: { action: true, metadata: true } })
    const ofEntry = audit.filter((a) => (a.metadata as { entryId?: string } | null)?.entryId === entryId)
    expect(ofEntry.map((a) => a.action).sort()).toEqual(['ANALYTIC_ALLOCATIONS_UPDATE', 'PREPARE_DEDICATED_FUND_ENTRY'])
  })

  it('books the amount the treasurer corrected', async () => {
    const { entryId } = await prepare.prepareFundEntry(b.companyId, input({ amountCents: 300_000 }))
    expect((await entryOf(entryId)).lines.map((l) => l.debit.toString())).toEqual(['3000', '0'])
  })

  it.each([
    [0, 'Saisissez un montant supérieur à zéro.'],
    [-100, 'Saisissez un montant supérieur à zéro.'],
    [1_000_001, "Le report ne peut pas dépasser les ressources étiquetées de l'exercice (10 000,00 €)."],
  ])('refuses a report of %i cents with a 400 and creates nothing', async (amountCents, message) => {
    await expect(prepare.prepareFundEntry(b.companyId, input({ amountCents }))).rejects.toMatchObject({ statusCode: 400, message })
    expect(await fundEntries()).toEqual([])
  })

  it('refuses a report when the resources span several natures, with the reason', async () => {
    await b.post(b.fy2026, '2026-04-01', '512000', '754110', '500.00', { tag: { code: '754110', tagId: b.tags.camp } })
    await expect(prepare.prepareFundEntry(b.companyId, input())).rejects.toMatchObject({ statusCode: 400, message: SEVERAL_NATURES_REASON })
  })

  it('books a utilisation on the nature of the fund: 19x debit, 789x credit tagged to the fund, up to the opening balance', async () => {
    await validatedReport()
    await b.post(b.fy2027, '2027-05-01', '6064', '512000', '3000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    const utilisation = input({ fiscalYearId: b.fy2027, kind: 'utilisation', amountCents: 300_000 })
    await expect(prepare.prepareFundEntry(b.companyId, { ...utilisation, amountCents: 500_001 })).rejects.toMatchObject({
      statusCode: 400,
      message: "L'utilisation ne peut pas dépasser le fonds disponible à l'ouverture (5 000,00 €).",
    })
    const { entryId } = await prepare.prepareFundEntry(b.companyId, utilisation)
    const entry = await entryOf(entryId)
    expect(entry.description).toBe("Utilisation de fonds dédiés\u00a0: Camp d'été")
    expect(entry.date.toISOString().slice(0, 10)).toBe('2027-12-31')
    expect(entry.lines.map((l) => [l.account.code, l.debit.toString(), l.credit.toString()])).toEqual([
      ['194', '3000', '0'],
      ['7894', '0', '3000'],
    ])
    expect(entry.lines.find((l) => l.account.code === '7894')!.allocations.map((a) => a.tagId)).toEqual([b.tags.camp])
  })

  it('refuses a utilisation of a tag without fund, with the reason', async () => {
    await expect(prepare.prepareFundEntry(b.companyId, input({ kind: 'utilisation', amountCents: 100 }))).rejects.toMatchObject({ statusCode: 400, message: NO_FUND_REASON })
  })

  it('is idempotent: preparing again creates nothing and answers the existing entry', async () => {
    const first = await prepare.prepareFundEntry(b.companyId, input())
    const second = await prepare.prepareFundEntry(b.companyId, input({ amountCents: 100_000 }))
    expect(second).toMatchObject({ entryId: first.entryId, created: false, status: 'draft', amountCents: 500_000 })
    expect(await fundEntries()).toHaveLength(1)
  })

  it('creates one entry only when two requests run at the same time', async () => {
    const results = await Promise.all([prepare.prepareFundEntry(b.companyId, input()), prepare.prepareFundEntry(b.companyId, input())])
    expect(results.filter((r) => r.created)).toHaveLength(1)
    expect(results[0].entryId).toBe(results[1].entryId)
    expect(await fundEntries()).toHaveLength(1)
  })

  it('answers the validated entry too, and prepares again once the draft is deleted', async () => {
    const draft = await prepare.prepareFundEntry(b.companyId, input())
    await entries.deleteDraftEntry(b.companyId, draft.entryId)
    const again = await prepare.prepareFundEntry(b.companyId, input())
    expect(again.created).toBe(true)
    expect(again.entryId).not.toBe(draft.entryId)
    await entries.validateEntries(b.companyId, [again.entryId])
    expect(await prepare.prepareFundEntry(b.companyId, input())).toMatchObject({ entryId: again.entryId, created: false, status: 'validated' })
  })

  it('refuses a closed fiscal year with the existing closed-year error', async () => {
    await prisma.fiscalYear.update({ where: { id: b.fy2026 }, data: { isClosed: true, closedAt: new Date('2027-02-01T00:00:00Z') } })
    await expect(prepare.prepareFundEntry(b.companyId, input())).rejects.toMatchObject({ name: 'ClosedFiscalYearError', statusCode: 409 })
  })

  it('refuses an archived tag with a 409 naming it, a company that is no association, and a tag or year of another company', async () => {
    const other = await seed(prisma, { siren: '962000002', slug: 'closure-prepare-b' })
    await expect(prepare.prepareFundEntry(b.companyId, input({ tagId: other.tags.camp }))).rejects.toMatchObject({ statusCode: 404 })
    await expect(prepare.prepareFundEntry(b.companyId, input({ fiscalYearId: other.fy2026 }))).rejects.toMatchObject({ statusCode: 404 })
    await prisma.company.update({ where: { id: other.companyId }, data: { legalType: 'SAS' } })
    await expect(prepare.prepareFundEntry(other.companyId, { ...input(), fiscalYearId: other.fy2026, tagId: other.tags.camp })).rejects.toMatchObject({ statusCode: 409 })
    await manage.updateAnalyticTag(b.companyId, b.tags.camp, { archived: true })
    await expect(prepare.prepareFundEntry(b.companyId, input())).rejects.toMatchObject({
      statusCode: 409,
      message: "L'étiquette « Camp d'été » est archivée\u00a0: rétablissez-la dans Axes analytiques pour passer l'écriture.",
    })
  })

  it('updates the closing balance of the fund once the draft is validated: 5 000 EUR, then 2 000 EUR after a utilisation of 3 000 EUR', async () => {
    const report = await prepare.prepareFundEntry(b.companyId, input())
    const closing = async (fiscalYearId: string) => (await funds.getDedicatedFunds(b.companyId, fiscalYearId)).funds.find((f) => f.tagId === b.tags.camp)!.amounts.closingCents
    expect(await closing(b.fy2026)).toBe(0)
    await entries.validateEntries(b.companyId, [report.entryId])
    expect(await closing(b.fy2026)).toBe(500_000)

    await b.post(b.fy2027, '2027-05-01', '6064', '512000', '3000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    const use = await prepare.prepareFundEntry(b.companyId, input({ fiscalYearId: b.fy2027, kind: 'utilisation', amountCents: 300_000 }))
    await entries.validateEntries(b.companyId, [use.entryId])
    expect(await closing(b.fy2027)).toBe(200_000)
  })
})
