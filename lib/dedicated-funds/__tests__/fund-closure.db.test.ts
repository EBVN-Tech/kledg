/**
 * What the Fonds dédiés page reads to close a fiscal year: per tag, the
 * proposal of a report or a utilisation (ANC 2018-06 art. 132-1 to 132-3),
 * the 689x or 789x entries the year already holds, and the closed or archived
 * state that hides the button. Skipped without the test server.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('fund_closure_read')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { NO_FUND_REASON, NO_RESOURCE_REASON, SEVERAL_NATURES_REASON, ZERO_RESULT_REASON } from '../proposal'
import type { FundsBooks } from './helpers/funds-books'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let funds: typeof import('../get-dedicated-funds.service')
let manage: typeof import('@/lib/analytics/manage-analytics.service')
let seed: typeof import('./helpers/funds-books').seedFundsBooks

describe.skipIf(!available)('closure proposals of the dedicated funds (PostgreSQL)', () => {
  let b: FundsBooks

  beforeAll(async () => {
    await prepareTestDatabase('fund_closure_read')
    ;({ prisma } = await import('@/lib/prisma'))
    funds = await import('../get-dedicated-funds.service')
    manage = await import('@/lib/analytics/manage-analytics.service')
    ;({ seedFundsBooks: seed } = await import('./helpers/funds-books'))
  })

  beforeEach(async () => {
    await prepareTestDatabase('fund_closure_read')
    b = await seed(prisma, { siren: '961000001', slug: 'closure-read' })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  const closure = async (fiscalYearId: string, tagId: string) => (await funds.getDedicatedFunds(b.companyId, fiscalYearId)).funds.find((f) => f.tagId === tagId)!.closure

  /** The 689x and 194 accounts of 2026, which the tests book by hand (the service creates them for the real entries). */
  async function fundAccounts() {
    await prisma.account.create({ data: { companyId: b.companyId, fiscalYearId: b.fy2026, code: '6894', label: 'Reports' } })
    await prisma.account.create({ data: { companyId: b.companyId, fiscalYearId: b.fy2026, code: '194', label: 'Fonds dédiés' } })
  }

  /** Summer camp of the issue: subvention 74 of 10 000, tagged charges of 5 000. */
  async function camp() {
    await b.post(b.fy2026, '2026-03-01', '512000', '741000', '10000.00', { tag: { code: '741000', tagId: b.tags.camp } })
    await b.post(b.fy2026, '2026-06-01', '6064', '512000', '5000.00', { tag: { code: '6064', tagId: b.tags.camp } })
  }

  it('proposes a report of 5 000 EUR on 194 for the summer camp, with the tagged resources as maximum', async () => {
    await camp()
    const c = await closure(b.fy2026, b.tags.camp)
    expect(c.proposal).toEqual({ kind: 'report', nature: '194', amountCents: 500_000, maxCents: 1_000_000 })
    expect(c.entries).toEqual([])
  })

  it('reads the nature of the resource: 755 gives 195 and a don manuel 75411 gives 196', async () => {
    await b.post(b.fy2026, '2026-03-01', '512000', '755000', '2000.00', { tag: { code: '755000', tagId: b.tags.contrib } })
    await b.post(b.fy2026, '2026-03-02', '512000', '754110', '800.00', { tag: { code: '754110', tagId: b.tags.dons } })
    expect((await closure(b.fy2026, b.tags.contrib)).proposal).toMatchObject({ kind: 'report', nature: '195', amountCents: 200_000 })
    expect((await closure(b.fy2026, b.tags.dons)).proposal).toMatchObject({ kind: 'report', nature: '196', amountCents: 80_000 })
  })

  it('proposes a utilisation of the loss, capped by the fund at the opening, with the nature of the fund', async () => {
    await camp()
    // The report of 2026 is a validated 6894 line tagged to the camp: the fund at the opening of 2027
    await fundAccounts()
    await b.post(b.fy2026, '2026-12-31', '6894', '194', '5000.00', { tag: { code: '6894', tagId: b.tags.camp } })
    await b.post(b.fy2027, '2027-05-01', '6064', '512000', '3000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    expect((await closure(b.fy2027, b.tags.camp)).proposal).toEqual({ kind: 'utilisation', nature: '194', amountCents: 300_000, maxCents: 500_000 })
    await b.post(b.fy2027, '2027-06-01', '6064', '512000', '4000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    expect((await closure(b.fy2027, b.tags.camp)).proposal).toMatchObject({ kind: 'utilisation', amountCents: 500_000 })
  })

  it('gives each reason: no fund, several natures, no tagged resource, equal result, nothing tagged', async () => {
    // A loss without fund
    await b.post(b.fy2026, '2026-04-01', '6064', '512000', '100.00', { tag: { code: '6064', tagId: b.tags.autre } })
    expect((await closure(b.fy2026, b.tags.autre)).proposal).toEqual({ kind: 'none', reason: NO_FUND_REASON })
    // Two natures on one tag
    await b.post(b.fy2026, '2026-03-01', '512000', '741000', '1000.00', { tag: { code: '741000', tagId: b.tags.contrib } })
    await b.post(b.fy2026, '2026-03-02', '512000', '754110', '500.00', { tag: { code: '754110', tagId: b.tags.contrib } })
    expect((await closure(b.fy2026, b.tags.contrib)).proposal).toEqual({ kind: 'none', reason: SEVERAL_NATURES_REASON })
    // A positive result from an income that is no dedicated resource
    await b.post(b.fy2026, '2026-03-03', '512000', '706000', '300.00', { tag: { code: '706000', tagId: b.tags.dons } })
    expect((await closure(b.fy2026, b.tags.dons)).proposal).toEqual({ kind: 'none', reason: NO_RESOURCE_REASON })
    // Resources equal to the charges
    await b.post(b.fy2026, '2026-03-04', '512000', '741000', '200.00', { tag: { code: '741000', tagId: b.tags.camp } })
    await b.post(b.fy2026, '2026-03-05', '6064', '512000', '200.00', { tag: { code: '6064', tagId: b.tags.camp } })
    expect((await closure(b.fy2026, b.tags.camp)).proposal).toEqual({ kind: 'none', reason: ZERO_RESULT_REASON })
    // A tag without any line in the year
    expect((await closure(b.fy2027, b.tags.dons)).proposal).toEqual({ kind: 'none', reason: null })
  })

  it('shows the 689x entry of the year, draft or validated, and offers no proposal for that tag', async () => {
    await camp()
    await fundAccounts()
    const draftId = await b.post(b.fy2026, '2026-12-31', '6894', '194', '3000.00', { tag: { code: '6894', tagId: b.tags.camp }, draft: true })
    let c = await closure(b.fy2026, b.tags.camp)
    expect(c.proposal).toBeNull()
    expect(c.entries).toEqual([{ entryId: draftId, kind: 'report', nature: '194', amountCents: 300_000, status: 'draft' }])

    const validated = await b.post(b.fy2026, '2026-12-31', '6894', '194', '1.00', { tag: { code: '6894', tagId: b.tags.camp } })
    c = await closure(b.fy2026, b.tags.camp)
    expect(c.entries.map((e) => [e.entryId, e.status])).toEqual(expect.arrayContaining([[draftId, 'draft'], [validated, 'validated']]))
  })

  it('carries the closed state of the fiscal year and gives no proposal in a closed year', async () => {
    await camp()
    expect((await funds.getDedicatedFunds(b.companyId, b.fy2026)).fiscalYear.closed).toBe(false)
    await prisma.fiscalYear.update({ where: { id: b.fy2026 }, data: { isClosed: true, closedAt: new Date('2027-02-01T00:00:00Z') } })
    const report = await funds.getDedicatedFunds(b.companyId, b.fy2026)
    expect(report.fiscalYear.closed).toBe(true)
    expect(report.funds.find((f) => f.tagId === b.tags.camp)!.closure.proposal).toBeNull()
  })

  it('gives no proposal for an archived tag that still holds a fund', async () => {
    await camp()
    await fundAccounts()
    await b.post(b.fy2026, '2026-12-31', '6894', '194', '5000.00', { tag: { code: '6894', tagId: b.tags.camp } })
    await b.post(b.fy2027, '2027-05-01', '6064', '512000', '3000.00', { tag: { code: '6064', tagId: b.tags.camp } })
    expect((await closure(b.fy2027, b.tags.camp)).proposal).toMatchObject({ kind: 'utilisation' })
    await manage.updateAnalyticTag(b.companyId, b.tags.camp, { archived: true })
    expect((await closure(b.fy2027, b.tags.camp)).proposal).toBeNull()
  })
})
