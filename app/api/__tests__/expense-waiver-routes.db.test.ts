/**
 * Routes /api/expense-reports/[id]/waivers against PostgreSQL, with only the
 * session mocked: a treasurer records a volunteer's waiver (amount, date,
 * signed declaration) on a posted report; it posts 4681 / 75412 as a
 * validated entry, letters the report once fully waived, never changes
 * afterwards, and lists what remains with its warnings (docs/notes-de-frais.md).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('expense_waivers')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'
import { seedBooks, type Books } from '@/lib/invoices/__tests__/helpers/books'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>
type Module = Record<string, Handler>

let prisma: typeof import('@/lib/prisma').prisma
let svc: typeof import('@/lib/accounting/services/entry-lifecycle.service')
const routes = {} as Record<string, Module>

const USERS = {
  member: { id: 'u-member', email: 'member@test.local', name: 'Membre', role: 'user' },
  treasurer: { id: 'u-treasurer', email: 'treasurer@test.local', name: 'Trésorier', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre association', role: 'user' },
}

const PDF = new TextEncoder().encode('%PDF-1.4\n% declaration signee\n')
const MILEAGE_WARNING = 'Kledg ne connaît pas de barème officiel des bénévoles\u00a0: vérifiez les indemnités kilométriques de la note'

interface WaiverFields {
  amount?: string
  date?: string
  /** Bytes of the declaration; null sends none. */
  file?: Uint8Array | null
}

async function postWaiver(reportId: string, fields: WaiverFields = {}, as: keyof typeof USERS = 'treasurer') {
  state.user = USERS[as]
  const form = new FormData()
  form.set('amount', fields.amount ?? '30')
  form.set('date', fields.date ?? '2026-04-02')
  if (fields.file !== null) form.set('declaration', new File([new Uint8Array(fields.file ?? PDF)], 'declaration.pdf', { type: 'application/pdf' }))
  const request = new NextRequest(`http://localhost/api/expense-reports/${reportId}/waivers`, { method: 'POST', body: form })
  return routes.waivers.POST(request, { params: Promise.resolve({ id: reportId }) })
}

async function getDeclaration(reportId: string, waiverId: string, as: keyof typeof USERS = 'treasurer') {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost/api/expense-reports/${reportId}/waivers/${waiverId}/declaration`)
  return routes.declaration.GET(request, { params: Promise.resolve({ id: reportId, waiverId }) })
}

async function listReports(companyId: string, status = 'all', as: keyof typeof USERS = 'treasurer') {
  state.user = USERS[as]
  const response = await routes.list.GET(new NextRequest(`http://localhost/api/expense-reports?companyId=${companyId}&status=${status}`))
  expect(response.status).toBe(200)
  return (await response.json()) as { items: Array<{ id: string; status: string; waivedCents: number }> }
}

