/**
 * Definition of Done of the association support (epic 1.1, docs/associations.md),
 * checked on the pure parts together, for an association not liable to VAT
 * and one liable to VAT: the form recognised from the INSEE code 9220, the
 * words, the profit taxation, the approval refusal and the menu. The parts
 * that need a database (creation, VAT default, RNA update) are covered by
 * their own tests (app/api/__tests__/companies.db.test.ts).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { company: { findMany: db.findMany } } }))
vi.mock('@/lib/rls/context', () => ({ withUserContext: (_userId: string, fn: () => unknown) => fn() }))
vi.mock('next/navigation', () => ({ useParams: () => ({}), usePathname: () => '/', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/auth-client', () => ({ authClient: { useSession: () => ({ data: null }) } }))

import { navGroups } from '@/components/layout/nav-config'
import { companyNavGroups } from '@/components/layout/nav-main'
import { unsupportedReason } from '@/lib/approval/legal-regime'
import { legalTypeFromNatureJuridique } from '../legal-forms'
import { listNavFeatureRefs } from '../nav-features'
import { profitTaxationOf } from '../profit-taxation'
import { termsOf } from '../vocabulary'

type Row = { id: string; slug: string; legalType: string | null; worshipRegime: string | null; isVatExempt: boolean; partialVatDeduction: boolean; establishments: Array<{ id: string }> }

const association = (id: string, isVatExempt: boolean): Row => ({ id, slug: `${id}-slug`, legalType: 'ASSOCIATION', worshipRegime: null, isVatExempt, partialVatDeduction: false, establishments: [] })

const user = { id: 'u1', role: 'USER' } as never

/** The entries the expert menu lists for the company (refs read the way the layout reads them). */
async function menuOf(row: Row): Promise<string[]> {
  db.findMany.mockResolvedValue([row])
  const refs = await listNavFeatureRefs(user, [row.id])
  return companyNavGroups(navGroups, row.id, [], refs).flatMap((group) => group.items.map((item) => item.title))
}

const COMPANY_ONLY = ['Composition du capital', 'Rémunération et dividendes', 'Impôt sur les sociétés', 'Liasse fiscale']

beforeEach(() => db.findMany.mockReset())

describe.each([
  { label: 'an association not liable to VAT', liableToVat: false },
  { label: 'an association liable to VAT', liableToVat: true },
])('Definition of Done of $label', ({ liableToVat }) => {
  const row = association('alpha', !liableToVat)

  it('is recognised as an Association from the INSEE legal nature 9220', () => {
    expect(legalTypeFromNatureJuridique('9220')).toBe('ASSOCIATION')
  })

  it('speaks of association, excédent and déficit', () => {
    expect(termsOf(row.legalType)).toEqual({ entity: 'association', entityLabel: 'Association', profit: 'Excédent', loss: 'Déficit' })
  })

  it('is not subject to corporate tax, whatever the recorded regime', () => {
    for (const regime of [null, 'normal', 'simplified', 'micro', 'income_tax']) {
      expect(profitTaxationOf({ legalType: row.legalType, regime, shareholders: [] })).toMatchObject({ taxation: 'not-subject', basis: 'legal-form' })
    }
  })

  it('has no approval of the accounts, and says so', () => {
    expect(unsupportedReason(row.legalType)).toBe("L'approbation des comptes n'est pas encore gérée pour les associations dans Kledg.")
  })

  it('lists no company-only entry in the menu', async () => {
    const listed = await menuOf(row)
    for (const title of COMPANY_ONLY) expect(listed, title).not.toContain(title)
    expect(listed).toContain('Approbation des comptes')
  })

  it(liableToVat ? 'keeps Déclarations de TVA and hides the VAT coefficient' : 'hides the VAT entries and keeps Taxe sur les salaires', async () => {
    const listed = await menuOf(row)
    if (liableToVat) {
      expect(listed).toContain('Déclarations de TVA')
      expect(listed).not.toContain('Coefficient de déduction de TVA')
    } else {
      expect(listed).not.toContain('Déclarations de TVA')
      expect(listed).not.toContain('Coefficient de déduction de TVA')
      expect(listed).toContain('Taxe sur les salaires')
    }
  })
})

describe('Definition of Done, a company is unchanged', () => {
  it('keeps the company words, a corporate tax and the company-only entries', async () => {
    const sas: Row = { ...association('beta', false), legalType: 'SAS' }
    expect(termsOf(sas.legalType)).toMatchObject({ entity: 'société', profit: 'Bénéfice', loss: 'Perte' })
    expect(profitTaxationOf({ legalType: 'SAS', regime: 'normal', shareholders: [] }).taxation).toBe('IS')
    const listed = await menuOf(sas)
    for (const title of [...COMPANY_ONLY, 'Déclarations de TVA']) expect(listed, title).toContain(title)
  })
})
