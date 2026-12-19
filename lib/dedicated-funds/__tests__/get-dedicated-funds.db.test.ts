/**
 * Balances of the dedicated funds by tag against PostgreSQL (ANC 2018-06 art.
 * 132-1 to 132-3 and 320-2; skipped without the server). Two fiscal years:
 * opening = tagged 689x minus tagged 789x of the previous years, reports and
 * utilisations of the year, closing = opening + reports - utilisations. Same
 * lines as the analytic result: validated entries, closing entries excluded.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('dedicated_funds_balances')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { BOOK_ACCOUNTS, seedBooks, type Books } from '@/lib/invoices/__tests__/helpers/books'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let svc: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let manage: typeof import('@/lib/analytics/manage-analytics.service')
let tagging: typeof import('@/lib/analytics/set-entry-analytics.service')
let funds: typeof import('../get-dedicated-funds.service')
let axisService: typeof import('../funds-axis.service')
let inactive: typeof import('../inactive-funds')
let annexe: typeof import('@/lib/annexe/get-annexe.service')

const FUND_ACCOUNTS: Array<[string, string]> = [
  ['194000', "Fonds dédiés sur subventions d'exploitation"],
  ['195000', "Fonds dédiés sur contributions financières d'autres organismes"],
  ['196000', 'Fonds dédiés sur ressources liées à la générosité du public'],
  ['689400', "Reports en fonds dédiés sur subventions d'exploitation"],
  ['689500', "Reports en fonds dédiés sur contributions financières d'autres organismes"],
  ['689600', 'Reports en fonds dédiés sur ressources liées à la générosité du public'],
  ['789400', "Utilisations des fonds dédiés sur subventions d'exploitation"],
  ['120000', "Résultat de l'exercice (bénéfice)"],
]

describe.skipIf(!available)('dedicated funds balances (PostgreSQL)', () => {
  let books: Books
  let other: Books
  let previousFy: string
  let currentFy: string
  let accounts: Record<string, Record<string, string>>
  let tags: Record<'camp' | 'dons' | 'mixte' | 'vide' | 'archiveVide', string>
  let axisId: string

  beforeAll(async () => {
    await prepareTestDatabase('dedicated_funds_balances')
    ;({ prisma } = await import('@/lib/prisma'))
    svc = await import('@/lib/accounting/services/entry-lifecycle.service')
    manage = await import('@/lib/analytics/manage-analytics.service')
    tagging = await import('@/lib/analytics/set-entry-analytics.service')
    funds = await import('../get-dedicated-funds.service')
    axisService = await import('../funds-axis.service')
    inactive = await import('../inactive-funds')
    annexe = await import('@/lib/annexe/get-annexe.service')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  async function accountIds(companyId: string, fiscalYearId: string) {
    const rows = await prisma.account.findMany({ where: { companyId, fiscalYearId }, select: { id: true, code: true } })
    return Object.fromEntries(rows.map((r) => [r.code, r.id]))
  }

  type Entry = { id: string; lines: Array<{ id: string; account: { code: string } }> }
  const lineOf = (e: Entry, code: string) => e.lines.find((l) => l.account.code === code)!.id

  async function post(
    fiscalYearId: string,
    date: string,
    debit: string,
    credit: string,
    amount: string,
    options: { journal?: string; tag?: { code: string; tagId: string }; draft?: boolean; closing?: boolean; company?: Books } = {},
  ): Promise<Entry> {
    const b = options.company ?? books
    const acc = options.company ? await accountIds(b.companyId, fiscalYearId) : accounts[fiscalYearId]
    const journalId = options.journal ? (await prisma.journal.findFirstOrThrow({ where: { companyId: b.companyId, code: options.journal } })).id : b.journals.OD
    const entry = (await svc.createEntry({
      companyId: b.companyId,
      journalId,
      date,
      description: `Écriture ${date}`,
      reference: null,
      status: options.draft ? 'draft' : 'validated',
      closingEntry: options.closing,
      lines: [
        { accountId: acc[debit], debit: amount, credit: '0' },
        { accountId: acc[credit], debit: '0', credit: amount },
      ],
    })) as unknown as Entry
    if (options.tag) {
      await tagging.setEntryAnalytics(b.companyId, entry.id, {
        lines: [{ lineId: lineOf(entry, options.tag.code), axes: [{ axisId, shares: [{ tagId: options.tag.tagId, percent: 100 }] }] }],
      })
    }
    return entry
  }

  beforeEach(async () => {
    await prepareTestDatabase('dedicated_funds_balances')
    books = await seedBooks(prisma, svc, { siren: '960000001', slug: 'funds-a' })
    other = await seedBooks(prisma, svc, { siren: '960000002', slug: 'funds-b' })
    // The books' closed 2025 year takes no entry: the previous year is their open 2026 one, the year read is a new 2027 one
    previousFy = books.fiscalYearId
    currentFy = (await prisma.fiscalYear.create({ data: { companyId: books.companyId, year: 2027, startDate: new Date('2027-01-01T00:00:00Z'), endDate: new Date('2027-12-31T00:00:00Z') } })).id
    await prisma.company.update({ where: { id: books.companyId }, data: { legalType: 'ASSOCIATION' } })
    for (const [code, label] of BOOK_ACCOUNTS) await prisma.account.create({ data: { companyId: books.companyId, fiscalYearId: currentFy, code, label } })
    for (const b of [books, other]) {
      for (const code of ['AN', 'CL']) await prisma.journal.create({ data: { companyId: b.companyId, code, label: code } })
      for (const fiscalYearId of b.companyId === books.companyId ? [previousFy, currentFy] : [b.fiscalYearId]) {
        for (const [code, label] of FUND_ACCOUNTS) await prisma.account.create({ data: { companyId: b.companyId, fiscalYearId, code, label } })
      }
    }
    accounts = { [currentFy]: await accountIds(books.companyId, currentFy), [previousFy]: await accountIds(books.companyId, previousFy) }
    const { axis } = await axisService.ensureDedicatedFundsAxis(books.companyId)
    axisId = axis.id
    const tag = async (name: string) => (await manage.createAnalyticTag(books.companyId, axis.id, { name })).id
    tags = {
      camp: await tag("Camp d'été"),
      dons: await tag('Dons affectés'),
      mixte: await tag('Mixte'),
      vide: await tag('Sans écriture'),
      archiveVide: await tag('Archivé vide'),
    }
  })

  /** The scenario of the issue, over a previous year (2026) and the year read (2027). Amounts in euros. */
  async function scenario() {
    const fyCur = currentFy
    const camp = (code: string) => ({ code, tagId: tags.camp })
    // previous year: a 10 000 grant for the camp, 2 500 spent, 6 000 reported to fund 194
    await post(previousFy, '2026-03-01', '512000', '706000', '10000.00', { journal: 'VE', tag: camp('706000') })
    await post(previousFy, '2026-06-01', '6064', '512000', '2500.00', { journal: 'AC', tag: camp('6064') })
    await post(previousFy, '2026-12-31', '689400', '194000', '6000.00', { tag: camp('689400') })
    // year read: the opening entry carries the fund, then reports, a utilisation, other natures
    await post(fyCur, '2027-01-01', '512000', '194000', '6000.00', { journal: 'AN' })
    await post(fyCur, '2027-09-01', '689400', '194000', '1000.00', { tag: camp('689400') })
    await post(fyCur, '2027-10-01', '194000', '789400', '2500.00', { tag: camp('789400') })
    await post(fyCur, '2027-12-31', '689600', '196000', '2000.00', { tag: { code: '689600', tagId: tags.dons } })
    await post(fyCur, '2027-12-31', '689400', '194000', '700.00', { tag: { code: '689400', tagId: tags.mixte } })
    await post(fyCur, '2027-12-31', '689500', '195000', '300.00', { tag: { code: '689500', tagId: tags.mixte } })
    await post(fyCur, '2027-05-01', '512000', '706000', '400.00', { journal: 'VE', tag: { code: '706000', tagId: tags.vide } })
    // A manual report without tag
    await post(fyCur, '2027-12-31', '689400', '194000', '500.00')
    // Not counted: a draft and a closing entry
    await post(fyCur, '2027-12-30', '689400', '194000', '9999.00', { tag: camp('689400'), draft: true })
    await post(fyCur, '2027-12-31', '706000', '120000', '400.00', { journal: 'CL', closing: true, tag: { code: '706000', tagId: tags.vide } })
    await manage.updateAnalyticTag(books.companyId, tags.dons, { archived: true })
    await manage.updateAnalyticTag(books.companyId, tags.archiveVide, { archived: true })
    // A tag of another company, with its own lines, never read
    const otherAxis = await manage.createAnalyticAxis(other.companyId, { name: 'Fonds dédiés', tags: ['Projet'] })
    await prisma.analyticAxis.update({ where: { id: otherAxis.id }, data: { purpose: 'DEDICATED_FUNDS' } })
  }

  const fund = (report: Awaited<ReturnType<typeof funds.getDedicatedFunds>>, name: string) => report.funds.find((f) => f.name === name)!

  it('reads opening, reports, utilisations and closing of each tag over two fiscal years', async () => {
    await scenario()
    const yPrev = await funds.getDedicatedFunds(books.companyId, previousFy)
    expect(fund(yPrev, "Camp d'été")).toMatchObject({ nature: '194', amounts: { openingCents: 0, reportsCents: 600000, utilisationsCents: 0, closingCents: 600000 } })

    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    expect(fund(yCur, "Camp d'été")).toMatchObject({
      nature: '194',
      amounts: { openingCents: 600000, reportsCents: 100000, utilisationsCents: 250000, closingCents: 450000 },
    })
    expect(fund(yCur, 'Dons affectés')).toMatchObject({
      nature: '196',
      archived: true,
      amounts: { openingCents: 0, reportsCents: 200000, utilisationsCents: 0, closingCents: 200000 },
    })
  })

  it('returns the analytic result of the tag for the year: tagged class 7 minus tagged class 6, reports and utilisations included', async () => {
    await scenario()
    const yPrev = await funds.getDedicatedFunds(books.companyId, previousFy)
    // 10 000 - 2 500 - 6 000
    expect(fund(yPrev, "Camp d'été").resultCents).toBe(150000)
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    // 2 500 of 789x - 1 000 of 689x, the draft excluded
    expect(fund(yCur, "Camp d'été").resultCents).toBe(150000)
    // The closing entry on the sales line is excluded: only the 400 sale counts
    expect(fund(yCur, 'Sans écriture').resultCents).toBe(40000)
    expect(fund(yCur, 'Dons affectés').resultCents).toBe(-200000)
  })

  it('leaves out the draft entry and the closing entry', async () => {
    await scenario()
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    expect(fund(yCur, "Camp d'été").amounts.reportsCents).toBe(100000)
  })

  it('returns a tag with several natures as mixed, with its amounts split by nature', async () => {
    await scenario()
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    const mixte = fund(yCur, 'Mixte')
    expect(mixte.nature).toBe('mixed')
    expect(mixte.amounts).toEqual({ openingCents: 0, reportsCents: 100000, utilisationsCents: 0, closingCents: 100000 })
    expect(mixte.byNature.map((n) => [n.nature, n.reportsCents, n.closingCents])).toEqual([
      ['194', 70000, 70000],
      ['195', 30000, 30000],
    ])
  })

  it('gives no nature to a tag without 689x or 789x line, and hides an archived tag whose amounts are all zero', async () => {
    await scenario()
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    expect(fund(yCur, 'Sans écriture')).toMatchObject({ nature: null, byNature: [], amounts: { openingCents: 0, closingCents: 0 } })
    expect(yCur.funds.map((f) => f.name)).toEqual(["Camp d'été", 'Dons affectés', 'Mixte', 'Sans écriture'])
  })

  it('adds a "Sans étiquette" row per nature: the closing balance of 19x minus the sum of its tags, omitted when zero', async () => {
    await scenario()
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    // 194: 6 000 (opening entry) + 1 000 + 700 + 500 - 2 500 = 5 700; tags 4 500 + 700
    expect(yCur.untagged).toEqual([{ nature: '194', openingCents: 0, reportsCents: 50000, utilisationsCents: 0, closingCents: 50000 }])
    // 195 and 196 reconcile with their tags: no row
    expect(yCur.untagged.map((r) => r.nature)).not.toContain('195')
    expect(yCur.untagged.map((r) => r.nature)).not.toContain('196')
  })

  it('totals the rows and equals the closing balance of the 19x accounts', async () => {
    await scenario()
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    expect(yCur.totals).toEqual({ openingCents: 600000, reportsCents: 450000, utilisationsCents: 250000, closingCents: 800000 })
    // 194: 5 700, 195: 300, 196: 2 000
    expect(yCur.totals.closingCents).toBe(570000 + 30000 + 200000)
  })

  it('shows no "Sans étiquette" row and zero totals for an association without fund', async () => {
    const yCur = await funds.getDedicatedFunds(books.companyId, currentFy)
    expect(yCur.untagged).toEqual([])
    expect(yCur.totals).toEqual({ openingCents: 0, reportsCents: 0, utilisationsCents: 0, closingCents: 0 })
  })

  it('refuses a fiscal year of another company with a 404', async () => {
    await expect(funds.getDedicatedFunds(books.companyId, other.fiscalYearId)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('returns no row for a company without funds axis', async () => {
    const report = await funds.getDedicatedFunds(other.companyId, other.fiscalYearId)
    expect(report.axis).toBeNull()
    expect(report.funds).toEqual([])
  })

  it('finds the tags with a class 6 charge other than 689x in the year or in the previous one', async () => {
    await scenario()
    // The camp spent 2 500 on 6064 in 2026: it counts for 2026 and for 2027; the other tags only carry 689x or sales
    expect([...(await inactive.loadChargedTagIds(books.companyId, previousFy, axisId))]).toEqual([tags.camp])
    expect([...(await inactive.loadChargedTagIds(books.companyId, currentFy, axisId))]).toEqual([tags.camp])
  })

  it('reads an annexe note of the funds of an association, with the funds without expense over two years', async () => {
    await scenario()
    const view = await annexe.loadAnnexe(books.companyId, currentFy, { category: 'small', confirmed: true, groupMember: null, employees: null, access: null })
    const note = view.annexe.notes.find((n) => n.id === 'dedicated-funds')!
    const table = note.blocks.find((b) => b.kind === 'table')
    expect(table?.kind === 'table' && table.rows.map((r) => r[0])).toEqual([
      "Subventions d'exploitation",
      "dont Camp d'été",
      'dont Mixte',
      'dont sans étiquette',
      "Contributions financières d'autres organismes",
      'dont Mixte',
      'Ressources liées à la générosité du public',
      'dont Dons affectés',
      'Total',
    ])
    const texts = note.blocks.flatMap((b) => (b.kind === 'paragraph' ? [b.text.replace(/\u00a0/g, ' ')] : []))
    // Dons affectés 2 000 + Mixte 1 000: no charge in 2026 nor 2027; the camp spent in 2026
    expect(texts).toContain('Dont fonds dédiés correspondant à des projets sans dépense au cours des deux derniers exercices : 3 000,00 €.')
    expect(texts).toContain('Fonds concernés : Dons affectés, Mixte.')
  })

  it('leaves a company out of the funds note', async () => {
    await scenario()
    await prisma.company.update({ where: { id: books.companyId }, data: { legalType: 'SAS' } })
    const view = await annexe.loadAnnexe(books.companyId, currentFy, { category: 'small', confirmed: true, groupMember: null, employees: null, access: null })
    expect(view.annexe.notes.map((n) => n.id)).not.toContain('dedicated-funds')
  })
})
