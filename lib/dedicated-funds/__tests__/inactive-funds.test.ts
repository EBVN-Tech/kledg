/**
 * Dedicated funds without expense over the last two years (ANC 2018-06 art.
 * 431-6: "dont fonds dédiés correspondant à des projets sans dépense au cours
 * des deux derniers exercices"): the closing balance of each fund whose tag
 * has no class 6 charge, 689x excluded, in the year or in the previous one.
 */

import { describe, expect, it } from 'vitest'
import type { DedicatedFund } from '../compute'
import { fundsWithoutExpense } from '../inactive-funds'

function fund(tagId: string, name: string, closingCents: number): DedicatedFund {
  return {
    tagId,
    name,
    archived: false,
    nature: '194',
    amounts: { openingCents: 0, reportsCents: closingCents, utilisationsCents: 0, closingCents },
    byNature: [{ nature: '194', openingCents: 0, reportsCents: closingCents, utilisationsCents: 0, closingCents }],
    resultCents: 0,
  }
}

describe('fundsWithoutExpense', () => {
  const funds = [fund('camp', "Camp d'été", 120_000), fund('noel', 'Dons Noël', 20_000), fund('solde', 'Fonds épuisé', 0)]

  it('sums the closing balance of the funds with no charge, and names them', () => {
    expect(fundsWithoutExpense(funds, new Set(['camp']))).toEqual({ closingCents: 20_000, names: ['Dons Noël'] })
  })

  it('counts nothing for a fund that has a charge', () => {
    expect(fundsWithoutExpense(funds, new Set(['camp', 'noel']))).toEqual({ closingCents: 0, names: [] })
  })

  it('leaves out a fund whose closing balance is zero', () => {
    expect(fundsWithoutExpense([funds[2]], new Set()).names).toEqual([])
  })

  it('counts every fund when no tag has a charge', () => {
    expect(fundsWithoutExpense(funds, new Set())).toEqual({ closingCents: 140_000, names: ["Camp d'été", 'Dons Noël'] })
  })
})
