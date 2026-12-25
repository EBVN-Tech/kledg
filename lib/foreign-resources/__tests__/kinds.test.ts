/**
 * Mentions of a resource received from abroad (décret n° 2021-1812 art. 4,
 * règlement ANC 2018-06 art. 434-2 and 434-3) and the rules between them.
 */

import { describe, expect, it } from 'vitest'
import { CONTRIBUTOR_KIND_LABELS, ForeignResourceSchema, NATURE_LABELS, PAYMENT_METHOD_LABELS, mentionRefusals, refusedCountryMessage } from '../kinds'

/** A money gift by transfer: valid as it stands. */
const gift = {
  fiscalYearId: 'fy-2026',
  entryId: 'entry-1',
  country: 'CH',
  contributorKind: 'legal_person',
  nature: 'cash_gift',
  channel: 'direct',
  paymentMethod: 'transfer',
  date: '2026-03-10',
  periodEnd: null,
  amount: '1500.00',
}
/** Premises lent free of charge: no entry, no payment method. */
const lending = { ...gift, entryId: null, paymentMethod: null, nature: 'kind_real_estate' }

/** The French messages of a refused value, by field. */
function refusals(input: object): Record<string, string> {
  const parsed = ForeignResourceSchema.safeParse(input)
  return Object.fromEntries((parsed.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]))
}

describe('monetary resource (nature cash_)', () => {
  it('accepts a gift with its entry and its payment method', () => {
    expect(ForeignResourceSchema.safeParse(gift).success).toBe(true)
  })

  it('refuses a missing entry and a missing payment method, in French', () => {
    expect(refusals({ ...gift, entryId: null, paymentMethod: null })).toEqual({
      entryId: "Une ressource en numéraire se rattache à son écriture\u00a0: choisissez l'écriture.",
      paymentMethod: "Indiquez le mode de paiement d'une ressource en numéraire.",
    })
    const { entryId: _entry, paymentMethod: _method, ...bare } = gift
    expect(Object.keys(refusals(bare))).toEqual(['entryId', 'paymentMethod'])
  })
})

describe('resource in kind (nature kind_)', () => {
  it('accepts a missing entry', () => {
    expect(ForeignResourceSchema.safeParse(lending).success).toBe(true)
  })

  it('refuses a payment method', () => {
    expect(refusals({ ...lending, paymentMethod: 'cash' })).toEqual({
      paymentMethod: "Un avantage en nature n'a pas de mode de paiement.",
    })
  })
})

describe('own funds contribution (equity)', () => {
  it('accepts both an entry and a payment method, or neither', () => {
    expect(ForeignResourceSchema.safeParse({ ...gift, nature: 'equity' }).success).toBe(true)
    expect(ForeignResourceSchema.safeParse({ ...gift, nature: 'equity', entryId: null, paymentMethod: null }).success).toBe(true)
  })
})

describe('end of period', () => {
  it('is accepted for a resource in kind, from the day of the resource on', () => {
    expect(ForeignResourceSchema.safeParse({ ...lending, periodEnd: '2026-03-10' }).success).toBe(true)
    expect(ForeignResourceSchema.safeParse({ ...lending, periodEnd: '2027-06-30' }).success).toBe(true)
  })

  it('is refused before the date of the resource', () => {
    expect(refusals({ ...lending, periodEnd: '2026-03-09' })).toEqual({ periodEnd: 'La fin de la période ne peut pas précéder la date de la ressource.' })
  })

  it('is refused for money and own funds', () => {
    const message = 'Seul un avantage en nature a une fin de période.'
    expect(refusals({ ...gift, periodEnd: '2026-04-01' })).toEqual({ periodEnd: message })
    expect(refusals({ ...gift, nature: 'equity', periodEnd: '2026-04-01' })).toEqual({ periodEnd: message })
  })
})

// Décret art. 3: the State of the contributor is a foreign State
describe('French territories', () => {
  const kinds = ['public_body', 'legal_person', 'natural_person'] as const
  const france = "Ce territoire fait partie de la France\u00a0: indiquez l'État étranger du contributeur."
  const republic =
    "Ce territoire relève de la République française\u00a0: une collectivité publique ou une personne morale qui y est établie n'est pas étrangère."

  it('refuses the five overseas departments for every contributor', () => {
    for (const country of ['GP', 'MQ', 'GF', 'RE', 'YT']) {
      for (const contributorKind of kinds) {
        expect(refusals({ ...gift, country, contributorKind }), `${country} ${contributorKind}`).toEqual({ country: france })
      }
    }
  })

  it('refuses the other overseas territories for a public body or a legal person, and accepts a person resident there', () => {
    for (const country of ['PF', 'NC', 'WF', 'PM', 'BL', 'MF', 'TF']) {
      for (const contributorKind of ['public_body', 'legal_person']) {
        expect(refusals({ ...gift, country, contributorKind }), `${country} ${contributorKind}`).toEqual({ country: republic })
      }
      expect(ForeignResourceSchema.safeParse({ ...gift, country, contributorKind: 'natural_person' }).success, country).toBe(true)
    }
  })
})

