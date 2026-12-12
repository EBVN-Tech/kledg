/**
 * The chart of an association against PostgreSQL (skipped without the test
 * database server): wherever Kledg creates or completes a chart (company
 * creation, new fiscal year, seed and complete services behind
 * POST /api/accounts/seed-pcg and the MCP tool manage_accounts), an
 * association gets the PCG plus the accounts of règlement ANC n° 2018-06,
 * art. 320-2 (lib/accounting/anc-2018-06-overrides.ts); any other form gets
 * the PCG as before.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

await (async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('anc_chart')
})()

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { PCG_ACCOUNTS, isOptionalPcgAccount } from '@/lib/accounting/pcg-data'
import { chartAccountsFor, isOptionalChartAccount } from '@/lib/accounting/anc-2018-06-overrides'

const available = await testDatabaseAvailable()

let prisma: typeof import('@/lib/prisma').prisma
let createCompany: typeof import('@/lib/companies/create-company.service').createCompany
let CreateCompanySchema: typeof import('@/lib/companies/company-wizard').CreateCompanySchema
let createFiscalYear: typeof import('@/lib/accounting/manage-fiscal-years.service').createFiscalYear
let chartService: typeof import('@/lib/accounting/pcg-chart.service')

const ASSOCIATION_SIREN = '912345675'
const COMPANY_SIREN = '732829320'

async function newCompany(legalType: 'ASSOCIATION' | 'SAS', includeOptionalAccounts = false) {
  const association = legalType === 'ASSOCIATION'
  return createCompany(
    CreateCompanySchema.parse({
      name: association ? 'EBVN' : 'Atelier',
      siren: association ? ASSOCIATION_SIREN : COMPANY_SIREN,
      legalType,
      firstFiscalYear: { startDate: '2026-01-01', endDate: '2026-12-31', isFirst: false },
      vatRegime: association ? null : 'normal',
      corporateTaxRegime: association ? null : 'normal',
      includeOptionalAccounts,
    }),
  )
}

async function chartOf(companyId: string, fiscalYearId: string) {
  return prisma.account.findMany({ where: { companyId, fiscalYearId }, orderBy: { code: 'asc' } })
}

const labels = (accounts: { code: string; label: string }[]) => new Map(accounts.map((a) => [a.code, a.label]))

describe.skipIf(!available)('chart of an association (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('anc_chart')
    ;({ prisma } = await import('@/lib/prisma'))
    ;({ createCompany } = await import('@/lib/companies/create-company.service'))
    ;({ CreateCompanySchema } = await import('@/lib/companies/company-wizard'))
    ;({ createFiscalYear } = await import('@/lib/accounting/manage-fiscal-years.service'))
    chartService = await import('@/lib/accounting/pcg-chart.service')
  }, 60_000)
  beforeEach(async () => {
    await prepareTestDatabase('anc_chart')
  })
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('gives a new association the chart of art. 320-2, with its labels and no optional PCG account', async () => {
    const { id, fiscalYearId } = await newCompany('ASSOCIATION')
    const chart = await chartOf(id, fiscalYearId)
    const byCode = labels(chart)
    expect(byCode.get('75411')).toBe('Dons manuels')
    expect(byCode.get('75412')).toBe('Abandons de frais par les bénévoles')
    expect(byCode.get('4681')).toBe('Frais des bénévoles')
    expect(byCode.get('754')).toBe('Ressources liées à la générosité du public')
    expect(byCode.get('102')).toBe('Fonds propres sans droit de reprise')
    for (const code of ['8', '86', '87', '860', '875', '19', '196', '6896', '7896']) expect(byCode.has(code), code).toBe(true)
    expect(byCode.has('801')).toBe(false)
    const expected = chartAccountsFor('ASSOCIATION').filter((a) => !isOptionalChartAccount(a.code, 'ASSOCIATION'))
    expect(chart.map((a) => a.code).sort()).toEqual(expected.map((a) => a.code).sort())
    const idByCode = new Map(chart.map((a) => [a.code, a.id]))
    expect(chart.find((a) => a.code === '75411')?.parentId).toBe(idByCode.get('7541'))
    expect(chart.find((a) => a.code === '4681')?.parentId).toBe(idByCode.get('468'))
  })

  it('gives a new company the PCG chart it had before', async () => {
    const { id, fiscalYearId } = await newCompany('SAS')
    const chart = await chartOf(id, fiscalYearId)
    const expected = PCG_ACCOUNTS.filter((a) => !isOptionalPcgAccount(a.code))
    expect(chart.map((a) => a.code).sort()).toEqual(expected.map((a) => a.code).sort())
    expect(labels(chart).get('754')).toBe('Ristournes perçues des coopératives provenant des excédents')
    expect(labels(chart).get('657')).toBe('Valeurs comptables des immobilisations incorporelles et corporelles cédées')
  })

  it('gives the chart of the association to a fiscal year created later', async () => {
    const { id } = await newCompany('ASSOCIATION')
    const next = await createFiscalYear(id, { year: 2027, startDate: '2027-01-01', endDate: '2027-12-31' })
    const byCode = labels(await chartOf(id, next.id))
    expect(byCode.get('75411')).toBe('Dons manuels')
    expect(byCode.get('756')).toBe('Cotisations')
  })

  it('seeds the whole chart of an association, optional accounts included, through the seed service', async () => {
    const { id, fiscalYearId } = await newCompany('ASSOCIATION')
    await chartService.seedPcgChart(id, fiscalYearId, true)
    const chart = await chartOf(id, fiscalYearId)
    expect(chart).toHaveLength(chartAccountsFor('ASSOCIATION').length)
    expect(labels(chart).get('801')).toBeDefined()
    expect(labels(chart).get('657')).toBe('Aides financières')
  })

  it('seeds a company chart without a trace of the overlay', async () => {
    const { id, fiscalYearId } = await newCompany('SAS')
    await chartService.seedPcgChart(id, fiscalYearId, true)
    const chart = await chartOf(id, fiscalYearId)
    expect(chart).toHaveLength(PCG_ACCOUNTS.length)
    expect(labels(chart).has('75411')).toBe(false)
    expect(labels(chart).has('4681')).toBe(false)
  })

  it('completes the chart of an association with the accounts it misses, under their parent', async () => {
    const { id, fiscalYearId } = await newCompany('ASSOCIATION')
    await prisma.account.deleteMany({ where: { companyId: id, fiscalYearId, code: { in: ['75411', '4681'] } } })
    await prisma.account.update({ where: { companyId_code_fiscalYearId: { companyId: id, code: '756', fiscalYearId } }, data: { label: 'Gains de change sur créances et dettes commerciales' } })
    const result = await chartService.completePcgChart(id, { fiscalYearId })
    expect(result).toMatchObject({ addedCount: 2, missingCount: 2 })
    const chart = await chartOf(id, fiscalYearId)
    expect(chart.find((a) => a.code === '75411')).toMatchObject({ label: 'Dons manuels', isPCG: true })
    expect(chart.find((a) => a.code === '4681')?.parentId).toBe(chart.find((a) => a.code === '468')?.id)
  })

  it('gives 120, 129 and 1068 of an association their ANC labels when they carry the PCG label, and keeps a label the user changed', async () => {
    const { id, fiscalYearId } = await newCompany('ASSOCIATION')
    const setLabel = (code: string, label: string) =>
      prisma.account.update({ where: { companyId_code_fiscalYearId: { companyId: id, code, fiscalYearId } }, data: { label } })
    // A chart made before the ANC labels existed: 120 and 1068 as in the PCG, 129 renamed by the user
    await setLabel('120', "Résultat de l'exercice - bénéfice")
    await setLabel('129', 'Perte de la saison')
    await setLabel('1068', 'Autres réserves')
    const result = await chartService.completePcgChart(id, { fiscalYearId })
    const byCode = labels(await chartOf(id, fiscalYearId))
    expect(byCode.get('120')).toBe("Résultat de l'exercice - excédent")
    expect(byCode.get('129')).toBe('Perte de la saison')
    expect(byCode.get('1068')).toBe("Réserves pour projet de l'entité")
    expect(result).toMatchObject({ addedCount: 0, relabeledCount: 2, message: '2 libellés alignés sur le règlement ANC 2018-06' })
    expect(await chartService.completePcgChart(id, { fiscalYearId })).toMatchObject({ relabeledCount: 0 })
  })

  it('leaves the labels of 120, 129 and 1068 of a company as they are', async () => {
    const { id, fiscalYearId } = await newCompany('SAS')
    const result = await chartService.completePcgChart(id, { fiscalYearId })
    const byCode = labels(await chartOf(id, fiscalYearId))
    expect(byCode.get('120')).toBe("Résultat de l'exercice - bénéfice")
    expect(byCode.get('129')).toBe("Résultat de l'exercice - perte")
    expect(byCode.get('1068')).toBe('Autres réserves')
    expect(result).toMatchObject({ relabeledCount: 0 })
  })

  it('completes a company chart without the accounts of the overlay', async () => {
    const { id, fiscalYearId } = await newCompany('SAS')
    await prisma.account.deleteMany({ where: { companyId: id, fiscalYearId, code: '401' } })
    const result = await chartService.completePcgChart(id, { fiscalYearId, includeOptionalAccounts: true })
    const codes = (await chartOf(id, fiscalYearId)).map((a) => a.code)
    expect(result.addedCount).toBeGreaterThan(0)
    expect(codes).toContain('401')
    expect(codes).not.toContain('75411')
    expect(codes).toHaveLength(PCG_ACCOUNTS.length)
  })

  it('seeds the chart of an association twice without adding an account or changing an id or a label', async () => {
    const { id, fiscalYearId } = await newCompany('ASSOCIATION')
    const before = await chartOf(id, fiscalYearId)
    await chartService.seedPcgChart(id, fiscalYearId, false)
    await chartService.seedPcgChart(id, fiscalYearId, false)
    const after = await chartOf(id, fiscalYearId)
    expect(after.map((a) => [a.id, a.code, a.label, a.parentId])).toEqual(before.map((a) => [a.id, a.code, a.label, a.parentId]))
    const result = await chartService.completePcgChart(id, { fiscalYearId })
    expect(result).toMatchObject({ addedCount: 0, fixedRelationsCount: 0 })
  })
})
