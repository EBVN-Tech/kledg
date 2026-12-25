/**
 * Countries of a resource received from abroad: the 249 codes of ISO 3166-1
 * alpha-2 with their French names. France is a code but never a foreign State
 * (décret n° 2021-1812 art. 3: the statement groups by foreign State).
 */

import { describe, expect, it } from 'vitest'
import { COUNTRY_CODES, countryName, isCountryCode } from '../countries'

describe('foreign resource countries (ISO 3166-1 alpha-2)', () => {
  it('knows the 249 assigned codes, each once', () => {
    expect(COUNTRY_CODES).toHaveLength(249)
    expect(new Set(COUNTRY_CODES).size).toBe(249)
  })

  it('accepts assigned codes and refuses unassigned, lowercase and three letter codes', () => {
    for (const code of ['CH', 'US', 'DE', 'CI', 'AX', 'FR']) expect(isCountryCode(code), code).toBe(true)
    for (const code of ['XX', 'ZZ', 'EU', 'XK', 'ch', 'CHE', '']) expect(isCountryCode(code), code).toBe(false)
  })

  it('names the countries in French', () => {
    expect(['CH', 'US', 'DE', 'GB', 'MA'].map(countryName)).toEqual(['Suisse', 'États-Unis', 'Allemagne', 'Royaume-Uni', 'Maroc'])
  })

  it('has a French name for every code', () => {
    expect(COUNTRY_CODES.filter((code) => countryName(code) === code)).toEqual([])
  })
})
