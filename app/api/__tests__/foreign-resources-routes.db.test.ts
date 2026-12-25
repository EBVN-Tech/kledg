/**
 * Routes of the resources received from abroad (loi du 9 décembre 1905 art.
 * 21, décret n° 2021-1812 art. 4, règlement ANC 2018-06 art. 434-1 to 434-3)
 * against PostgreSQL, with only the session mocked. The authorization matrix
 * covers every role.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = await vi.hoisted(async () => {
  const { useTestDatabase } = await import('@/lib/__tests__/helpers/test-db')
  useTestDatabase('foreign_resource_routes')
  return { user: null as { id: string; email: string; name: string; role: string } | null }
})

vi.mock('@/lib/session', () => ({ getCurrentUser: async () => state.user }))

import { prepareTestDatabase, testDatabaseAvailable } from '@/lib/__tests__/helpers/test-db'
import { seedMembership } from '@/lib/__tests__/helpers/membership'

const available = await testDatabaseAvailable()

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>

let prisma: typeof import('@/lib/prisma').prisma
let collection: Record<string, Handler>
let item: Record<string, Handler>
let entries: Record<string, Handler>
let lifecycle: typeof import('@/lib/accounting/services/entry-lifecycle.service')
let fiscalYears: typeof import('@/lib/accounting/delete-fiscal-year.service')
let entryList: typeof import('@/lib/accounting/services/list-entries.service')

const USERS = {
  accountant: { id: 'u-acc', email: 'acc@test.local', name: 'Comptable', role: 'user' },
  viewer: { id: 'u-view', email: 'view@test.local', name: 'Lecture', role: 'user' },
  outsider: { id: 'u-out', email: 'out@test.local', name: 'Autre société', role: 'user' },
}

async function call(as: keyof typeof USERS, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) {
  state.user = USERS[as]
  const request = new NextRequest(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
  const id = /^\/api\/foreign-resources\/([^?]+)/.exec(path)?.[1]
  const params: Record<string, string> = id ? { id } : {}
  return (id ? item : collection)[method](request, { params: Promise.resolve(params) })
}

const post = (body: object, as: keyof typeof USERS = 'accountant') => call(as, 'POST', '/api/foreign-resources', body)
const patch = (id: string, body: object, as: keyof typeof USERS = 'accountant') => call(as, 'PATCH', `/api/foreign-resources/${id}`, body)
const remove = (id: string, as: keyof typeof USERS = 'accountant') => call(as, 'DELETE', `/api/foreign-resources/${id}`)
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

const stored = () => prisma.foreignResource.findMany({ orderBy: { createdAt: 'asc' } })
const audit = async (action: string) => prisma.auditLog.count({ where: { action } })

describe.skipIf(!available)('foreign resources routes (PostgreSQL)', () => {
  let asso: string
  let year: string
  let nextYear: string
  let plainAsso: string
  let sas: string
  /** Draft entry of the association, 1 000,00 € at the debit. */
  let entry: string

  async function newCompany(slug: string, siren: string, data: { legalType: 'ASSOCIATION' | 'SAS'; worshipRegime?: string }) {
    const company = await prisma.company.create({ data: { name: slug, slug, siren, ...data } })
    await seedMembership(prisma, USERS.accountant.id, company.id, 'accountant')
    return company.id
  }
  async function newYear(companyId: string, y: number) {
    return (await prisma.fiscalYear.create({ data: { companyId, year: y, startDate: day(`${y}-01-01`), endDate: day(`${y}-12-31`) } })).id
  }
  /** A balanced entry of `euros` at the debit, a draft unless validated. */
  async function newEntry(companyId: string, fiscalYearId: string, number: string, euros: number, options: { validated?: boolean; date?: string } = {}) {
    const account = async (code: string) =>
      (await prisma.account.findFirst({ where: { companyId, fiscalYearId, code } })) ??
      prisma.account.create({ data: { companyId, fiscalYearId, code, label: code } })
    const [bank, gifts] = [await account('512000'), await account('754100')]
    const journal =
      (await prisma.journal.findFirst({ where: { companyId, code: 'BQ' } })) ?? (await prisma.journal.create({ data: { companyId, code: 'BQ', label: 'Banque' } }))
    const created = await prisma.accountingEntry.create({
      data: { companyId, fiscalYearId, journalId: journal.id, entryNumber: number, date: day(options.date ?? '2026-03-01'), description: 'Don', status: 'draft' },
    })
    await prisma.entryLine.createMany({
      data: [
        { accountingEntryId: created.id, accountId: bank.id, accountFiscalYearId: fiscalYearId, accountingEntryNumber: number, debit: euros, credit: 0 },
        { accountingEntryId: created.id, accountId: gifts.id, accountFiscalYearId: fiscalYearId, accountingEntryNumber: number, debit: 0, credit: euros },
      ],
    })
    if (options.validated) await prisma.accountingEntry.update({ where: { id: created.id }, data: { status: 'validated' } })
    return created.id
  }

  const gift = (over: object = {}) => ({
    companyId: asso,
    fiscalYearId: year,
    entryId: entry,
    country: 'CH',
    contributorKind: 'legal_person',
    nature: 'cash_gift',
    channel: 'direct',
    paymentMethod: 'transfer',
    date: '2026-03-01',
    amount: '400.00',
    ...over,
  })
  const lending = (over: object = {}) => gift({ entryId: null, paymentMethod: null, nature: 'kind_real_estate', ...over })

  /** Status and French message of a refusal. */
  async function refusal(response: Promise<Response>) {
    const answered = await response
    return [answered.status, (await answered.json()).error as string] as const
  }
  async function created(body: object): Promise<string> {
    const response = await post(body)
    expect(response.status, await response.clone().text()).toBe(201)
    return (await response.json()).id
  }

  beforeAll(async () => {
    await prepareTestDatabase('foreign_resource_routes')
    ;({ prisma } = await import('@/lib/prisma'))
    collection = await import('@/app/api/foreign-resources/route')
    item = await import('@/app/api/foreign-resources/[id]/route')
    entries = await import('@/app/api/entries/[id]/route')
    lifecycle = await import('@/lib/accounting/services/entry-lifecycle.service')
    fiscalYears = await import('@/lib/accounting/delete-fiscal-year.service')
    entryList = await import('@/lib/accounting/services/list-entries.service')
  }, 60_000)

  beforeEach(async () => {
    await prepareTestDatabase('foreign_resource_routes')
    asso = await newCompany('culte', '980000021', { legalType: 'ASSOCIATION', worshipRegime: 'law-1905' })
    plainAsso = await newCompany('asso', '980000022', { legalType: 'ASSOCIATION' })
    sas = await newCompany('sas-fr', '980000023', { legalType: 'SAS' })
    year = await newYear(asso, 2026)
    nextYear = await newYear(asso, 2027)
    entry = await newEntry(asso, year, '1', 1000)
    await seedMembership(prisma, USERS.viewer.id, asso, 'viewer')
    await seedMembership(prisma, USERS.outsider.id, sas, 'companyAdmin')
  })

  afterAll(async () => {
    await prisma?.$disconnect()
  })

  describe('POST /api/foreign-resources', () => {
    it('records a gift with 201 and writes an audit line', async () => {
      const response = await post(gift())
      expect(response.status).toBe(201)
      expect(await response.json()).toMatchObject({ entryId: entry, country: 'CH', nature: 'cash_gift', date: '2026-03-01', periodEnd: null, amountCents: 40_000 })
      const [row] = await stored()
      expect(row).toMatchObject({ companyId: asso, fiscalYearId: year, createdById: USERS.accountant.id, paymentMethod: 'transfer' })
      expect(row.amount.toFixed(2)).toBe('400.00')
      expect(await audit('FOREIGN_RESOURCE_CREATE')).toBe(1)
    })

    it('answers 409 in French for a company and for an association without a worship regime', async () => {
      for (const companyId of [plainAsso, sas]) {
        const [status, message] = await refusal(post(gift({ companyId })))
        expect(status).toBe(409)
        expect(message).toContain('associations qui exercent un culte')
      }
      expect(await stored()).toEqual([])
    })

    it('answers 400 in French to a money resource without entry or payment method', async () => {
      expect(await refusal(post(gift({ entryId: null })))).toEqual([400, expect.stringContaining('se rattache à son écriture')])
      expect(await refusal(post(gift({ paymentMethod: null })))).toEqual([400, expect.stringContaining('mode de paiement')])
      expect(await stored()).toEqual([])
    })

    it('records a resource in kind without entry, and refuses it a payment method', async () => {
      await created(lending({ periodEnd: '2026-12-31' }))
      expect(await refusal(post(lending({ paymentMethod: 'cash' })))).toEqual([400, expect.stringContaining("n'a pas de mode de paiement")])
      expect(await stored()).toMatchObject([{ entryId: null, paymentMethod: null, periodEnd: day('2026-12-31') }])
    })

    it('records an own funds contribution with an entry and a payment method, or neither', async () => {
      await created(gift({ nature: 'equity' }))
      await created(gift({ nature: 'equity', entryId: null, paymentMethod: null }))
      expect(await stored()).toHaveLength(2)
    })

    it('refuses an end of period before the date, and on money', async () => {
      expect(await refusal(post(lending({ periodEnd: '2026-02-28' })))).toEqual([400, expect.stringContaining('ne peut pas précéder')])
      expect(await refusal(post(gift({ periodEnd: '2026-04-01' })))).toEqual([400, expect.stringContaining('Seul un avantage en nature')])
    })

    it('answers 404 to an entry of another company and 400 to an entry of another fiscal year', async () => {
      const other = await newEntry(plainAsso, await newYear(plainAsso, 2026), '1', 1000)
      expect(await refusal(post(gift({ entryId: other })))).toEqual([404, 'Écriture introuvable pour cette société.'])
      expect(await refusal(post(gift({ fiscalYearId: nextYear, date: '2027-03-01' })))).toEqual([400, "L'écriture n'appartient pas à l'exercice choisi."])
      expect(await stored()).toEqual([])
    })

    it('answers 404 to a fiscal year of another company', async () => {
      const other = await newYear(plainAsso, 2026)
      expect(await refusal(post(lending({ fiscalYearId: other })))).toEqual([404, 'Exercice introuvable pour cette société.'])
    })

    it('refuses to record more than the debit of the entry, and names the amount left', async () => {
      await created(gift({ amount: 600 }))
      expect(await refusal(post(gift({ amount: '400.01' })))).toEqual([
        400,
        "Le montant dépasse le total au débit de l'écriture\u00a0: il reste 400,00 € à enregistrer sur cette écriture.",
      ])
      await created(gift({ amount: 400 }))
      expect((await stored()).map((r) => r.amount.toFixed(2))).toEqual(['600.00', '400.00'])
    })

    it('cannot exceed the debit of an entry with concurrent creations', async () => {
      const answers = await Promise.all(Array.from({ length: 6 }, () => post(gift({ amount: 300 }))))
      expect(answers.map((a) => a.status).sort()).toEqual([201, 201, 201, 400, 400, 400])
      expect(await stored()).toHaveLength(3)
    })

    it('answers 400 in French to an unknown country and to France', async () => {
      expect(await refusal(post(gift({ country: 'XX' })))).toEqual([400, expect.stringContaining('Pays inconnu')])
      expect(await refusal(post(gift({ country: 'FR' })))).toEqual([400, expect.stringContaining("n'est pas un État étranger")])
    })

    it('answers 400 to a French territory, except a person resident outside France for income tax', async () => {
      expect(await refusal(post(gift({ country: 'RE', contributorKind: 'natural_person' })))).toEqual([400, expect.stringContaining('fait partie de la France')])
      expect(await refusal(post(gift({ country: 'PF', contributorKind: 'public_body' })))).toEqual([400, expect.stringContaining('République française')])
      expect((await post(gift({ country: 'PF', contributorKind: 'natural_person' }))).status).toBe(201)
    })

    it('checks the resulting country and contributor when a change sends only one of them', async () => {
      const resident = await created(gift({ country: 'NC', contributorKind: 'natural_person', amount: 100 }))
      const company = await created(gift({ country: 'CH', contributorKind: 'legal_person', amount: 100 }))
      for (const response of [patch(resident, { contributorKind: 'legal_person' }), patch(company, { country: 'NC' })]) {
        expect(await refusal(response)).toEqual([400, expect.stringContaining('République française')])
      }
      expect(await prisma.foreignResource.findUnique({ where: { id: resident } })).toMatchObject({ country: 'NC', contributorKind: 'natural_person' })
      expect(await prisma.foreignResource.findUnique({ where: { id: company } })).toMatchObject({ country: 'CH', contributorKind: 'legal_person' })
    })

    it('answers 400 to an amount that is not above 0 with two decimals, and to a date outside the year', async () => {
      for (const amount of [0, -5, '10.005']) expect(await refusal(post(gift({ amount })))).toEqual([400, expect.stringContaining('supérieur à zéro')])
      for (const date of ['2025-12-31', '2027-01-01']) {
        expect(await refusal(post(gift({ date })))).toEqual([400, expect.stringContaining("la date doit être dans l'exercice, du 01/01/2026 au 31/12/2026")])
      }
      expect(await refusal(post(gift({ date: '2026-02-30' })))).toEqual([400, expect.stringContaining('AAAA-MM-JJ')])
      expect(await stored()).toEqual([])
    })

    it('refuses a read-only member (entries:create)', async () => {
      expect((await post(gift(), 'viewer')).status).toBe(403)
    })
  })

  describe('PATCH and DELETE /api/foreign-resources/[id]', () => {
    it('changes a record, keeps the fields not sent, and writes an audit line', async () => {
      const id = await created(gift())
      const response = await patch(id, { amount: '1000.00', country: 'DE' })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ id, country: 'DE', amountCents: 100_000, nature: 'cash_gift', entryId: entry, date: '2026-03-01' })
      expect(await audit('FOREIGN_RESOURCE_UPDATE')).toBe(1)
    })

    it('applies the rules of the creation to the record as changed', async () => {
      const id = await created(gift())
      await created(gift({ amount: 600 }))
      expect(await refusal(patch(id, { paymentMethod: null }))).toEqual([400, expect.stringContaining('mode de paiement')])
      expect(await refusal(patch(id, { amount: 401 }))).toEqual([400, expect.stringContaining('il reste 400,00 €')])
      expect(await refusal(patch(id, { country: 'FR' }))).toEqual([400, expect.stringContaining("n'est pas un État étranger")])
      expect(await refusal(patch(id, { date: '2027-01-01' }))).toEqual([400, expect.stringContaining("dans l'exercice")])
      expect((await stored())[0]).toMatchObject({ country: 'CH', paymentMethod: 'transfer', date: day('2026-03-01') })
      expect((await patch(id, { nature: 'kind_goods', paymentMethod: null, entryId: null })).status).toBe(200)
      expect((await stored())[0]).toMatchObject({ nature: 'kind_goods', paymentMethod: null, entryId: null })
    })

    it('removes a record with 204 and writes an audit line', async () => {
      const id = await created(gift())
      const response = await remove(id)
      expect(response.status).toBe(204)
      expect(await stored()).toEqual([])
      expect(await audit('FOREIGN_RESOURCE_DELETE')).toBe(1)
    })

    it('records, changes and removes on a closed year and a validated entry', async () => {
      const booked = await newEntry(asso, year, '2', 500, { validated: true })
      await prisma.fiscalYear.update({ where: { id: year }, data: { isClosed: true, closedAt: day('2027-02-01') } })
      const id = await created(gift({ entryId: booked }))
      expect((await patch(id, { channel: 'indirect' })).status).toBe(200)
      expect((await remove(id)).status).toBe(204)
    })

    it('answers 404 to a member of another company and to an unknown id, 403 to a read-only member', async () => {
      const id = await created(gift())
      expect((await patch(id, { country: 'DE' }, 'outsider')).status).toBe(404)
      expect((await remove(id, 'outsider')).status).toBe(404)
      expect((await remove('unknown')).status).toBe(404)
      expect((await patch(id, { country: 'DE' }, 'viewer')).status).toBe(403)
      expect((await remove(id, 'viewer')).status).toBe(403)
      expect(await stored()).toMatchObject([{ id, country: 'CH' }])
    })

    it('answers 409 once the association has no worship regime, and keeps the record', async () => {
      const id = await created(gift())
      await prisma.company.update({ where: { id: asso }, data: { worshipRegime: null } })
      expect((await patch(id, { country: 'DE' })).status).toBe(409)
      expect((await remove(id)).status).toBe(409)
      expect(await stored()).toHaveLength(1)
    })
  })

  describe('GET /api/foreign-resources?entryId= (the card of an entry)', () => {
    const read = (query: string, as: keyof typeof USERS = 'accountant') => call(as, 'GET', `/api/foreign-resources?companyId=${asso}${query}`)

    it('returns the records of the entry in the year of the entry, with what is left to record on it', async () => {
      // Neither the open year nor the latest one
      const past = await newYear(asso, 2025)
      const older = await newEntry(asso, past, '9', 1000, { date: '2025-02-01' })
      const id = await created(gift({ fiscalYearId: past, entryId: older, date: '2025-02-01' }))
      await created(gift())

      const { report } = await (await read(`&entryId=${older}`)).json()

      expect(report.fiscalYear).toMatchObject({ id: past, year: 2025 })
      expect(report.resources.map((r: { id: string }) => r.id)).toEqual([id])
      expect(report.entryLeftCents).toBe(60_000)
    })

    it('leaves the whole debit of an entry that carries no record, and says nothing without an entry filter', async () => {
      expect((await (await read(`&entryId=${entry}`)).json()).report.entryLeftCents).toBe(100_000)
      expect((await (await read('')).json()).report.entryLeftCents).toBeNull()
    })

    it('answers 404 to an entry of another company and 400 to a year that is not the one of the entry', async () => {
      const other = await newEntry(sas, await newYear(sas, 2026), '1', 100)
      expect(await refusal(read(`&entryId=${other}`))).toEqual([404, 'Écriture introuvable pour cette société.'])
      expect(await refusal(read(`&entryId=${entry}&fiscalYearId=${nextYear}`))).toEqual([400, "L'écriture n'appartient pas à l'exercice choisi."])
    })
  })

  describe('two changes of one record at once', () => {
    it('keeps both of two simultaneous changes', async () => {
      for (let run = 0; run < 5; run++) {
        const id = await created(lending())
        const answers = await Promise.all([patch(id, { country: 'DE' }), patch(id, { channel: 'indirect' })])
        expect(answers.map((a) => a.status)).toEqual([200, 200])
        expect(await prisma.foreignResource.findUnique({ where: { id } })).toMatchObject({ country: 'DE', channel: 'indirect' })
      }
    })
  })

  describe('a change while its draft is deleted', () => {
    it('either lands before the deletion or answers 404, never a deadlock', async () => {
      for (let run = 0; run < 8; run++) {
        const draft = await newEntry(asso, year, `${30 + run}`, 1000)
        const id = await created(gift({ entryId: draft }))
        const [changed] = await Promise.all([patch(id, { country: 'DE' }), lifecycle.deleteDraftEntry(asso, draft)])
        expect([200, 404], `run ${run}`).toContain(changed.status)
        expect(await prisma.foreignResource.findUnique({ where: { id } })).toBeNull()
      }
    })
  })

  describe('editing a draft that holds records', () => {
    /** PATCH /api/entries/[id] by the accountant: the draft rewritten for `euros`, in `fiscalYearId`. */
    async function rewrite(entryId: string, euros: number, options: { fiscalYearId?: string; date?: string; status?: 'validated' } = {}) {
      const fiscalYearId = options.fiscalYearId ?? year
      const accounts = []
      for (const code of ['512000', '754100']) {
        accounts.push(
          (await prisma.account.findFirst({ where: { companyId: asso, fiscalYearId, code } })) ??
            (await prisma.account.create({ data: { companyId: asso, fiscalYearId, code, label: code } })),
        )
      }
      state.user = USERS.accountant
      const request = new NextRequest(`http://localhost/api/entries/${entryId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          date: options.date ?? '2026-03-01',
          ...(options.status && { status: options.status }),
          lines: [
            { accountId: accounts[0].id, debit: euros, credit: 0 },
            { accountId: accounts[1].id, debit: 0, credit: euros },
          ],
        }),
      })
      return entries.PATCH(request, { params: Promise.resolve({ id: entryId }) })
    }
    const debitOf = async (entryId: string) =>
      Number((await prisma.entryLine.aggregate({ where: { accountingEntryId: entryId }, _sum: { debit: true } }))._sum.debit)

    it('refuses to lower the debit below the records, validating or not, and leaves the draft as it was', async () => {
      await created(gift({ amount: 1000 }))
      for (const status of [undefined, 'validated'] as const) {
        expect(await refusal(rewrite(entry, 100, { status }))).toEqual([
          400,
          "Des ressources de l'étranger sont enregistrées sur cette écriture pour 1000,00 €, plus que son total au débit (100,00 €)\u00a0: modifiez-les ou supprimez-les d'abord.",
        ])
      }
      expect(await debitOf(entry)).toBe(1000)
      expect(await prisma.accountingEntry.findUnique({ where: { id: entry } })).toMatchObject({ status: 'draft' })
    })

    it('accepts an edit that still covers the records', async () => {
      await created(gift({ amount: 400 }))
      expect((await rewrite(entry, 400, { status: 'validated' })).status).toBe(200)
      expect(await debitOf(entry)).toBe(400)
    })

    it('refuses to move a draft with records to another fiscal year, and moves it once they are removed', async () => {
      const id = await created(gift())
      const move = { fiscalYearId: nextYear, date: '2027-03-01' }
      expect(await refusal(rewrite(entry, 1000, move))).toEqual([
        400,
        "Des ressources de l'étranger d'un autre exercice sont enregistrées sur cette écriture\u00a0: supprimez-les avant de changer d'exercice.",
      ])
      expect(await prisma.accountingEntry.findUnique({ where: { id: entry } })).toMatchObject({ fiscalYearId: year })
      expect((await remove(id)).status).toBe(204)
      expect((await rewrite(entry, 1000, move)).status).toBe(200)
    })

    it('keeps the cap when an edit of the draft and a creation run together', async () => {
      for (let run = 0; run < 8; run++) {
        const draft = await newEntry(asso, year, `${10 + run}`, 1000)
        await rewrite(draft, 1000)
        await Promise.all([rewrite(draft, 100), post(gift({ entryId: draft, amount: 1000 }))])
        const recorded = await prisma.foreignResource.aggregate({ where: { entryId: draft }, _sum: { amount: true } })
        expect(Number(recorded._sum.amount ?? 0), `run ${run}`).toBeLessThanOrEqual(await debitOf(draft))
      }
    })
  })

  describe('GET /api/foreign-resources', () => {
    const get = (query: string, as: keyof typeof USERS = 'accountant') => call(as, 'GET', `/api/foreign-resources?${query}`)

    it('returns the records of the year with their entry, grouped by French country name, with totals in cents', async () => {
      const booked = await newEntry(asso, year, '2', 500, { validated: true })
      const reversedEntry = await newEntry(asso, year, '3', 70, { validated: true })
      await lifecycle.reverseEntry(asso, reversedEntry)
      const counted = await created(gift({ entryId: booked, country: 'CH', amount: 500, date: '2026-04-01' }))
      const draft = await created(gift({ country: 'CH', amount: 100, date: '2026-02-01' }))
      const reversed = await created(gift({ entryId: reversedEntry, country: 'DE', amount: 70 }))
      const inKind = await created(lending({ country: 'US', amount: '25.50', date: '2026-01-15' }))

      const response = await get(`companyId=${asso}&fiscalYearId=${year}`, 'viewer')
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.unsupportedReason).toBeNull()
      expect(body.fiscalYears.map((y: { year: number }) => y.year)).toEqual([2027, 2026])
      expect(body.report.fiscalYear).toMatchObject({ id: year, year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', closed: false })
      expect(body.report.resources.map((r: { id: string; countedReason: string | null }) => [r.id, r.countedReason])).toEqual([
        [inKind, null],
        [draft, 'draft'],
        [reversed, 'reversed'],
        [counted, null],
      ])
      expect(body.report.resources[3].entry).toEqual({ id: booked, number: expect.any(String), status: 'validated', reversed: false })
      expect(body.report.groups.map((g: { countryName: string; totalCents: number; resources: Array<{ id: string }> }) => [g.countryName, g.totalCents, g.resources.map((r) => r.id)])).toEqual([
        ['Allemagne', 0, [reversed]],
        ['États-Unis', 2_550, [inKind]],
        ['Suisse', 50_000, [draft, counted]],
      ])
      expect(body.report.totalCents).toBe(52_550)
    })

    it('leaves the records of another year out', async () => {
      await created(lending())
      const body = await (await get(`companyId=${asso}&fiscalYearId=${nextYear}`)).json()
      expect(body.report).toMatchObject({ resources: [], groups: [], totalCents: 0 })
    })

    it('tells a company and an association without regime why they have none', async () => {
      for (const companyId of [plainAsso, sas]) {
        const body = await (await get(`companyId=${companyId}`)).json()
        expect(body).toMatchObject({ unsupportedReason: expect.stringContaining('associations qui exercent un culte'), fiscalYears: [], report: null })
      }
    })

    it('answers 404 to a member of another company', async () => {
      expect((await get(`companyId=${asso}&fiscalYearId=${year}`, 'outsider')).status).toBe(404)
    })
  })

  describe('records and their year or entry', () => {
    it('lists each entry with the number of records it carries', async () => {
      const bare = await newEntry(asso, year, '2', 500)
      await created(gift({ amount: 100 }))
      await created(gift({ amount: 200 }))
      await created(lending())

      const { entries: listed } = await entryList.listEntries({ companyId: asso })

      expect(Object.fromEntries(listed.map((e) => [e.id, e]))).toMatchObject({
        [entry]: { _count: { foreignResources: 2 } },
        [bare]: { _count: { foreignResources: 0 } },
      })
    })

    it('deletes the records of a draft entry with it', async () => {
      await created(gift())
      const kept = await created(lending())
      await lifecycle.deleteDraftEntry(asso, entry)
      expect((await stored()).map((r) => r.id)).toEqual([kept])
    })

    it('keeps a fiscal year that still holds a record', async () => {
      await created(lending({ fiscalYearId: nextYear, date: '2027-05-01' }))
      await expect(fiscalYears.deleteFiscalYear(asso, nextYear)).rejects.toThrow(
        "Impossible de supprimer un exercice qui porte des ressources de l'étranger. Supprimez d'abord ces ressources.",
      )
      expect(await stored()).toHaveLength(1)
    })
  })
})
