/** Words of the entity: "association", "excédent", "déficit" for an association, the company words otherwise. */

import { describe, expect, it } from 'vitest'
import { termsOf } from '../vocabulary'

describe('termsOf', () => {
  it('speaks of an association, a surplus and a deficit for an association', () => {
    expect(termsOf('ASSOCIATION')).toEqual({ entity: 'association', entityLabel: 'Association', profit: 'Excédent', loss: 'Déficit' })
  })

  it('keeps the company words for every other value, a missing legal type included', () => {
    const company = { entity: 'société', entityLabel: 'Société', profit: 'Bénéfice', loss: 'Perte' }
    for (const value of ['SAS', 'SASU', 'EI', 'SCI', null, undefined, '', 'unknown']) {
      expect(termsOf(value), String(value)).toEqual(company)
    }
  })
})
