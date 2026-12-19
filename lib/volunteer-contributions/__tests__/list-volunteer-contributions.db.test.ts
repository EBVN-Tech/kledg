/**
 * What GET /api/volunteer-contributions returns to the page (skipped
 * without the server): the refusal of a company, the fiscal years of the
 * selector, the entries of the year on accounts 86 and 87 with their
 * status, the totals of the validated ones only (ANC 2018-06 art. 211-3:
 * 86 debit minus credit, 87 credit minus debit) and the closed flag.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('volunteer_contribution_list')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let list: typeof import('../list-volunteer-contributions.service')
let create: typeof import('../create-volunteer-contribution.service')
let lifecycle: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let errors: typeof import('@/lib/accounting/errors')

describe.skipIf(!available)('listVolunteerContributions (PostgreSQL)', () => {
  let assoId: string
  let sasId: string
  let yearId: string
  let olderYearId: string

  beforeAll(async () => {
    await prepareTestDatabase('volunteer_contribution_list')
    ;({ prisma } = await import('@/lib/prisma'))
    list = await import('../list-volunteer-contributions.service')
    create = await import('../create-volunteer-contribution.service')
    lifecycle = await import('@/lib/accounting/services/entry-lifecycle.service')
    errors = await import('@/lib/accounting/errors')
  })

  beforeEach(async () => {
    await prepareTestDatabase('volunteer_contribution_list')
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso-list', siren: '970000021', legalType: 'ASSOCIATION' } })).id
    sasId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas-list', siren: '970000022', legalType: 'SAS' } })).id
    olderYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') } })).id
    yearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })).id
    await prisma.fiscalYear.create({ data: { companyId: sasId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  const hours = (fiscalYearId: string, extra: object = {}) =>
    create.createVolunteerContribution(assoId, { kind: 'benevolat', hours: '120', rate: '15', source: 'SMIC horaire brut 2026', fiscalYearId, ...extra })

  it('refuses a company with the reason of the page, no fiscal year and no report', async () => {
    const result = await list.listVolunteerContributions(sasId)
    expect(result.unsupportedReason).toBe(create.COMPANY_NOT_SUPPORTED_MESSAGE)
    expect(result.fiscalYears).toEqual([])
    expect(result.report).toBeNull()
  })

  it('answers an association without fiscal year with no report', async () => {
    const empty = (await prisma.company.create({ data: { name: 'Neuve', slug: 'neuve', siren: '970000023', legalType: 'ASSOCIATION' } })).id
    const result = await list.listVolunteerContributions(empty)
    expect(result).toEqual({ unsupportedReason: null, fiscalYears: [], report: null })
  })

  it('lists the fiscal years latest first and reads the open one by default, empty', async () => {
    const result = await list.listVolunteerContributions(assoId)
    expect(result.unsupportedReason).toBeNull()
    expect(result.fiscalYears.map((y) => y.year)).toEqual([2026, 2025])
    expect(result.report).toMatchObject({
      fiscalYear: { id: yearId, year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: false },
      entries: [],
      draftCount: 0,
      totals: { destinationCents: 0, categoryCents: 0 },
    })
  })

  it('lists a draft with its figures but leaves it out of the totals', async () => {
    const draft = await hours(yearId)
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: yearId })
    expect(report?.entries).toEqual([
      {
        entryId: draft.entryId,
        entryNumber: expect.any(String),
        date: '2026-12-31',
        label: 'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)',
        useAccount: '864',
        useLabel: 'Personnel bénévole',
        amountCents: 180_000,
        status: 'draft',
      },
    ])
    expect(report?.draftCount).toBe(1)
    expect(report?.totals).toEqual({ destinationCents: 0, categoryCents: 0 })
  })

  it('counts a validated entry in both totals and a draft only in the draft count', async () => {
    const validated = await hours(yearId)
    await prisma.$transaction((tx) => lifecycle.validateEntryInTx(tx, validated.entryId, assoId))
    await create.createVolunteerContribution(assoId, { kind: 'dons', amount: '300', description: 'Ordinateurs', fiscalYearId: yearId })
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: yearId })
    expect(report?.entries.map((e) => e.status).sort()).toEqual(['draft', 'validated'])
    expect(report?.totals).toEqual({ destinationCents: 180_000, categoryCents: 180_000 })
    expect(report?.draftCount).toBe(1)
  })

  it('shows a gap between the two totals when only one side is booked', async () => {
    const accounts = await prisma.account.createManyAndReturn({
      data: [
        { companyId: assoId, fiscalYearId: yearId, code: '864', label: 'Personnel bénévole', isPCG: true },
        { companyId: assoId, fiscalYearId: yearId, code: '871', label: 'Prestations en nature', isPCG: true },
        { companyId: assoId, fiscalYearId: yearId, code: '4011', label: 'Fournisseurs', isPCG: true },
      ],
    })
    const id = (code: string) => accounts.find((a) => a.code === code)!.id
    const journal = await prisma.journal.create({ data: { companyId: assoId, code: 'OD', label: 'Opérations diverses' } })
    // 864 debited for 500 against a non-class-8 account: the 87 side stays at 0
    const entry = await lifecycle.createEntry({
      companyId: assoId, fiscalYearId: yearId, journalId: journal.id, date: '2026-05-01', description: 'Déséquilibre de classe 8', status: 'validated',
      lines: [{ accountId: id('864'), debit: '500', credit: '0' }, { accountId: id('4011'), debit: '0', credit: '500' }],
    })
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: yearId })
    expect(report?.totals).toEqual({ destinationCents: 50_000, categoryCents: 0 })
    expect(report?.entries.map((e) => e.entryId)).toEqual([entry.id])
  })

  it('lists the entries of the year asked and none of another year', async () => {
    await hours(olderYearId)
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: yearId })
    expect(report?.entries).toEqual([])
    const older = await list.listVolunteerContributions(assoId, { fiscalYearId: olderYearId })
    expect(older.report?.entries).toHaveLength(1)
  })

  it('ignores entries that touch no account 86 or 87', async () => {
    const journal = await prisma.journal.create({ data: { companyId: assoId, code: 'OD', label: 'Opérations diverses' } })
    const accounts = await prisma.account.createManyAndReturn({
      data: [
        { companyId: assoId, fiscalYearId: yearId, code: '606', label: 'Achats', isPCG: true },
        { companyId: assoId, fiscalYearId: yearId, code: '512', label: 'Banque', isPCG: true },
      ],
    })
    await lifecycle.createEntry({
      companyId: assoId, fiscalYearId: yearId, journalId: journal.id, date: '2026-05-01', description: 'Achat', status: 'draft',
      lines: [{ accountId: accounts[0].id, debit: '10', credit: '0' }, { accountId: accounts[1].id, debit: '0', credit: '10' }],
    })
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: yearId })
    expect(report?.entries).toEqual([])
    expect(report?.draftCount).toBe(0)
  })

  it('flags a closed fiscal year', async () => {
    await prisma.fiscalYear.update({ where: { id: olderYearId }, data: { isClosed: true, closedAt: new Date('2026-02-01T00:00:00Z') } })
    const { report } = await list.listVolunteerContributions(assoId, { fiscalYearId: olderYearId })
    expect(report?.fiscalYear.closed).toBe(true)
  })

  it('answers a fiscal year of another company as missing (404)', async () => {
    const sasYear = (await prisma.fiscalYear.findFirstOrThrow({ where: { companyId: sasId } })).id
    await expect(list.listVolunteerContributions(assoId, { fiscalYearId: sasYear })).rejects.toBeInstanceOf(errors.NotFoundError)
  })
})
