/**
 * Rules of the contributions volontaires en nature on plain values: the
 * kinds and their accounts, the valuation of volunteer hours, the entry
 * label. Source: règlement ANC 2018-06, art. 211-3 and 320-2.
 */

import { describe, expect, it } from 'vitest'
import {
  USE_ACCOUNT_CODES,
  VOLUNTEER_KINDS,
  isUseAccountCode,
  kindInfo,
  parseHoursHundredths,
  valueVolunteerHours,
  volunteerLabel,
} from '../kinds'

describe('kinds and accounts', () => {
  it('credits 875 for benevolat, 871 for prestations and 870 for dons', () => {
    expect(VOLUNTEER_KINDS.map((k) => [k, kindInfo(k).creditAccount])).toEqual([
      ['benevolat', '875'],
      ['prestations', '871'],
      ['dons', '870'],
    ])
  })

  it('defaults the use to 864, 862 and 860, and only benevolat has a fixed use', () => {
    expect(VOLUNTEER_KINDS.map((k) => [k, kindInfo(k).defaultUseAccount, kindInfo(k).useIsFixed])).toEqual([
      ['benevolat', '864', true],
      ['prestations', '862', false],
      ['dons', '860', false],
    ])
  })

  it('offers 860, 861, 862 and 864 as use accounts and refuses any other', () => {
    expect(USE_ACCOUNT_CODES).toEqual(['860', '861', '862', '864'])
    expect(['860', '861', '862', '864'].every(isUseAccountCode)).toBe(true)
    expect(['863', '870', '875', '86', '8641', '', 'abc'].some(isUseAccountCode)).toBe(false)
  })
})

describe('hours', () => {
  it('reads hours with at most two decimals, comma or dot', () => {
    expect(parseHoursHundredths('120')).toBe(12_000)
    expect(parseHoursHundredths('12,5')).toBe(1_250)
    expect(parseHoursHundredths('0.25')).toBe(25)
    expect(parseHoursHundredths(7.75)).toBe(775)
  })

  it('refuses a third decimal, an exponent, a sign and text', () => {
    for (const bad of ['120,555', '1e3', '-5', '+5', 'abc', '', ' ', '1 2']) expect(parseHoursHundredths(bad), bad).toBeNull()
  })
})

describe('valuation of volunteer hours', () => {
  it('values 120 h at 15,00 € as 1 800,00 €', () => {
    expect(valueVolunteerHours(12_000, 1_500)).toBe(180_000)
  })

  it('rounds to the cent, half away from zero', () => {
    // 0,5 h x 0,15 € = 0,075 € -> 0,08 €; 0,33 h x 0,15 € = 0,0495 € -> 0,05 €; 0,3 h x 0,15 € = 0,045 € -> 0,05 €
    expect(valueVolunteerHours(50, 15)).toBe(8)
    expect(valueVolunteerHours(33, 15)).toBe(5)
    expect(valueVolunteerHours(30, 15)).toBe(5)
    // 0,01 h x 0,01 € = 0,0001 € -> 0
    expect(valueVolunteerHours(1, 1)).toBe(0)
  })

  it('stays exact on large products', () => {
    // 100 000 h x 9 999,99 € = 999 999 000,00 €
    expect(valueVolunteerHours(10_000_000, 999_999)).toBe(99_999_900_000)
  })
})

describe('entry label', () => {
  it('writes the hours, the rate and the source of the rate for benevolat', () => {
    expect(volunteerLabel({ kind: 'benevolat', hoursHundredths: 12_000, rateCents: 1_500, source: 'SMIC horaire brut 2026' })).toBe(
      'Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)',
    )
  })

  it('keeps the decimals of the hours that are not whole', () => {
    expect(volunteerLabel({ kind: 'benevolat', hoursHundredths: 1_250, rateCents: 1_150, source: 'Taux maison' })).toBe(
      'Bénévolat\u00a0: 12,5 h × 11,50 € (Taux maison)',
    )
  })

  it('prefixes the description for prestations and dons', () => {
    expect(volunteerLabel({ kind: 'prestations', description: 'Salle prêtée par la mairie' })).toBe('Prestations en nature\u00a0: Salle prêtée par la mairie')
    expect(volunteerLabel({ kind: 'dons', description: 'Ordinateurs reçus' })).toBe('Dons en nature\u00a0: Ordinateurs reçus')
  })
})
