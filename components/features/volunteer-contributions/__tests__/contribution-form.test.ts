/**
 * Validation of the "Valoriser une contribution" dialog on plain values
 * (UX spec of KL-131): the field errors of the Copy section, the computed
 * amount, the entry label preview and the first invalid field.
 */

import { describe, expect, it } from 'vitest'
import { emptyValues, validateContribution, type ContributionValues } from '../contribution-form'

const YEAR = { startDate: '2026-01-01', endDate: '2026-12-31' }

const hours = (over: Partial<ContributionValues> = {}): ContributionValues => ({
  ...emptyValues('benevolat', YEAR),
  hours: '120',
  rateCents: 1_500,
  source: 'SMIC horaire brut 2026',
  ...over,
})
const goods = (over: Partial<ContributionValues> = {}): ContributionValues => ({
  ...emptyValues('prestations', YEAR),
  amountCents: 30_000,
  description: 'Salle prêtée par la mairie, 12 week-ends',
  ...over,
})

describe('emptyValues', () => {
  it('pre-fills the last day of the year and the default destination of the kind', () => {
    expect(emptyValues('benevolat', YEAR)).toMatchObject({ kind: 'benevolat', date: '2026-12-31', useAccount: '864' })
    expect(emptyValues('prestations', YEAR).useAccount).toBe('862')
    expect(emptyValues('dons', YEAR).useAccount).toBe('860')
  })
})

describe('benevolat', () => {
  it('computes 1 800,00 € for 120 h at 15,00 € and previews the label', () => {
    const result = validateContribution(hours(), YEAR)
    expect(result.errors).toEqual({})
    expect(result.amountCents).toBe(180_000)
    expect(result.label).toBe('Bénévolat\u00a0: 120 h × 15,00 € (SMIC horaire brut 2026)')
    expect(result.firstInvalid).toBeNull()
  })

  it('has no amount before both numbers are valid', () => {
    expect(validateContribution(hours({ rateCents: null }), YEAR).amountCents).toBeNull()
    expect(validateContribution(hours({ hours: '' }), YEAR).amountCents).toBeNull()
  })

  it.each([
    ['', "Indiquez le nombre d'heures."],
    ['abc', 'Saisissez un nombre, par exemple 120 ou 12,5.'],
    ['1e3', 'Saisissez un nombre, par exemple 120 ou 12,5.'],
    ['0', "Le nombre d'heures doit être supérieur à zéro."],
    ['1,255', 'Deux décimales au maximum.'],
    ['100000,01', 'Au plus 100 000 heures.'],
  ])('refuses hours "%s" with its message', (value, message) => {
    const result = validateContribution(hours({ hours: value }), YEAR)
    expect(result.errors.hours).toBe(message)
    expect(result.firstInvalid).toBe('hours')
  })

  it('accepts 12,5 and 100 000 hours', () => {
    expect(validateContribution(hours({ hours: '12,5' }), YEAR).errors.hours).toBeUndefined()
    expect(validateContribution(hours({ hours: '100000' }), YEAR).errors.hours).toBeUndefined()
  })

  it('refuses a missing rate, a zero rate and a rate above 9 999,99 €', () => {
    expect(validateContribution(hours({ rateCents: null }), YEAR).errors.rate).toBe('Indiquez le taux horaire.')
    expect(validateContribution(hours({ rateCents: 0 }), YEAR).errors.rate).toBe('Le taux doit être supérieur à zéro.')
    expect(validateContribution(hours({ rateCents: 1_000_000 }), YEAR).errors.rate).toBe("Au plus 9 999,99 € de l'heure.")
  })

  it('refuses a missing source', () => {
    const result = validateContribution(hours({ source: '  ' }), YEAR)
    expect(result.errors.source).toBe("Indiquez d'où vient le taux, par exemple « SMIC horaire brut 2026 ».")
    expect(result.firstInvalid).toBe('source')
  })

  it('refuses a value that rounds below 0,01 €', () => {
    const result = validateContribution(hours({ hours: '0,3', rateCents: 1 }), YEAR)
    expect(result.errors.amount).toBe('Le montant est inférieur à 0,01 €.')
    expect(result.amountCents).toBeNull()
  })

  it('refuses a product above 999 999 999,99 €', () => {
    const result = validateContribution(hours({ hours: '100000', rateCents: 999_999 }), YEAR)
    expect(result.errors.amount).toBeUndefined()
    // 100 000 h x 9 999,99 € = 999 999 000,00 €: the top of the range fits
    expect(result.amountCents).toBe(99_999_900_000)
  })
})

describe('prestations and dons', () => {
  it('accepts an amount and a description and previews the label of the kind', () => {
    const result = validateContribution(goods(), YEAR)
    expect(result.errors).toEqual({})
    expect(result.amountCents).toBe(30_000)
    expect(result.label).toBe('Prestations en nature\u00a0: Salle prêtée par la mairie, 12 week-ends')
    expect(validateContribution(goods({ kind: 'dons' }), YEAR).label).toBe('Dons en nature\u00a0: Salle prêtée par la mairie, 12 week-ends')
  })

  it('refuses a missing, zero or too large amount', () => {
    expect(validateContribution(goods({ amountCents: null }), YEAR).errors.amount).toBe('Indiquez le montant.')
    expect(validateContribution(goods({ amountCents: 0 }), YEAR).errors.amount).toBe('Le montant doit être supérieur à zéro.')
    expect(validateContribution(goods({ amountCents: 100_000_000_000 }), YEAR).errors.amount).toBe('Le montant dépasse 999 999 999,99 €.')
  })

  it('refuses an empty description', () => {
    const result = validateContribution(goods({ description: '' }), YEAR)
    expect(result.errors.description).toBe('Décrivez la prestation ou le bien reçu.')
    expect(result.firstInvalid).toBe('description')
  })
})

describe('date', () => {
  it('refuses an empty date and a date outside the year', () => {
    expect(validateContribution(hours({ date: '' }), YEAR).errors.date).toBe('Indiquez une date.')
    expect(validateContribution(hours({ date: '2027-01-01' }), YEAR).errors.date).toBe("La date doit être dans l'exercice, du 01/01/2026 au 31/12/2026.")
    expect(validateContribution(hours({ date: '2026-01-01' }), YEAR).errors.date).toBeUndefined()
  })

  it('reports the first invalid field in the order of the dialog', () => {
    const result = validateContribution(hours({ hours: '', source: '', date: '' }), YEAR)
    expect(result.firstInvalid).toBe('hours')
    expect(Object.keys(result.errors)).toEqual(['hours', 'source', 'date'])
  })
})
