/**
 * Kinds of claimant a legal type offers: an association reimburses its
 * volunteers (4681, Règlement ANC 2018-06 art. 320-2) and its employees, a
 * company its employees, dirigeants and associés. The messages are the ones
 * the service returns (UX spec of KL-134).
 */

import { describe, expect, it, vi } from 'vitest'

// The schema lives next to the service: keep its database and audit imports out of this pure test
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/audit', () => ({ writeAuditLog: vi.fn() }))

import {
  allowedClaimantKinds,
  CLAIMANT_AUX_PREFIX,
  CLAIMANT_KIND_LABELS,
  claimantKindError,
  DEFAULT_CLAIMANT_ACCOUNT,
} from '../status'
import { CreateClaimantBodySchema } from '../manage-expense-claimants.service'

describe('claimant kinds by legal type', () => {
  it('offers Bénévole then Salarié to an association, default first', () => {
    expect(allowedClaimantKinds('ASSOCIATION')).toEqual(['VOLUNTEER', 'EMPLOYEE'])
  })

  it.each(['SARL', 'SAS', 'EI', null, undefined])('offers the three current kinds to %s, never Bénévole', (legalType) => {
    expect(allowedClaimantKinds(legalType)).toEqual(['EMPLOYEE', 'DIRIGEANT', 'ASSOCIE'])
  })

  it('credits a volunteer on 4681 with the auxiliary prefix B', () => {
    expect(CLAIMANT_KIND_LABELS.VOLUNTEER).toBe('Bénévole')
    expect(DEFAULT_CLAIMANT_ACCOUNT.VOLUNTEER).toEqual({ root: '4681', label: 'Frais des bénévoles' })
    expect(CLAIMANT_AUX_PREFIX.VOLUNTEER).toBe('B')
  })

  it('keeps the accounts and prefixes of the other kinds', () => {
    expect(DEFAULT_CLAIMANT_ACCOUNT.EMPLOYEE.root).toBe('421')
    expect(DEFAULT_CLAIMANT_ACCOUNT.DIRIGEANT.root).toBe('467')
    expect(DEFAULT_CLAIMANT_ACCOUNT.ASSOCIE.root).toBe('455')
    expect(CLAIMANT_AUX_PREFIX).toMatchObject({ EMPLOYEE: 'S', DIRIGEANT: 'D', ASSOCIE: 'A' })
  })
})

describe('claimantKindError', () => {
  it.each(['ASSOCIE', 'DIRIGEANT'] as const)('refuses %s in an association', (kind) => {
    expect(claimantKindError('ASSOCIATION', kind)).toBe('Cette qualité n’existe pas pour une association. Choisissez Bénévole ou Salarié.')
  })

  it('refuses Bénévole in a company', () => {
    expect(claimantKindError('SARL', 'VOLUNTEER')).toBe('La qualité Bénévole est réservée aux associations. Choisissez Salarié, Dirigeant ou Associé.')
    expect(claimantKindError(null, 'VOLUNTEER')).toBe('La qualité Bénévole est réservée aux associations. Choisissez Salarié, Dirigeant ou Associé.')
  })

  it('accepts the kinds a legal type offers', () => {
    expect(claimantKindError('ASSOCIATION', 'VOLUNTEER')).toBeNull()
    expect(claimantKindError('ASSOCIATION', 'EMPLOYEE')).toBeNull()
    expect(claimantKindError('SAS', 'DIRIGEANT')).toBeNull()
  })
})

describe('claimant body schema', () => {
  const parse = (over: Record<string, unknown>) => CreateClaimantBodySchema.safeParse({ kind: 'VOLUNTEER', name: 'Camille Martin', ...over })

  it('accepts a volunteer and an account 4681', () => {
    expect(parse({ accountCode: '4681' }).success).toBe(true)
    expect(parse({ accountCode: '4681B' }).success).toBe(true)
  })

  it('says what to choose for an unknown kind', () => {
    const result = parse({ kind: 'AUTRE' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('Choisissez la qualité du bénéficiaire.')
  })

  it('names the five account families in the account message', () => {
    const result = parse({ accountCode: '512000' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('Le compte d’un bénéficiaire est un compte 421, 425, 455, 467 ou 4681 (ou un sous-compte).')
  })
})
