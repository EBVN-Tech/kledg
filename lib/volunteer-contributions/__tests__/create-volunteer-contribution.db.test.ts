/**
 * Creation of a contribution volontaire en nature against PostgreSQL
 * (skipped without the server): the draft OD entry of each kind, the
 * valuation of volunteer hours, the accounts the treasurer may choose, the
 * refusals (company, closed year, bad input) and the audit row.
 *
 * Sources: règlement ANC 2018-06 art. 211-3 (class 8) and art. 320-2
 * (accounts 860 to 864, 870 to 875).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('volunteer_contribution_create')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let service: typeof import('../create-volunteer-contribution.service')
let errors: typeof import('@/lib/accounting/errors')

const HOURS = { kind: 'benevolat' as const, hours: '120', rate: '15,00', source: 'SMIC horaire brut 2026' }

describe.skipIf(!available)('createVolunteerContribution (PostgreSQL)', () => {
  let assoId: string
  let sasId: string
  let yearId: string
  let closedYearId: string

  async function linesOf(entryId: string) {
    const lines = await prisma.entryLine.findMany({ where: { accountingEntryId: entryId }, select: { debit: true, credit: true, account: { select: { code: true } } } })
    return lines.map((l) => [l.account.code, l.debit.toString(), l.credit.toString()]).sort()
  }

  beforeAll(async () => {
    await prepareTestDatabase('volunteer_contribution_create')
    ;({ prisma } = await import('@/lib/prisma'))
    service = await import('../create-volunteer-contribution.service')
    errors = await import('@/lib/accounting/errors')
  })

  beforeEach(async () => {
    await prepareTestDatabase('volunteer_contribution_create')
    assoId = (await prisma.company.create({ data: { name: 'Asso', slug: 'asso', siren: '970000011', legalType: 'ASSOCIATION' } })).id
    sasId = (await prisma.company.create({ data: { name: 'SAS', slug: 'sas', siren: '970000012', legalType: 'SAS' } })).id
    closedYearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') } })).id
    yearId = (await prisma.fiscalYear.create({ data: { companyId: assoId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })).id
    await prisma.fiscalYear.update({ where: { id: closedYearId }, data: { isClosed: true, closedAt: new Date('2026-02-01T00:00:00Z') } })
    await prisma.fiscalYear.create({ data: { companyId: sasId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('creates one draft OD entry of 1 800,00 € for 120 h at 15,00 € (864 debit, 875 credit)', async () => {
    const result = await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId })
    expect(result).toMatchObject({ amountCents: 180_000, label: 'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)', useAccount: '864', creditAccount: '875' })

    const entries = await prisma.accountingEntry.findMany({ where: { companyId: assoId }, include: { journal: true } })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: result.entryId, status: 'draft', description: 'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)', fiscalYearId: yearId })
    expect(entries[0].journal.code).toBe('OD')
    expect(await linesOf(result.entryId)).toEqual([['864', '1800', '0'], ['875', '0', '1800']])
  })

  it('dates the entry on the last day of the fiscal year by default and keeps a date inside the year', async () => {
    const byDefault = await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId })
    const chosen = await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId, date: '2026-03-15' })
    const dates = await prisma.accountingEntry.findMany({ where: { id: { in: [byDefault.entryId, chosen.entryId] } }, select: { id: true, date: true } })
    const day = (id: string) => dates.find((d) => d.id === id)!.date.toISOString().slice(0, 10)
    expect(day(byDefault.entryId)).toBe('2026-12-31')
    expect(day(chosen.entryId)).toBe('2026-03-15')
  })

  it('takes the open fiscal year when none is given', async () => {
    const result = await service.createVolunteerContribution(assoId, HOURS)
    const entry = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: result.entryId } })
    expect(entry.fiscalYearId).toBe(yearId)
  })

  it('rounds hours with two decimals to the cent, half away from zero', async () => {
    // 12,5 h x 11,15 € = 139,375 € -> 139,38 €
    const result = await service.createVolunteerContribution(assoId, { kind: 'benevolat', hours: '12,5', rate: '11,15', source: 'Taux maison', fiscalYearId: yearId })
    expect(result.amountCents).toBe(13_938)
    expect(await linesOf(result.entryId)).toEqual([['864', '139.38', '0'], ['875', '0', '139.38']])
  })

  it('books prestations on 871 credit and 862 debit, and dons on 870 credit and 860 debit, by default', async () => {
    const prestations = await service.createVolunteerContribution(assoId, { kind: 'prestations', amount: '300', description: 'Salle prêtée par la mairie', fiscalYearId: yearId })
    const dons = await service.createVolunteerContribution(assoId, { kind: 'dons', amount: '50,50', description: 'Ordinateurs reçus', fiscalYearId: yearId })
    expect(await linesOf(prestations.entryId)).toEqual([['862', '300', '0'], ['871', '0', '300']])
    expect(await linesOf(dons.entryId)).toEqual([['860', '50.5', '0'], ['870', '0', '50.5']])
    expect(prestations.label).toBe('Prestations en nature\u00a0: Salle prêtée par la mairie')
    expect(dons.label).toBe('Dons en nature\u00a0: Ordinateurs reçus')
  })

  it.each(['860', '861', '862', '864'])('lets the treasurer debit use account %s instead of the default', async (useAccount) => {
    const result = await service.createVolunteerContribution(assoId, { kind: 'dons', amount: '100', description: 'Don', useAccount, fiscalYearId: yearId })
    expect(await linesOf(result.entryId)).toEqual([[useAccount, '100', '0'], ['870', '0', '100']].sort())
  })

  it.each(['863', '870', '875', '60', ''])('refuses use account %s (400)', async (useAccount) => {
    const call = service.createVolunteerContribution(assoId, { kind: 'dons', amount: '100', description: 'Don', useAccount, fiscalYearId: yearId })
    await expect(call).rejects.toBeInstanceOf(errors.ValidationError)
    expect(await prisma.accountingEntry.count()).toBe(0)
  })

  it('keeps benevolat on 864 whatever use account is given', async () => {
    const result = await service.createVolunteerContribution(assoId, { ...HOURS, useAccount: '861', fiscalYearId: yearId })
    expect(result.useAccount).toBe('864')
  })

  it.each([
    ['no rate', { ...HOURS, rate: undefined }, 'taux horaire'],
    ['no source', { ...HOURS, source: undefined }, 'source du taux'],
    ['a blank source', { ...HOURS, source: '   ' }, 'source du taux'],
    ['no hours', { ...HOURS, hours: undefined }, "nombre d'heures"],
    ['zero hours', { ...HOURS, hours: '0' }, "nombre d'heures"],
    ['three decimals of hours', { ...HOURS, hours: '1,255' }, "nombre d'heures"],
    ['more than 100 000 hours', { ...HOURS, hours: '100000,01' }, "nombre d'heures"],
    ['a zero rate', { ...HOURS, rate: '0' }, 'taux horaire'],
    ['a negative rate', { ...HOURS, rate: '-5' }, 'taux horaire'],
    ['a rate above 9 999,99 €', { ...HOURS, rate: '10000' }, 'taux horaire'],
    ['a source of 121 characters', { ...HOURS, source: 'x'.repeat(121) }, 'source du taux'],
    ['a value below one cent after rounding', { ...HOURS, hours: '0,3', rate: '0,01' }, 'inférieur à 0,01'],
    ['a prestation without description', { kind: 'prestations' as const, amount: '10' }, 'description'],
    ['a description of 201 characters', { kind: 'dons' as const, amount: '10', description: 'x'.repeat(201) }, 'description'],
    ['no amount', { kind: 'dons' as const, description: 'Don' }, 'montant'],
    ['a zero amount', { kind: 'dons' as const, amount: '0', description: 'Don' }, 'montant'],
    ['a negative amount', { kind: 'dons' as const, amount: '-3', description: 'Don' }, 'montant'],
    ['an amount with three decimals', { kind: 'dons' as const, amount: '1,005', description: 'Don' }, 'montant'],
    ['an amount above 999 999 999,99 €', { kind: 'dons' as const, amount: '1000000000', description: 'Don' }, 'montant'],
  ])('refuses %s (400) and writes nothing', async (_name, input, fragment) => {
    const call = service.createVolunteerContribution(assoId, { ...input, fiscalYearId: yearId })
    await expect(call).rejects.toSatisfy((e: unknown) => e instanceof errors.ValidationError && e.message.toLowerCase().includes(fragment))
    expect(await prisma.accountingEntry.count()).toBe(0)
  })

  it('refuses a date outside the fiscal year (400)', async () => {
    const call = service.createVolunteerContribution(assoId, { ...HOURS, date: '2027-01-01', fiscalYearId: yearId })
    await expect(call).rejects.toSatisfy((e: unknown) => e instanceof errors.ValidationError && e.message.includes('du 01/01/2026 au 31/12/2026'))
  })

  it('refuses a company with a "non géré" message (409)', async () => {
    const sasYear = (await prisma.fiscalYear.findFirstOrThrow({ where: { companyId: sasId } })).id
    const call = service.createVolunteerContribution(sasId, { ...HOURS, fiscalYearId: sasYear })
    await expect(call).rejects.toSatisfy((e: unknown) => e instanceof errors.ConflictError && e.message.includes('non géré'))
    expect(await prisma.accountingEntry.count({ where: { companyId: sasId } })).toBe(0)
  })

  it('refuses a closed fiscal year (409)', async () => {
    const call = service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: closedYearId })
    await expect(call).rejects.toBeInstanceOf(errors.ClosedFiscalYearError)
    expect(await prisma.accountingEntry.count()).toBe(0)
  })

  it('refuses a fiscal year of another company (404)', async () => {
    const sasYear = (await prisma.fiscalYear.findFirstOrThrow({ where: { companyId: sasId } })).id
    await expect(service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: sasYear })).rejects.toBeInstanceOf(errors.NotFoundError)
  })

  it('creates the missing 86x and 87x accounts and the OD journal once, and reuses them', async () => {
    await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId })
    await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId })
    const accounts = await prisma.account.findMany({ where: { companyId: assoId, fiscalYearId: yearId, code: { in: ['864', '875'] } }, select: { code: true } })
    expect(accounts.map((a) => a.code).sort()).toEqual(['864', '875'])
    expect(await prisma.journal.count({ where: { companyId: assoId, code: 'OD' } })).toBe(1)
    expect(await prisma.accountingEntry.count({ where: { companyId: assoId } })).toBe(2)
  })

  it('audits the creation with the entry, the kind and the amount', async () => {
    const result = await service.createVolunteerContribution(assoId, { ...HOURS, fiscalYearId: yearId })
    const rows = await prisma.auditLog.findMany({ where: { companyId: assoId, action: 'VOLUNTEER_CONTRIBUTION_CREATE' } })
    expect(rows).toHaveLength(1)
    expect(rows[0].metadata).toMatchObject({ entryId: result.entryId, kind: 'benevolat', amountCents: 180_000, fiscalYearId: yearId })
  })
})
