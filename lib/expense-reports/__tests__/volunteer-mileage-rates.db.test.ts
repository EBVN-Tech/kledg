/**
 * Volunteer mileage rates against PostgreSQL (skipped without the server):
 * one rate per company, year and vehicle class, replaced by a second PUT,
 * listed by year (newest first), kept apart from other companies, and only
 * for an association. Isolation by row level security itself is attacked in
 * lib/rls/__tests__/tenant-isolation.db.test.ts (the table is in
 * lib/rls/tables.ts).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('volunteer_rates')
})

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let rates: typeof import('../volunteer-mileage-rates.service')

const car = { year: 2026, vehicleClass: 'CAR' as const, rate: 0.335, source: 'décision du bureau du 12/01/2026' }

async function company(siren: string, legalType: 'ASSOCIATION' | 'SARL') {
  return prisma.company.create({ data: { name: `Org ${siren}`, slug: `org-${siren}`, siren, legalType }, select: { id: true } })
}

describe.skipIf(!available)('volunteer mileage rates (PostgreSQL)', () => {
  let assoc: string
  let other: string
  let sarl: string

  beforeAll(async () => {
    await prepareTestDatabase('volunteer_rates')
    ;({ prisma } = await import('@/lib/prisma'))
    rates = await import('../volunteer-mileage-rates.service')
  })
  beforeEach(async () => {
    await prepareTestDatabase('volunteer_rates')
    assoc = (await company('900000401', 'ASSOCIATION')).id
    other = (await company('900000402', 'ASSOCIATION')).id
    sarl = (await company('900000403', 'SARL')).id
  })
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('stores a rate in thousandths of a euro with its source', async () => {
    const stored = await rates.setVolunteerRate(assoc, car)
    expect(stored).toEqual({ year: 2026, vehicleClass: 'CAR', rateMilli: 335, rate: 0.335, source: 'décision du bureau du 12/01/2026' })
    const rows = await prisma.volunteerMileageRate.findMany({ where: { companyId: assoc } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ year: 2026, vehicleClass: 'CAR', rateMilli: 335 })
  })

  it('replaces the rate of the same company, year and class, and keeps the other classes and years', async () => {
    await rates.setVolunteerRate(assoc, car)
    await rates.setVolunteerRate(assoc, { ...car, vehicleClass: 'TWO_WHEELER', rate: 0.15, source: 'AG' })
    await rates.setVolunteerRate(assoc, { ...car, year: 2025, rate: 0.32, source: 'AG 2025' })
    await rates.setVolunteerRate(assoc, { ...car, rate: 0.4, source: 'nouvelle décision' })
    const rows = await prisma.volunteerMileageRate.findMany({ where: { companyId: assoc }, orderBy: [{ year: 'asc' }, { vehicleClass: 'asc' }] })
    expect(rows.map((r) => [r.year, r.vehicleClass, r.rateMilli, r.source])).toEqual([
      [2025, 'CAR', 320, 'AG 2025'],
      [2026, 'CAR', 400, 'nouvelle décision'],
      [2026, 'TWO_WHEELER', 150, 'AG'],
    ])
  })

  it('lists the rates by year, newest first, and an empty list for an association with none', async () => {
    expect(await rates.listVolunteerRates(assoc)).toEqual({ years: [] })
    await rates.setVolunteerRate(assoc, { ...car, year: 2025, rate: 0.32, source: 'AG 2025' })
    await rates.setVolunteerRate(assoc, car)
    await rates.setVolunteerRate(assoc, { ...car, vehicleClass: 'TWO_WHEELER', rate: 0.15, source: 'AG' })
    const { years } = await rates.listVolunteerRates(assoc)
    expect(years.map((y) => y.year)).toEqual([2026, 2025])
    expect(years[0].rates.map((r) => [r.vehicleClass, r.rate, r.source])).toEqual([
      ['CAR', 0.335, 'décision du bureau du 12/01/2026'],
      ['TWO_WHEELER', 0.15, 'AG'],
    ])
    expect(years[1].rates).toHaveLength(1)
  })

  it('never reads or writes the rates of another company', async () => {
    await rates.setVolunteerRate(assoc, car)
    expect(await rates.listVolunteerRates(other)).toEqual({ years: [] })
    await rates.setVolunteerRate(other, { ...car, rate: 0.5, source: 'autre association' })
    expect((await rates.listVolunteerRates(assoc)).years[0].rates[0]).toMatchObject({ rateMilli: 335, source: 'décision du bureau du 12/01/2026' })
    expect(await prisma.volunteerMileageRate.count()).toBe(2)
  })

  it('refuses a company that is not an association, for reading and writing', async () => {
    await expect(rates.setVolunteerRate(sarl, car)).rejects.toThrow('Le barème des bénévoles est réservé aux associations.')
    await expect(rates.listVolunteerRates(sarl)).rejects.toThrow(/réservé aux associations/)
    expect(await prisma.volunteerMileageRate.count({ where: { companyId: sarl } })).toBe(0)
  })

  it('refuses a rate of 0 or a class outside CAR and TWO_WHEELER at the database', async () => {
    await expect(prisma.volunteerMileageRate.create({ data: { companyId: assoc, year: 2026, vehicleClass: 'CAR', rateMilli: 0, source: 'x' } })).rejects.toThrow(/volunteer_mileage_rates_rate_check/)
    await expect(prisma.volunteerMileageRate.create({ data: { companyId: assoc, year: 2026, vehicleClass: 'MOPED', rateMilli: 100, source: 'x' } })).rejects.toThrow(/volunteer_mileage_rates_class_check/)
  })

  it('gives the rates of the requested years for the trip computation, none proposed for a missing one', async () => {
    await rates.setVolunteerRate(assoc, car)
    await rates.setVolunteerRate(assoc, { ...car, year: 2025, vehicleClass: 'TWO_WHEELER', rate: 0.15, source: 'AG' })
    const found = await rates.volunteerRatesOf(prisma, assoc, [2026, 2024])
    expect([...found.entries()]).toEqual([['2026:CAR', { rateMilli: 335, source: 'décision du bureau du 12/01/2026' }]])
  })
})
