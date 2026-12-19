import { describe, expect, it } from 'vitest'
import {
  NO_FUND_REASON,
  NO_RESOURCE_REASON,
  SEVERAL_NATURES_REASON,
  ZERO_RESULT_REASON,
  checkClosureAmount,
  proposeClosureEntry,
  taggedResourcesByNature,
  type ClosureInput,
} from '../proposal'

const none = { '194': 0, '195': 0, '196': 0 }

const input = (over: Partial<ClosureInput>): ClosureInput => ({ resultCents: 0, resourcesCents: none, openingCents: none, hasTaggedLines: true, ...over })

describe('tagged resources of the year (ANC 2018-06 art. 132-2)', () => {
  it('reads 74, 755 and 754 as credits by nature, a don manuel 75411 included', () => {
    const rows = [
      { tagId: 't', code: '7411', cents: -1_000_000 },
      { tagId: 't', code: '7551', cents: -200_000 },
      { tagId: 't', code: '7541', cents: -300_000 },
      { tagId: 't', code: '6061', cents: 500_000 },
      { tagId: 't', code: '7061', cents: -999 },
    ]
    expect(taggedResourcesByNature(rows)).toEqual({ '194': 1_000_000, '195': 200_000, '196': 300_000 })
  })

  it('nets a reversed resource against its debit', () => {
    expect(taggedResourcesByNature([{ tagId: 't', code: '7411', cents: -1_000_000 }, { tagId: 't', code: '7411', cents: 400_000 }])['194']).toBe(600_000)
  })
})

describe('proposal of a report in dedicated funds (art. 132-1)', () => {
  it('proposes the result of the year: subvention 74 of 10 000 EUR, tagged charges of 5 000 EUR give 5 000 EUR to 194', () => {
    expect(proposeClosureEntry(input({ resultCents: 500_000, resourcesCents: { ...none, '194': 1_000_000 } }))).toEqual({
      kind: 'report',
      nature: '194',
      amountCents: 500_000,
      maxCents: 1_000_000,
    })
  })

  it.each([
    ['195', '7551'],
    ['196', '75411'],
  ] as const)('uses the nature %s for the resource account %s', (nature, code) => {
    const resourcesCents = taggedResourcesByNature([{ tagId: 't', code: code.slice(0, 4), cents: -300_000 }])
    expect(proposeClosureEntry(input({ resultCents: 120_000, resourcesCents }))).toMatchObject({ kind: 'report', nature, amountCents: 120_000, maxCents: 300_000 })
  })

  it('never proposes more than the tagged resources, whatever other income the tag holds', () => {
    expect(proposeClosureEntry(input({ resultCents: 900_000, resourcesCents: { ...none, '194': 400_000 } }))).toMatchObject({ kind: 'report', amountCents: 400_000 })
  })

  it('gives no proposal when the resources span several natures', () => {
    expect(proposeClosureEntry(input({ resultCents: 100_000, resourcesCents: { ...none, '194': 300_000, '196': 200_000 } }))).toEqual({
      kind: 'none',
      reason: "Ressources de natures différentes\u00a0: créez une étiquette par financement ou passez l'écriture à la main",
    })
    expect(SEVERAL_NATURES_REASON).toContain('Ressources de natures différentes')
  })

  it('gives no proposal, with its reason, for a positive result without 74, 755 or 754 resource', () => {
    expect(proposeClosureEntry(input({ resultCents: 100_000 }))).toEqual({ kind: 'none', reason: NO_RESOURCE_REASON })
    expect(NO_RESOURCE_REASON).toBe(
      'Aucune ressource affectée (74, 755 ou 754) étiquetée sur ce projet\u00a0: étiquetez la subvention ou le don, ou passez l\'écriture à la main',
    )
  })
})

describe('proposal of a utilisation of the fund (art. 132-3)', () => {
  it('uses the loss of the year when the fund covers it, with the nature of the fund', () => {
    expect(proposeClosureEntry(input({ resultCents: -300_000, openingCents: { ...none, '195': 500_000 } }))).toEqual({
      kind: 'utilisation',
      nature: '195',
      amountCents: 300_000,
      maxCents: 500_000,
    })
  })

  it('is capped by the opening fund', () => {
    expect(proposeClosureEntry(input({ resultCents: -800_000, openingCents: { ...none, '194': 500_000 } }))).toMatchObject({ kind: 'utilisation', amountCents: 500_000, maxCents: 500_000 })
  })

  it('gives no proposal for a loss without fund', () => {
    expect(proposeClosureEntry(input({ resultCents: -100_000 }))).toEqual({ kind: 'none', reason: NO_FUND_REASON })
    expect(NO_FUND_REASON).toBe('Rien à proposer\u00a0: les charges dépassent les ressources et il n\'y a aucun fonds à utiliser.')
  })

  it('gives no proposal when the fund spans several natures', () => {
    expect(proposeClosureEntry(input({ resultCents: -100_000, openingCents: { ...none, '194': 100_000, '196': 100_000 } }))).toEqual({ kind: 'none', reason: SEVERAL_NATURES_REASON })
  })
})

describe('nothing to propose', () => {
  it('says the resources and the charges are equal for a zero result', () => {
    expect(proposeClosureEntry(input({ resultCents: 0 }))).toEqual({ kind: 'none', reason: ZERO_RESULT_REASON })
  })

  it('says nothing for a project without any tagged line in the year', () => {
    expect(proposeClosureEntry(input({ hasTaggedLines: false }))).toEqual({ kind: 'none', reason: null })
  })
})

describe('amount corrected by the treasurer', () => {
  it('refuses zero, a negative amount and a fraction of a cent', () => {
    expect(checkClosureAmount('report', 0, 100_000)).toBe('Saisissez un montant supérieur à zéro.')
    expect(checkClosureAmount('utilisation', -5, 100_000)).toBe('Saisissez un montant supérieur à zéro.')
    expect(checkClosureAmount('report', 12.5, 100_000)).toBe('Saisissez un montant supérieur à zéro.')
  })

  it('refuses a report above the tagged resources of the year, with the maximum', () => {
    expect(checkClosureAmount('report', 1_000_001, 1_000_000)).toBe('Le report ne peut pas dépasser les ressources étiquetées de l\'exercice (10 000,00 €).')
  })

  it('refuses a utilisation above the fund at the opening, with the maximum', () => {
    expect(checkClosureAmount('utilisation', 500_001, 500_000)).toBe("L'utilisation ne peut pas dépasser le fonds disponible à l'ouverture (5 000,00 €).")
  })

  it('accepts an amount up to the maximum', () => {
    expect(checkClosureAmount('report', 1_000_000, 1_000_000)).toBeNull()
    expect(checkClosureAmount('utilisation', 1, 500_000)).toBeNull()
  })
})
