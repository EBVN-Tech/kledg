/**
 * Which companies get which entries of the company navigation
 * (lib/companies/nav-features.ts): an association has no shareholders, no
 * corporate tax and no liasse, and no VAT page unless it is liable to VAT.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { company: { findMany: db.findMany } } }))
vi.mock('@/lib/rls/context', () => ({ withUserContext: (_userId: string, fn: () => unknown) => fn() }))

import { listNavFeatureRefs } from '../nav-features'

type Row = { id: string; slug: string; legalType: string | null; worshipRegime: string | null; isVatExempt: boolean; partialVatDeduction: boolean; establishments: Array<{ id: string }> }

const company = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  slug: `${id}-slug`,
  legalType: 'SAS',
  worshipRegime: null,
  isVatExempt: false,
  partialVatDeduction: false,
  establishments: [],
  ...over,
})
const user = { id: 'u1', role: 'USER' } as never

async function refs(...rows: Row[]) {
  db.findMany.mockResolvedValue(rows)
  return listNavFeatureRefs(user, rows.map((row) => row.id))
}

const both = (id: string) => [id, `${id}-slug`]

beforeEach(() => db.findMany.mockReset())

describe('listNavFeatureRefs', () => {
  it('returns an empty list for every feature when no company is asked for', async () => {
    expect(await listNavFeatureRefs(user, [])).toEqual({
      training: [],
      vatCoefficient: [],
      shareholders: [],
      corporateTax: [],
      liasse: [],
      vat: [],
      payrollTax: [],
      association: [],
      foreignResources: [],
    })
  })

  it('reads the legal type of each company', async () => {
    await refs(company('a'))
    expect(db.findMany.mock.calls[0][0].select).toMatchObject({ legalType: true })
  })

  it('gives shareholders, corporateTax and liasse to every company that is not an association, a null legal type included', async () => {
    const result = await refs(company('sas'), company('none', { legalType: null }), company('asso', { legalType: 'ASSOCIATION' }))
    const expected = [...both('sas'), ...both('none')]
    expect(result.shareholders).toEqual(expected)
    expect(result.corporateTax).toEqual(expected)
    expect(result.liasse).toEqual(expected)
  })

  it('gives association to the associations only, a null legal type excluded', async () => {
    const result = await refs(company('sas'), company('none', { legalType: null }), company('asso', { legalType: 'ASSOCIATION' }), company('asso2', { legalType: 'ASSOCIATION', isVatExempt: true }))
    expect(result.association).toEqual([...both('asso'), ...both('asso2')])
  })

  it('gives foreignResources to an association with a worship regime only', async () => {
    const result = await refs(
      company('sas', { worshipRegime: 'law-1905' }),
      company('none', { legalType: null }),
      company('asso', { legalType: 'ASSOCIATION' }),
      company('cultuelle', { legalType: 'ASSOCIATION', worshipRegime: 'law-1905' }),
      company('mixed', { legalType: 'ASSOCIATION', worshipRegime: 'law-1907' }),
    )
    expect(db.findMany.mock.calls[0][0].select).toMatchObject({ worshipRegime: true })
    expect(result.foreignResources).toEqual([...both('cultuelle'), ...both('mixed')])
  })

  it('gives vat to every company except an association exempt from VAT', async () => {
    const result = await refs(
      company('sas'),
      company('exemptSas', { isVatExempt: true }),
      company('assoExempt', { legalType: 'ASSOCIATION', isVatExempt: true }),
      company('assoLiable', { legalType: 'ASSOCIATION', isVatExempt: false }),
    )
    expect(result.vat).toEqual([...both('sas'), ...both('exemptSas'), ...both('assoLiable')])
  })

  it('keeps the vatCoefficient rule for companies and drops an association exempt from VAT', async () => {
    const result = await refs(
      company('plain'),
      company('exemptSas', { isVatExempt: true }),
      company('partial', { partialVatDeduction: true }),
      company('trainer', { establishments: [{ id: 'e1' }] }),
      company('assoExempt', { legalType: 'ASSOCIATION', isVatExempt: true }),
      company('assoPartial', { legalType: 'ASSOCIATION', isVatExempt: false, partialVatDeduction: true }),
      company('assoTrainer', { legalType: 'ASSOCIATION', isVatExempt: true, establishments: [{ id: 'e2' }] }),
    )
    expect(result.vatCoefficient).toEqual([...both('exemptSas'), ...both('partial'), ...both('trainer'), ...both('assoPartial')])
  })

  it('gives payrollTax exactly the former vatCoefficient rule: an association exempt from VAT keeps it (CGI art. 231)', async () => {
    const result = await refs(
      company('plain'),
      company('exemptSas', { isVatExempt: true }),
      company('trainer', { establishments: [{ id: 'e1' }] }),
      company('assoExempt', { legalType: 'ASSOCIATION', isVatExempt: true }),
      company('assoLiable', { legalType: 'ASSOCIATION' }),
    )
    expect(result.payrollTax).toEqual([...both('exemptSas'), ...both('trainer'), ...both('assoExempt')])
  })

  it('keeps training for a company with a training establishment', async () => {
    const result = await refs(company('trainer', { establishments: [{ id: 'e1' }] }), company('plain'))
    expect(result.training).toEqual(both('trainer'))
  })
})
