/**
 * Which companies keep the separate statement of the resources received from
 * abroad (lib/companies/worship-regime.ts): an association cultuelle (loi du
 * 9 décembre 1905, art. 21) and a loi 1901 association that also exercises a
 * worship (loi du 2 janvier 1907, art. 4 and 4-1), règlement ANC 2018-06
 * art. 434-1 (added by règlement ANC 2022-04).
 */

import { describe, expect, it } from 'vitest'
import { keepsForeignResources } from '../worship-regime'

describe('keepsForeignResources', () => {
  it.each(['law-1905', 'law-1907'])('holds for an association under the regime %s', (worshipRegime) => {
    expect(keepsForeignResources({ legalType: 'ASSOCIATION', worshipRegime })).toBe(true)
  })

  it.each([
    ['an association without a regime', 'ASSOCIATION', null],
    ['a company, whatever it stores', 'SAS', 'law-1905'],
    ['a company without a regime', 'SARL', null],
    ['a company without a legal type', null, 'law-1907'],
  ])('does not hold for %s', (_case, legalType, worshipRegime) => {
    expect(keepsForeignResources({ legalType, worshipRegime })).toBe(false)
  })
})
