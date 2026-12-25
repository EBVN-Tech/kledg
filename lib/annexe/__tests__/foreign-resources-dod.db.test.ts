/**
 * The separate statement of the resources received from abroad in the annexe
 * (loi du 9 décembre 1905 art. 21, règlement ANC 2018-06 art. 434-1 to
 * 434-3), end to end against PostgreSQL through the real routes, with only
 * the session mocked: the worship regime set, a foreign gift recorded on a
 * validated entry, the note printed; the regime removed, the note gone and
 * the record kept.
 *
 * Skipped when the test database server is unreachable.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('annexe_foreign_resources')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'
import { eur } from '@/lib/approval/documents/model'
import type { ForeignResourcesOverview } from '@/lib/foreign-resources/list-foreign-resources.service'
import type { AnnexeView } from '../get-annexe.service'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

let prisma: typeof import('@/lib/prisma').prisma
const route = {} as Record<'company' | 'resources' | 'annexe' | 'export', Record<string, Handler>>

const ADMIN = { id: 'u-treasurer', email: 'treasurer@test.local', name: 'Trésorière', role: 'user' }
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const ids = {} as { company: string; fy: string; nextFy: string }

async function call(handler: Handler, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown, params: Record<string, string> = {}) {
  state.user = ADMIN
  const init = body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
  const response = await handler(new NextRequest(`http://localhost${path}`, { method, ...init }), { params: Promise.resolve(params) })
  expect(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`).toBe(true)
  return response
}

const query = () => new URLSearchParams({ companyId: ids.company, fiscalYearId: ids.fy }).toString()
const setRegime = (worshipRegime: string | null) => call(route.company.PATCH, 'PATCH', `/api/companies/${ids.company}`, { worshipRegime }, { id: ids.company })
const annexe = async () => (await (await call(route.annexe.GET, 'GET', `/api/annexe?${query()}`)).json()) as AnnexeView
const statementNote = (view: AnnexeView) => view.annexe.notes.find((n) => n.id === 'foreign-resources')

/** A balanced entry of `euros` received on 512 from 754. */
async function giftEntry(number: string, date: string, euros: number, status: 'draft' | 'validated') {
  const account = async (code: string) =>
    (await prisma.account.findFirst({ where: { companyId: ids.company, fiscalYearId: ids.fy, code } })) ??
    prisma.account.create({ data: { companyId: ids.company, fiscalYearId: ids.fy, code, label: code } })
  const [bank, gifts] = [await account('512000'), await account('754100')]
  const journal =
    (await prisma.journal.findFirst({ where: { companyId: ids.company, code: 'BQ' } })) ??
    (await prisma.journal.create({ data: { companyId: ids.company, code: 'BQ', label: 'Banque' } }))
  const entry = await prisma.accountingEntry.create({
    data: { companyId: ids.company, fiscalYearId: ids.fy, journalId: journal.id, entryNumber: number, date: day(date), description: 'Don', status: 'draft' },
  })
  await prisma.entryLine.createMany({
    data: [
      { accountingEntryId: entry.id, accountId: bank.id, accountFiscalYearId: ids.fy, accountingEntryNumber: number, debit: euros, credit: 0 },
      { accountingEntryId: entry.id, accountId: gifts.id, accountFiscalYearId: ids.fy, accountingEntryNumber: number, debit: 0, credit: euros },
    ],
  })
  if (status === 'validated') await prisma.accountingEntry.update({ where: { id: entry.id }, data: { status } })
  return entry.id
}

const record = (over: object) =>
  call(route.resources.POST, 'POST', '/api/foreign-resources', {
    companyId: ids.company,
    fiscalYearId: ids.fy,
    country: 'CH',
    contributorKind: 'natural_person',
    nature: 'cash_gift',
    channel: 'direct',
    paymentMethod: 'transfer',
    date: '2026-03-01',
    ...over,
  })

