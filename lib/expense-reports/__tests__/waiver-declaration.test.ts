// @vitest-environment node
/**
 * The waiver declaration of a volunteer's report: the amount asked, the
 * checks (posted report, VOLUNTEER claimant, company and visibility scope)
 * and the file generated. The PDF is rendered for real and read back as
 * text; only the database is replaced.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  expenseReport: { findFirst: vi.fn() },
  company: { findUnique: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
// The report lookup lives next to the workflow service: keep its audit import (session, auth) out of this test
vi.mock('@/lib/audit', () => ({ writeAuditLog: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { pdfTextLines } from '@/lib/receipts/read/pdf-text'
import { AMOUNT_ERRORS } from '@/lib/utils/money'
import type { ExpenseActor } from '../actor'
import { generateWaiverDeclaration, remainingCents, WaiverDeclarationQuerySchema } from '../waiver-declaration.service'

const treasurer: ExpenseActor = { userId: 'u-treasurer', canManage: true }
const member: ExpenseActor = { userId: 'u-member', canManage: false }

const report = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  number: 'NDF-0007',
  periodStart: new Date('2026-03-01T00:00:00Z'),
  periodEnd: new Date('2026-03-31T00:00:00Z'),
  totalInclTax: '456.78',
  entryId: 'e1',
  waivers: [] as Array<{ amount: string }>,
  claimant: { name: 'Camille Martin', kind: 'VOLUNTEER' },
  ...over,
})

beforeEach(() => {
  db.expenseReport.findFirst.mockReset().mockResolvedValue(report())
  db.company.findUnique.mockReset().mockResolvedValue({ name: 'EBVN' })
})

async function textOf(file: { content: Uint8Array | string }): Promise<string> {
  const lines = await pdfTextLines(new Uint8Array(file.content as Uint8Array))
  return (lines ?? []).join('\n').replace(/\u00a0|\u202f/g, ' ')
}

describe('WaiverDeclarationQuerySchema', () => {
  it('reads the amount in euros as cents', () => {
    expect(WaiverDeclarationQuerySchema.parse({ amount: '12.34' })).toEqual({ amountCents: 1_234 })
  })

  it('leaves the amount out when it is not given', () => {
    expect(WaiverDeclarationQuerySchema.parse({})).toEqual({ amountCents: undefined })
  })

  it.each([
    ['0', 'Le montant abandonné doit être supérieur à 0'],
    ['0.00', 'Le montant abandonné doit être supérieur à 0'],
    ['-5', 'Le montant abandonné doit être supérieur à 0'],
    ['12.345', 'Deux décimales au maximum'],
    ['abc', AMOUNT_ERRORS.invalid],
  ])('refuses the amount %s with a French message', (amount, message) => {
    const result = WaiverDeclarationQuerySchema.safeParse({ amount })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0].message).toBe(message)
  })
})

describe('remainingCents', () => {
  it('is the report total while no waiver is recorded', () => {
    expect(remainingCents({ totalCents: 45_678, waivedCents: 0 })).toBe(45_678)
  })

  it('is the report total minus the waivers recorded', () => {
    expect(remainingCents({ totalCents: 10_000, waivedCents: 3_000 })).toBe(7_000)
    expect(remainingCents({ totalCents: 10_000, waivedCents: 10_000 })).toBe(0)
  })
})

describe('generateWaiverDeclaration', () => {
  it('returns a PDF whose name holds the report number', async () => {
    const file = await generateWaiverDeclaration('c1', 'r1', treasurer, 1_234)
    expect(file.contentType).toBe('application/pdf')
    expect(file.fileName).toContain('NDF-0007')
    expect(file.fileName.endsWith('.pdf')).toBe(true)
  })

  it('writes the association, the volunteer, the report, the total, the amount and the sentence', async () => {
    const text = (await textOf(await generateWaiverDeclaration('c1', 'r1', treasurer, 1_234))).replace(/\s+/g, ' ')
    for (const expected of ['EBVN', 'Camille Martin', 'NDF-0007', '01/03/2026', '31/03/2026', '456,78 €', '12,34 €']) expect(text).toContain(expected)
    expect(text).toContain("certifie renoncer au remboursement des frais ci-dessus et les laisser à l'association en tant que don")
  })

  it('declares the remaining amount, the report total, when no amount is given', async () => {
    const text = await textOf(await generateWaiverDeclaration('c1', 'r1', treasurer, undefined))
    expect(text.match(/456,78 €/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('accepts the whole total', async () => {
    const file = await generateWaiverDeclaration('c1', 'r1', treasurer, 45_678)
    expect(file.contentType).toBe('application/pdf')
  })

  it('refuses an amount above the report total with a 400', async () => {
    await expect(generateWaiverDeclaration('c1', 'r1', treasurer, 45_679)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Le montant abandonné (456,79 €) dépasse le montant restant de la note (456,78 €).',
    })
  })

  it('declares what remains after the waivers recorded, and refuses more than that with a 400', async () => {
    db.expenseReport.findFirst.mockResolvedValue(report({ waivers: [{ amount: '100.00' }, { amount: '56.78' }] }))
    const text = (await textOf(await generateWaiverDeclaration('c1', 'r1', treasurer, undefined))).replace(/\s+/g, ' ')
    expect(text).toContain('300,00 €')
    await expect(generateWaiverDeclaration('c1', 'r1', treasurer, 30_001)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Le montant abandonné (300,01 €) dépasse le montant restant de la note (300,00 €).',
    })
  })

  it('refuses a report that is not posted with a 409', async () => {
    db.expenseReport.findFirst.mockResolvedValue(report({ entryId: null }))
    await expect(generateWaiverDeclaration('c1', 'r1', treasurer, 1_234)).rejects.toMatchObject({
      statusCode: 409,
      message: 'La déclaration d’abandon se fait sur une note comptabilisée.',
    })
  })

  it.each(['EMPLOYEE', 'DIRIGEANT', 'ASSOCIE'])('refuses a %s claimant with a 409', async (kind) => {
    db.expenseReport.findFirst.mockResolvedValue(report({ claimant: { name: 'Camille Martin', kind } }))
    await expect(generateWaiverDeclaration('c1', 'r1', treasurer, 1_234)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Seul un bénévole peut abandonner ses frais.',
    })
  })

  it('gives 404 for a report of another company, looked up in the company only', async () => {
    db.expenseReport.findFirst.mockResolvedValue(null)
    await expect(generateWaiverDeclaration('c1', 'r-other', treasurer, 1_234)).rejects.toMatchObject({ statusCode: 404, message: 'Note de frais introuvable' })
    expect(db.expenseReport.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'r-other', companyId: 'c1' })
  })

  it('looks a member who only submits up among their own reports, as the report detail does', async () => {
    await generateWaiverDeclaration('c1', 'r1', member, 1_234)
    expect(db.expenseReport.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'r1', companyId: 'c1', claimant: { userId: 'u-member' } })
  })
})
