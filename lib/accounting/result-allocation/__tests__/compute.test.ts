/**
 * Allocation of the result. Sources: Code de commerce art. L. 232-10 (legal
 * reserve: 5 % of the profit less prior losses, until it reaches 10 % of the
 * capital, for SARL and sociétés par actions) and art. L. 232-11
 * (distributable profit). For an association: règlement ANC 2018-06 art.
 * 331-3 (1068 receives the allocations to free reserves) and art. 131-3
 * (excédent, déficit), loi du 1er juillet 1901 art. 1 (no sharing of
 * profits), PCG art. 941-12 (110, 119, 120, 129); owner decision of
 * 2026-12-11: a déficit goes to 119 only.
 */

import { describe, expect, it } from 'vitest'
import { legalReserveApplies, legalReserveFor, planAllocation, type AllocationBalances } from '../compute'

const base: AllocationBalances = {
  resultCents: 2_000_000, // 20 000 €
  legalReserveCents: 0,
  capitalCents: 10_000_000, // 100 000 €
  retainedEarningsCents: 0,
  priorLossesCents: 0,
}
const balanced = (lines: Array<{ debitCents: number; creditCents: number }>) =>
  lines.reduce((s, l) => s + l.debitCents - l.creditCents, 0)

describe('legal reserve (L. 232-10)', () => {
  it('applies to SARL, EURL, SA, SAS and SCA, not to an SCI or an SNC', () => {
    expect(['SARL', 'EURL', 'SELARL', 'SA', 'SAS', 'SASU', 'SELAS', 'SCA'].every(legalReserveApplies)).toBe(true)
    expect(legalReserveApplies(null)).toBe(false)
    expect(['SNC', 'SCS', 'SCI', 'EI'].some(legalReserveApplies)).toBe(false)
  })

  it('takes 5 % of the profit less prior losses', () => {
    expect(legalReserveFor(base)).toBe(100_000)
    expect(legalReserveFor({ ...base, priorLossesCents: 400_000 })).toBe(80_000)
  })

  it('stops at 10 % of the capital', () => {
    expect(legalReserveFor({ ...base, legalReserveCents: 950_000 })).toBe(50_000)
    expect(legalReserveFor({ ...base, legalReserveCents: 1_000_000 })).toBe(0)
  })
})

describe('planAllocation', () => {
  it('allocates a profit to the legal reserve, dividends, other reserves and report à nouveau', () => {
    const plan = planAllocation(base, { dividendsCents: 1_000_000, otherReservesCents: 200_000 }, { legalReserveRequired: true })
    expect(plan.errors).toEqual([])
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 2_000_000, creditCents: 0 },
      { code: '1061', debitCents: 0, creditCents: 100_000 },
      { code: '1068', debitCents: 0, creditCents: 200_000 },
      { code: '457', debitCents: 0, creditCents: 1_000_000 },
      { code: '110', debitCents: 0, creditCents: 700_000 },
    ])
    expect(balanced(plan.lines)).toBe(0)
  })

  it('settles the interim dividends already paid (1209) out of the dividend voted, the rest to 457', () => {
    const plan = planAllocation({ ...base, interimDividendsCents: 300_000 }, { dividendsCents: 1_000_000, otherReservesCents: 0 }, { legalReserveRequired: true })
    expect(plan.errors).toEqual([])
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 2_000_000, creditCents: 0 },
      { code: '1061', debitCents: 0, creditCents: 100_000 },
      { code: '1209', debitCents: 0, creditCents: 300_000 },
      { code: '457', debitCents: 0, creditCents: 700_000 },
      { code: '110', debitCents: 0, creditCents: 900_000 },
    ])
    expect(balanced(plan.lines)).toBe(0)
    // The dividend voted must cover what was already paid
    expect(planAllocation({ ...base, interimDividendsCents: 300_000 }, { dividendsCents: 200_000, otherReservesCents: 0 }, { legalReserveRequired: true }).errors[0]).toMatch(/acomptes sur dividendes/)
  })

  it('clears prior losses before the report à nouveau créditeur', () => {
    const plan = planAllocation({ ...base, priorLossesCents: 300_000 }, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: true })
    expect(plan.legalReserveCents).toBe(85_000)
    expect(plan.priorLossesClearedCents).toBe(300_000)
    expect(plan.lines).toContainEqual({ code: '119', debitCents: 0, creditCents: 300_000 })
    expect(plan.lines).toContainEqual({ code: '110', debitCents: 0, creditCents: 1_615_000 })
    expect(balanced(plan.lines)).toBe(0)
  })

  it('refuses dividends above the distributable profit (L. 232-11)', () => {
    const plan = planAllocation(base, { dividendsCents: 1_950_000, otherReservesCents: 0 }, { legalReserveRequired: true })
    expect(plan.distributableCents).toBe(1_900_000)
    expect(plan.errors.join(' ')).toMatch(/L\. 232-11/)
  })

  it('may distribute the report à nouveau créditeur on top of the profit', () => {
    const plan = planAllocation(
      { ...base, retainedEarningsCents: 500_000 },
      { dividendsCents: 2_200_000, otherReservesCents: 0 },
      { legalReserveRequired: true }
    )
    expect(plan.errors).toEqual([])
    expect(plan.lines).toContainEqual({ code: '110', debitCents: 300_000, creditCents: 0 })
    expect(balanced(plan.lines)).toBe(0)
  })

  it('has no legal reserve for an SCI', () => {
    const plan = planAllocation(base, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: false })
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 2_000_000, creditCents: 0 },
      { code: '110', debitCents: 0, creditCents: 2_000_000 },
    ])
  })

  it('reports a loss to 119 and refuses to distribute it', () => {
    const loss = { ...base, resultCents: -500_000 }
    expect(planAllocation(loss, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: true }).lines).toEqual([
      { code: '119', debitCents: 500_000, creditCents: 0 },
      { code: '129', debitCents: 0, creditCents: 500_000 },
    ])
    expect(planAllocation(loss, { dividendsCents: 1, otherReservesCents: 0 }, { legalReserveRequired: true }).errors).not.toEqual([])
  })

  it('has nothing to allocate once 120 and 129 are cleared', () => {
    const plan = planAllocation({ ...base, resultCents: 0 }, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: true })
    expect(plan.errors.join(' ')).toMatch(/déjà été affecté/)
  })
})