describe('country, amount, dates and values', () => {
  it('refuses an unknown country code and France, in French', () => {
    expect(refusals({ ...gift, country: 'XX' })).toEqual({ country: 'Pays inconnu\u00a0: indiquez le code ISO à deux lettres.' })
    expect(refusals({ ...gift, country: 'FR' })).toEqual({ country: "La France n'est pas un État étranger\u00a0: indiquez l'État du contributeur." })
  })

  it('accepts amounts above 0 with at most two decimals, as a number or a decimal string', () => {
    for (const amount of [0.01, 1500, '1500', '12.5', '9999999999999.99']) {
      expect(ForeignResourceSchema.safeParse({ ...gift, amount }).success, String(amount)).toBe(true)
    }
  })

  it('refuses zero, negative, three decimals, text and an amount beyond the column', () => {
    const invalid = 'Saisissez un montant supérieur à zéro, avec deux décimales au maximum.'
    for (const amount of [0, -1, '0.00', '', 10.005, '10.005', 'dix']) {
      expect(refusals({ ...gift, amount }), String(amount)).toEqual({ amount: invalid })
    }
    expect(refusals({ ...gift, amount: '10000000000000' }).amount).toBe('Montant trop élevé\u00a0: 9 999 999 999 999,99 € au maximum')
  })

  it('refuses a date that is not a calendar day', () => {
    for (const date of ['2026-02-30', '10/03/2026', '2026-03-10T12:00:00Z']) {
      expect(refusals({ ...gift, date }), date).toEqual({ date: 'Date invalide\u00a0: utilisez le format AAAA-MM-JJ.' })
    }
  })

  it('refuses unknown values of the closed lists', () => {
    expect(refusals({ ...gift, contributorKind: 'state', nature: 'cash_crypto', channel: 'both', paymentMethod: 'barter' })).toEqual({
      contributorKind: 'Personnalité juridique inconnue.',
      nature: 'Nature de la ressource inconnue.',
      channel: 'Indiquez si la ressource est directe ou indirecte.',
      paymentMethod: 'Mode de paiement inconnu.',
    })
  })

  it('labels the values in French, as the statement prints them', () => {
    expect(CONTRIBUTOR_KIND_LABELS.public_body).toBe('État ou autre collectivité publique')
    expect(NATURE_LABELS.cash_sale).toBe("Produit d'une vente de biens ou de services")
    expect(NATURE_LABELS.equity).toBe('Apport en fonds propres avec ou sans droit de reprise')
    expect(Object.keys(NATURE_LABELS)).toHaveLength(14)
    expect(PAYMENT_METHOD_LABELS.cash).toBe('Numéraire')
  })
})

// The form reads these two on a partly filled dialog, where the schema skips its cross-field rules
describe('State refused for a contributor (BOI-IR-CHAMP-10 § 50, Constitution art. 72-3)', () => {
  const FRANCE = "La France n'est pas un État étranger\u00a0: indiquez l'État du contributeur."
  const DEPARTMENT = "Ce territoire fait partie de la France\u00a0: indiquez l'État étranger du contributeur."
  const TERRITORY = "Ce territoire relève de la République française\u00a0: une collectivité publique ou une personne morale qui y est établie n'est pas étrangère."

  it('refuses France and the overseas departments, whoever the contributor is', () => {
    for (const kind of [null, 'public_body', 'legal_person', 'natural_person'] as const) {
      expect(refusedCountryMessage('FR', kind)).toBe(FRANCE)
      expect(refusedCountryMessage('RE', kind)).toBe(DEPARTMENT)
    }
  })

  it('refuses an overseas territory to a public body and a legal person only', () => {
    expect(refusedCountryMessage('PF', 'legal_person')).toBe(TERRITORY)
    expect(refusedCountryMessage('PF', 'public_body')).toBe(TERRITORY)
    expect(refusedCountryMessage('PF', 'natural_person')).toBeNull()
    expect(refusedCountryMessage('PF', null)).toBeNull()
    expect(refusedCountryMessage('CH', 'legal_person')).toBeNull()
  })
})

describe('rules between the mentions of a partly filled resource', () => {
  it('judges the State although the other mentions are missing', () => {
    expect(mentionRefusals({ country: 'PF', contributorKind: 'legal_person' })).toEqual({
      country: "Ce territoire relève de la République française\u00a0: une collectivité publique ou une personne morale qui y est établie n'est pas étrangère.",
    })
  })

  it('asks for the payment method of money and refuses an end before the date', () => {
    expect(mentionRefusals({ nature: 'cash_gift', entryId: 'e1' })).toEqual({ paymentMethod: "Indiquez le mode de paiement d'une ressource en numéraire." })
    expect(mentionRefusals({ nature: 'kind_goods', date: '2026-03-10', periodEnd: '2026-03-09' })).toEqual({
      periodEnd: 'La fin de la période ne peut pas précéder la date de la ressource.',
    })
  })

  it('says nothing while nothing is chosen', () => {
    expect(mentionRefusals({})).toEqual({})
  })
})