describe.skipIf(!available)('annexe, statement of the resources received from abroad (PostgreSQL)', () => {
  beforeAll(async () => {
    await prepareTestDatabase('annexe_foreign_resources')
    ;({ prisma } = await import('@/lib/prisma'))
    route.company = (await import('@/app/api/companies/[id]/route')) as never
    route.resources = (await import('@/app/api/foreign-resources/route')) as never
    route.annexe = (await import('@/app/api/annexe/route')) as never
    route.export = (await import('@/app/api/annexe/export/route')) as never
    const company = await prisma.company.create({ data: { name: 'Église Lumen', slug: 'eglise-lumen', siren: '980000046', legalType: 'ASSOCIATION' } })
    ids.company = company.id
    await seedMembership(prisma, ADMIN.id, company.id, 'companyAdmin')
    const year = async (y: number) => (await prisma.fiscalYear.create({ data: { companyId: company.id, year: y, startDate: day(`${y}-01-01`), endDate: day(`${y}-12-31`) } })).id
    ids.fy = await year(2026)
    ids.nextFy = await year(2027)
  }, 60_000)

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('prints the note for a foreign gift once the regime is set, and drops it with the regime while the record stays', async () => {
    await setRegime('law-1905')
    await record({ entryId: await giftEntry('1', '2026-03-01', 400, 'validated'), amount: '400.00' })
    await call(route.annexe.PUT, 'PUT', '/api/annexe', {
      companyId: ids.company,
      fiscalYearId: ids.fy,
      details: { commitments: { none: true }, directorAdvances: { none: true } },
    })

    const view = await annexe()
    expect(statementNote(view)?.blocks).toMatchObject([
      {
        kind: 'table',
        rows: [
          ['Suisse', '01/03/2026', 'Personne physique', 'Don', 'Direct', 'Virement bancaire', eur(40_000)],
          ['Total Suisse', '', '', '', '', '', eur(40_000)],
        ],
      },
    ])
    expect(view.annexe.missing).toEqual([])
    const markdown = await (await call(route.export.GET, 'GET', `/api/annexe/export?${query()}&format=md`)).text()
    expect(markdown).toContain("État séparé des avantages et des ressources provenant de l'étranger")
    expect(markdown).toContain('| Total Suisse |')
    const pdf = await call(route.export.GET, 'GET', `/api/annexe/export?${query()}&format=pdf`)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')

    await setRegime(null)
    const without = await annexe()
    expect(statementNote(without)).toBeUndefined()
    expect(without.annexe.missing).toEqual([])
    expect(await prisma.foreignResource.count({ where: { companyId: ids.company } })).toBe(1)
  })

  it('prints the amounts of GET /api/foreign-resources for the same year, leaving draft entries and other years out', async () => {
    await setRegime('law-1907')
    await record({ entryId: await giftEntry('2', '2026-04-01', 1_250.5, 'validated'), country: 'US', date: '2026-04-01', amount: '1250.50' })
    await record({ entryId: null, nature: 'kind_services', paymentMethod: null, date: '2026-07-01', periodEnd: '2026-12-31', amount: '99.99' })
    await record({ entryId: await giftEntry('3', '2026-05-01', 70, 'draft'), country: 'BE', date: '2026-05-01', amount: '70.00' })
    await record({ entryId: null, fiscalYearId: ids.nextFy, nature: 'kind_goods', paymentMethod: null, date: '2027-02-01', amount: '5.00' })

    const overview = (await (await call(route.resources.GET, 'GET', `/api/foreign-resources?${query()}`)).json()) as ForeignResourcesOverview
    const expected = overview.report!.groups.flatMap((g) => {
      const counted = g.resources.filter((r) => r.countedReason === null)
      return counted.length === 0 ? [] : [...counted.map((r) => eur(r.amountCents)), eur(g.totalCents)]
    })
    const view = await annexe()
    const table = statementNote(view)!.blocks[0]
    expect(table.kind === 'table' && table.rows.map((r) => r[6])).toEqual(expected)
    // United States, then Switzerland: 400,00 + 99,99
    expect(expected).toEqual([125_050, 125_050, 40_000, 9_999, 49_999].map(eur))
    expect(view.annexe.warnings).toContain(
      "Ressources de l'étranger rattachées à une écriture en brouillon\u00a0: 1. L'état séparé ne les compte pas tant que l'écriture n'est pas validée.",
    )
  })
})