describe('planAllocation for an association', () => {
  const association = { legalReserveRequired: false, association: true }
  const none = { dividendsCents: 0, otherReservesCents: 0 }
  const NO_DIVIDENDS = 'Une association ne distribue pas de résultat\u00a0: pas de dividendes (loi du 1er juillet 1901, art. 1).'

  it('puts the reserves for the entity project to 1068, clears the prior deficit (119), the rest to 110', () => {
    const plan = planAllocation(
      { ...base, resultCents: 1_200_000, priorLossesCents: 120_000, capitalCents: 0 },
      { dividendsCents: 0, otherReservesCents: 500_000 },
      association
    )
    expect(plan.errors).toEqual([])
    expect(plan.legalReserveCents).toBe(0)
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 1_200_000, creditCents: 0 },
      { code: '1068', debitCents: 0, creditCents: 500_000 },
      { code: '119', debitCents: 0, creditCents: 120_000 },
      { code: '110', debitCents: 0, creditCents: 580_000 },
    ])
    expect(plan.retainedEarningsCents).toBe(580_000)
    expect(balanced(plan.lines)).toBe(0)
    // 120 is left at zero: debited by exactly the excédent
    expect(plan.lines.find((l) => l.code === '120')?.debitCents).toBe(1_200_000)
  })

  it('takes no legal reserve even for an association with a capital-like balance', () => {
    const plan = planAllocation(base, none, association)
    expect(plan.legalReserveRequired).toBe(false)
    expect(plan.legalReserveCents).toBe(0)
    expect(plan.lines.map((l) => l.code)).toEqual(['120', '110'])
  })

  it('puts all the excédent to 110 when the assembly votes no reserves, and 0 to 110 when reserves equal it', () => {
    expect(planAllocation(base, none, association).retainedEarningsCents).toBe(2_000_000)
    const all = planAllocation(base, { dividendsCents: 0, otherReservesCents: 2_000_000 }, association)
    expect(all.errors).toEqual([])
    expect(all.retainedEarningsCents).toBe(0)
    expect(all.lines).toEqual([
      { code: '120', debitCents: 2_000_000, creditCents: 0 },
      { code: '1068', debitCents: 0, creditCents: 2_000_000 },
    ])
  })

  it('clears at most the excédent when the prior deficit is larger', () => {
    const plan = planAllocation({ ...base, priorLossesCents: 3_000_000 }, none, association)
    expect(plan.priorLossesClearedCents).toBe(2_000_000)
    expect(plan.retainedEarningsCents).toBe(0)
    expect(balanced(plan.lines)).toBe(0)
  })

  it('refuses any dividend with the association message and writes no line', () => {
    const plan = planAllocation(base, { dividendsCents: 1, otherReservesCents: 0 }, association)
    expect(plan.errors).toEqual([NO_DIVIDENDS])
    expect(plan.lines).toEqual([])
  })

  it('refuses reserves above the excédent', () => {
    const plan = planAllocation(base, { dividendsCents: 0, otherReservesCents: 2_000_001 }, association)
    expect(plan.errors.map((e) => e.replace(/[\u202f\u00a0]/g, ' '))).toEqual([
      "Les réserves pour projet de l'entité (20 000,01 €) dépassent l'excédent de l'exercice (20 000,00 €).",
    ])
    expect(plan.lines).toEqual([])
  })

  it('sends a déficit to 119 only: 119 debit, 129 credit', () => {
    const plan = planAllocation({ ...base, resultCents: -500_000 }, none, association)
    expect(plan.errors).toEqual([])
    expect(plan.retainedEarningsCents).toBe(-500_000)
    expect(plan.lines).toEqual([
      { code: '119', debitCents: 500_000, creditCents: 0 },
      { code: '129', debitCents: 0, creditCents: 500_000 },
    ])
  })

  it('refuses reserves on a déficit', () => {
    const plan = planAllocation({ ...base, resultCents: -500_000 }, { dividendsCents: 0, otherReservesCents: 1 }, association)
    expect(plan.errors).toEqual(['Un déficit ne peut pas être mis en réserve\u00a0: il est reporté à nouveau (compte 119).'])
    expect(plan.lines).toEqual([])
  })

  it('refuses a dividend on a déficit too, with the association message', () => {
    const plan = planAllocation({ ...base, resultCents: -500_000 }, { dividendsCents: 1, otherReservesCents: 0 }, association)
    expect(plan.errors).toContain(NO_DIVIDENDS)
  })

  it('has nothing to allocate once 120 and 129 are cleared', () => {
    const plan = planAllocation({ ...base, resultCents: 0 }, none, association)
    expect(plan.errors.join(' ')).toMatch(/déjà été affecté/)
  })

  it('leaves a company untouched when the option is absent or false', () => {
    const withDividends = { dividendsCents: 1_000_000, otherReservesCents: 0 }
    expect(planAllocation(base, withDividends, { legalReserveRequired: true, association: false })).toEqual(
      planAllocation(base, withDividends, { legalReserveRequired: true })
    )
  })
})