async function getWaivers(reportId: string, as: keyof typeof USERS = 'treasurer') {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost/api/expense-reports/${reportId}/waivers`)
  return routes.waivers.GET(request, { params: Promise.resolve({ id: reportId }) })
}

describe.skipIf(!available)('expense waiver routes (PostgreSQL)', () => {
  let books: Books
  let other: Books
  let counter = 0

  /** A posted report of 100 € (or `totalCents`), its entry validated unless `validate` is false. */
  async function postedReport(options: { totalCents?: number; kind?: 'VOLUNTEER' | 'EMPLOYEE'; validate?: boolean; mileage?: boolean } = {}) {
    const total = (options.totalCents ?? 10_000) / 100
    counter += 1
    const kind = options.kind ?? 'VOLUNTEER'
    const claimant = await prisma.expenseClaimant.create({
      data: { companyId: books.companyId, kind, name: `Jean Bénévole ${counter}`, auxiliaryAccountNumber: `${kind === 'VOLUNTEER' ? 'B' : 'S'}${String(counter).padStart(5, '0')}` },
    })
    const report = await prisma.expenseReport.create({
      data: {
        companyId: books.companyId,
        claimantId: claimant.id,
        number: `NDF-${String(counter).padStart(4, '0')}`,
        periodStart: new Date('2026-03-01T00:00:00Z'),
        periodEnd: new Date('2026-03-31T00:00:00Z'),
        status: 'VALIDATED',
        totalInclTax: total,
        recoverableVat: 0,
        totalExpense: total,
        lines: { create: [{ position: 1, date: new Date('2026-03-10T00:00:00Z'), label: 'Plein d’essence', category: 'RECEPTION', amountInclTax: total, receiptKind: 'INVOICE' }] },
      },
    })
    if (options.mileage) {
      await prisma.expenseLine.create({ data: { reportId: report.id, position: 2, kind: 'MILEAGE', date: new Date('2026-03-12T00:00:00Z'), label: 'Lyon, Grenoble', category: 'TRANSPORT', amountInclTax: 0, vehicleType: 'CAR', distanceKm: 100, scaleYear: 2026 } })
    }
    state.user = USERS.treasurer
    const posted = await routes.post.POST(new NextRequest(`http://localhost/api/expense-reports/${report.id}/post`, { method: 'POST' }), { params: Promise.resolve({ id: report.id }) })
    expect(posted.status).toBe(201)
    const { entryId } = await posted.json()
    if (options.validate !== false) await svc.validateEntries(books.companyId, [entryId])
    return { reportId: report.id, entryId, claimantAux: claimant.auxiliaryAccountNumber }
  }

  const written = async () => ({
    waivers: await prisma.expenseWaiver.count({ where: { companyId: books.companyId } }),
    entries: await prisma.accountingEntry.count({ where: { companyId: books.companyId } }),
    files: await prisma.receiptFile.count({ where: { companyId: books.companyId } }),
  })

  beforeAll(async () => {
    await prepareTestDatabase('expense_waivers')
    ;({ prisma } = await import('@/lib/prisma'))
    svc = await import('@/lib/accounting/services/entry-lifecycle.service')
    Object.assign(routes, {
      waivers: await import('@/app/api/expense-reports/[id]/waivers/route'),
      post: await import('@/app/api/expense-reports/[id]/post/route'),
      declaration: await import('@/app/api/expense-reports/[id]/waivers/[waiverId]/declaration/route'),
      list: await import('@/app/api/expense-reports/route'),
      detail: await import('@/app/api/expense-reports/[id]/route'),
    })
  })

  beforeEach(async () => {
    await prepareTestDatabase('expense_waivers')
    counter = 0
    books = await seedBooks(prisma, svc, { siren: '930000301', slug: 'waivers-asso' })
    other = await seedBooks(prisma, svc, { siren: '930000302', slug: 'waivers-asso-b' })
    await prisma.company.update({ where: { id: books.companyId }, data: { legalType: 'ASSOCIATION' } })
    for (const [code, label] of [['468100', 'Frais des bénévoles'], ['421000', 'Personnel'], ['6257', 'Réceptions'], ['75412', 'Abandons de frais par les bénévoles']]) {
      await prisma.account.create({ data: { companyId: books.companyId, fiscalYearId: books.fiscalYearId, code, label } })
    }
    await seedMembership(prisma, USERS.member.id, books.companyId, 'viewer')
    await seedMembership(prisma, USERS.treasurer.id, books.companyId, 'accountant')
    await seedMembership(prisma, USERS.outsider.id, other.companyId, 'companyAdmin')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  it('records a waiver as a validated entry: the volunteer account debited with its auxiliary number, 75412 credited, source expense_waiver', async () => {
    const { reportId, claimantAux } = await postedReport()
    const response = await postWaiver(reportId, { amount: '30', date: '2026-04-02' })
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body).toMatchObject({ amountCents: 3_000, date: '2026-04-02', letteringCode: null })

    const waiver = await prisma.expenseWaiver.findFirstOrThrow({ where: { reportId } })
    expect(waiver).toMatchObject({ companyId: books.companyId, entryId: body.entryId, createdById: USERS.treasurer.id })
    expect(Number(waiver.amount)).toBe(30)
    const entry = await prisma.accountingEntry.findUniqueOrThrow({ where: { id: waiver.entryId }, include: { lines: { include: { account: true } } } })
    expect(entry).toMatchObject({ status: 'validated', donationSource: 'expense_waiver' })
    expect(entry.date.toISOString().slice(0, 10)).toBe('2026-04-02')
    expect(entry.lines).toHaveLength(2)
    const debit = entry.lines.find((l) => Number(l.debit) > 0)!
    const credit = entry.lines.find((l) => Number(l.credit) > 0)!
    expect([debit.account.code, Number(debit.debit), debit.auxiliaryAccountNumber]).toEqual(['468100', 30, claimantAux])
    expect([credit.account.code, Number(credit.credit)]).toEqual(['75412', 30])
    // The declaration is kept as a receipt file of the company
    const file = await prisma.receiptFile.findUniqueOrThrow({ where: { id: waiver.declarationFileId } })
    expect(file).toMatchObject({ companyId: books.companyId, contentType: 'application/pdf' })
    // A single waiver of 30 € lets nothing lettered
    expect(await prisma.entryLine.count({ where: { letteringCode: { not: null }, accountingEntry: { companyId: books.companyId } } })).toBe(0)
  })

  it('refuses a waiver without declaration file, or with a file that is not a PDF, JPEG or PNG (400), and writes nothing', async () => {
    const { reportId } = await postedReport()
    const before = await written()
    const none = await postWaiver(reportId, { file: null })
    expect(none.status).toBe(400)
    expect((await none.json()).error).toMatch(/déclaration/)
    const text = await postWaiver(reportId, { file: new TextEncoder().encode('une simple lettre') })
    expect(text.status).toBe(400)
    expect(await written()).toEqual(before)
  })

  it('refuses an amount below 0,01 € or above what remains (report total minus the waivers recorded), 400', async () => {
    const { reportId } = await postedReport()
    const before = await written()
    for (const amount of ['0', '0,005', '-5', 'abc', '']) {
      const response = await postWaiver(reportId, { amount })
      expect(response.status, `amount ${amount}`).toBe(400)
    }
    const above = await postWaiver(reportId, { amount: '100,01' })
    expect(above.status).toBe(400)
    expect((await above.json()).error).toMatch(/reste/)
    expect(await written()).toEqual(before)

    expect((await postWaiver(reportId, { amount: '30' })).status).toBe(201)
    expect((await postWaiver(reportId, { amount: '70,01' })).status).toBe(400)
    expect((await postWaiver(reportId, { amount: '0,01' })).status).toBe(201)
  })

  it('refuses a date in a missing or closed fiscal year, before the entry of the report, or that is not a day', async () => {
    const { reportId } = await postedReport()
    const before = await written()
    const missing = await postWaiver(reportId, { date: '2024-06-01' })
    expect(missing.status).toBe(400)
    expect((await missing.json()).error).toMatch(/exercice/)
    const closed = await postWaiver(reportId, { date: '2025-06-01' })
    expect(closed.status).toBe(409)
    expect((await closed.json()).error).toMatch(/clôtur/)
    // The report's entry is dated 2026-03-31
    const early = await postWaiver(reportId, { date: '2026-03-15' })
    expect(early.status).toBe(400)
    expect((await early.json()).error).toMatch(/note/)
    expect((await postWaiver(reportId, { date: 'hier' })).status).toBe(400)
    expect(await written()).toEqual(before)
    // The day of the entry itself is allowed
    expect((await postWaiver(reportId, { date: '2026-03-31' })).status).toBe(201)
  })

  it('refuses a report that is not posted, whose entry is a draft, already lettered, or whose claimant is not a volunteer (409)', async () => {
    const before = await written()
    const draftEntry = await postedReport({ validate: false })
    const draft = await postWaiver(draftEntry.reportId)
    expect(draft.status).toBe(409)
    expect((await draft.json()).error).toMatch(/Validez/)

    const lettered = await postedReport()
    await prisma.entryLine.updateMany({ where: { accountingEntryId: lettered.entryId, credit: { gt: 0 } }, data: { letteringCode: 'AA', letteringDate: new Date('2026-04-01T00:00:00Z') } })
    const reimbursed = await postWaiver(lettered.reportId)
    expect(reimbursed.status).toBe(409)
    expect((await reimbursed.json()).error).toMatch(/lettr/)

    const employee = await postedReport({ kind: 'EMPLOYEE' })
    const notVolunteer = await postWaiver(employee.reportId)
    expect(notVolunteer.status).toBe(409)
    expect((await notVolunteer.json()).error).toMatch(/bénévole/)

    const unposted = await prisma.expenseReport.create({
      data: {
        companyId: books.companyId,
        claimantId: (await prisma.expenseClaimant.findFirstOrThrow({ where: { companyId: books.companyId, kind: 'VOLUNTEER' } })).id,
        number: 'NDF-0099',
        periodStart: new Date('2026-03-01T00:00:00Z'),
        periodEnd: new Date('2026-03-31T00:00:00Z'),
        status: 'VALIDATED',
        totalInclTax: 50,
        recoverableVat: 0,
        totalExpense: 50,
      },
    })
    expect((await postWaiver(unposted.id)).status).toBe(409)
    expect((await written()).waivers).toBe(before.waivers)
  })

  it('letters the claimant line with every waiver line once the waivers make the whole report, and not before', async () => {
    const { reportId, entryId, claimantAux } = await postedReport()
    const linesOfClaimant = () => prisma.entryLine.findMany({ where: { auxiliaryAccountNumber: claimantAux, accountingEntry: { companyId: books.companyId } } })

    const first = await postWaiver(reportId, { amount: '30', date: '2026-04-02' })
    expect(first.status).toBe(201)
    expect((await first.json()).letteringCode).toBeNull()
    expect((await linesOfClaimant()).every((l) => l.letteringCode === null)).toBe(true)

    const second = await postWaiver(reportId, { amount: '70', date: '2026-04-05' })
    expect(second.status).toBe(201)
    const lines = await linesOfClaimant()
    expect(lines).toHaveLength(3)
    const codes = new Set(lines.map((l) => l.letteringCode))
    expect(codes.size).toBe(1)
    const [code] = [...codes]
    expect(code).toMatch(/^[A-Z]+$/)
    expect((await second.json()).letteringCode).toBe(code)
    expect(lines.filter((l) => l.accountingEntryId === entryId)).toHaveLength(1)
    // Nothing is left to waive
    expect((await postWaiver(reportId, { amount: '0,01' })).status).toBe(409)
  })

  it('never changes or deletes a waiver, nor deletes its entry', async () => {
    const { reportId } = await postedReport()
    await postWaiver(reportId)
    const waiver = await prisma.expenseWaiver.findFirstOrThrow({ where: { reportId } })
    await expect(prisma.expenseWaiver.update({ where: { id: waiver.id }, data: { amount: 1 } })).rejects.toThrow(/KLEDG_IMMUTABLE_WAIVER/)
    await expect(prisma.expenseWaiver.delete({ where: { id: waiver.id } })).rejects.toThrow(/KLEDG_IMMUTABLE_WAIVER/)
    await expect(prisma.accountingEntry.delete({ where: { id: waiver.entryId } })).rejects.toThrow(/KLEDG_IMMUTABLE_ENTRY/)
    expect(await prisma.expenseWaiver.count({ where: { reportId } })).toBe(1)
  })

  it('lists what remains, the waivers with their entry number and declaration, and one warning when the report has a trip', async () => {
    const plain = await postedReport()
    const empty = await (await getWaivers(plain.reportId)).json()
    expect(empty).toEqual({ remainingCents: 10_000, waivers: [], warnings: [] })
    await postWaiver(plain.reportId, { amount: '30', date: '2026-04-02' })
    const listed = await (await getWaivers(plain.reportId)).json()
    const stored = await prisma.expenseWaiver.findFirstOrThrow({ where: { reportId: plain.reportId }, include: { entry: true } })
    expect(listed).toEqual({
      remainingCents: 7_000,
      waivers: [{ id: stored.id, amountCents: 3_000, date: '2026-04-02', entryId: stored.entryId, entryNumber: stored.entry.entryNumber, declarationFileId: stored.declarationFileId }],
      warnings: [],
    })

    const trip = await postedReport({ mileage: true })
    expect((await (await getWaivers(trip.reportId)).json()).warnings).toEqual([MILEAGE_WARNING])
    // A waiver is never refused because of the warning
    expect((await postWaiver(trip.reportId, { amount: '100' })).status).toBe(201)
  })

  it('never waives more than the total when waivers arrive together (the report row is locked)', async () => {
    const { reportId } = await postedReport()
    const results = await Promise.all([postWaiver(reportId, { amount: '60' }), postWaiver(reportId, { amount: '60' }), postWaiver(reportId, { amount: '60' })])
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400])
    const waivers = await prisma.expenseWaiver.findMany({ where: { reportId } })
    expect(waivers.reduce((sum, w) => sum + Number(w.amount), 0)).toBe(60)
  })

  it('needs the right to validate expenses and to enter accounting, and hides the report from another company', async () => {
    const { reportId } = await postedReport()
    const before = await written()
    const forbidden = await postWaiver(reportId, {}, 'member')
    expect(forbidden.status).toBe(403)
    expect((await postWaiver(reportId, {}, 'outsider')).status).toBe(404)
    expect((await getWaivers(reportId, 'outsider')).status).toBe(404)
    // A member who only reads does not see another person's report
    expect((await getWaivers(reportId, 'member')).status).toBe(404)
    expect(await written()).toEqual(before)
  })

  it('shows « abandoned » and the waived amount in the list and the detail of a fully waived report, lettered or not', async () => {
    const full = await postedReport()
    expect((await postWaiver(full.reportId, { amount: '100' })).status).toBe(201)
    const partial = await postedReport()
    expect((await postWaiver(partial.reportId, { amount: '30' })).status).toBe(201)
    const untouched = await postedReport()

    const items = (await listReports(books.companyId)).items
    const byId = (id: string) => items.find((i) => i.id === id)
    expect(byId(full.reportId)).toMatchObject({ status: 'abandoned', waivedCents: 10_000 })
    expect(byId(partial.reportId)).toMatchObject({ status: 'posted', waivedCents: 3_000 })
    expect(byId(untouched.reportId)).toMatchObject({ status: 'posted', waivedCents: 0 })

    // Whether or not the claimant line is lettered (the lettering of the waivers can stay pending)
    await prisma.entryLine.updateMany({ where: { auxiliaryAccountNumber: full.claimantAux, accountingEntry: { companyId: books.companyId } }, data: { letteringCode: null, letteringDate: null } })
    expect((await listReports(books.companyId)).items.find((i) => i.id === full.reportId)?.status).toBe('abandoned')

    state.user = USERS.treasurer
    const detail = await routes.detail.GET(new NextRequest(`http://localhost/api/expense-reports/${full.reportId}`), { params: Promise.resolve({ id: full.reportId }) })
    expect(await detail.json()).toMatchObject({ status: 'abandoned', waivedCents: 10_000 })
  })

  it('filters the list on « abandoned », and keeps abandoned reports out of the posted and reimbursed filters', async () => {
    const full = await postedReport()
    await postWaiver(full.reportId, { amount: '100' })
    const partial = await postedReport()
    await postWaiver(partial.reportId, { amount: '30' })
    const lettered = await postedReport()
    await prisma.entryLine.updateMany({ where: { accountingEntryId: lettered.entryId, credit: { gt: 0 } }, data: { letteringCode: 'AA', letteringDate: new Date('2026-04-01T00:00:00Z') } })

    const ids = async (status: string) => (await listReports(books.companyId, status)).items.map((i) => i.id).sort()
    expect(await ids('abandoned')).toEqual([full.reportId])
    expect(await ids('posted')).toEqual([partial.reportId])
    expect(await ids('reimbursed')).toEqual([lettered.reportId])
    // Another company never sees them
    expect((await listReports(other.companyId, 'abandoned', 'outsider')).items).toEqual([])
  })

  it('serves the signed declaration inline with its content type, and 404 for a waiver of another report or of another company', async () => {
    const mine = await postedReport()
    await postWaiver(mine.reportId, { amount: '30' })
    const waiver = await prisma.expenseWaiver.findFirstOrThrow({ where: { reportId: mine.reportId } })
    const response = await getDeclaration(mine.reportId, waiver.id)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toMatch(/^inline/)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF)

    // Another report of the same company
    const another = await postedReport()
    expect((await getDeclaration(another.reportId, waiver.id)).status).toBe(404)
    // Another company
    expect((await getDeclaration(mine.reportId, waiver.id, 'outsider')).status).toBe(404)
    // A member who only reads does not see another person's report
    expect((await getDeclaration(mine.reportId, waiver.id, 'member')).status).toBe(404)
    // An unknown waiver
    expect((await getDeclaration(mine.reportId, 'nope')).status).toBe(404)
  })
})
