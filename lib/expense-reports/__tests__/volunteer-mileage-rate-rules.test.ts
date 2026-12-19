/**
 * Rules shared by the API and the settings form for the volunteer mileage
 * rates: the rate in thousandths of a euro (no floats), its bounds, the
 * source and the year, and the French messages both sides show. No official
 * volunteer scale exists since loi 2022-1157 du 16 août 2022, art. 21: the
 * association sets its own rates, Kledg proposes none.
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_VOLUNTEER_RATE_MILLI,
  RATE_MESSAGES,
  SOURCE_MAX_LENGTH,
  formatRate,
  maxRateYear,
  missingRateMessage,
  volunteerClassOf,
  parseRateText,
  rateMilliOf,
  sourceError,
  yearError,
} from '../volunteer-mileage-rate-rules'

const NOW = new Date('2026-12-19T10:00:00Z')

describe('rateMilliOf (the rate sent to the API)', () => {
  it('reads 0.335 as 335 thousandths, whatever the floating point noise', () => {
    expect(rateMilliOf(0.335)).toEqual({ ok: true, rateMilli: 335 })
    expect(rateMilliOf(0.29)).toEqual({ ok: true, rateMilli: 290 })
    expect(rateMilliOf(1.005)).toEqual({ ok: true, rateMilli: 1005 })
  })

  it('refuses 0 and below, with the French message', () => {
    expect(rateMilliOf(0)).toEqual({ ok: false, error: 'Le taux doit être supérieur à 0.' })
    expect(rateMilliOf(-0.3)).toEqual({ ok: false, error: RATE_MESSAGES.notPositive })
  })

  it('refuses more than 3 decimals', () => {
    expect(rateMilliOf(0.3355)).toEqual({ ok: false, error: 'Le taux ne peut pas avoir plus de 3 décimales.' })
  })

  it('refuses a rate that rounds to 0, never stores it as 0 (the database refuses a rate of 0)', () => {
    expect(rateMilliOf(1e-10)).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
    expect(rateMilliOf(0.0004)).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
    expect(rateMilliOf(0.0000009)).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
  })

  it('refuses a fourth decimal however small, never rounds it away', () => {
    expect(rateMilliOf(0.3350000001)).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
    expect(rateMilliOf(0.0010000001)).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
  })

  it('refuses anything that is not a finite number', () => {
    expect(rateMilliOf(Number.NaN)).toEqual({ ok: false, error: 'Saisissez un taux en euros, par exemple 0,335.' })
    expect(rateMilliOf(Number.POSITIVE_INFINITY)).toEqual({ ok: false, error: RATE_MESSAGES.notNumber })
  })

  it('refuses a rate above the cap (335 typed for 0,335) and keeps the cap itself', () => {
    expect(MAX_VOLUNTEER_RATE_MILLI).toBe(10_000)
    expect(rateMilliOf(335)).toEqual({ ok: false, error: 'Le taux ne peut pas dépasser 10,00 € par km.' })
    expect(rateMilliOf(10)).toEqual({ ok: true, rateMilli: 10_000 })
  })
})

describe('parseRateText (the rate typed in the form)', () => {
  it.each([
    ['0,335', 335],
    ['0.335', 335],
    [' 0,5 ', 500],
    ['.5', 500],
    ['1', 1000],
  ])('reads %j as %i thousandths', (text, rateMilli) => {
    expect(parseRateText(text)).toEqual({ ok: true, rateMilli })
  })

  it.each(['', 'abc', '0,3,5', '1e-3', '0,33 €'])('refuses %j as not a number', (text) => {
    expect(parseRateText(text)).toEqual({ ok: false, error: RATE_MESSAGES.notNumber })
  })

  it('tells 0, negative and 4 decimals apart', () => {
    expect(parseRateText('0')).toEqual({ ok: false, error: RATE_MESSAGES.notPositive })
    expect(parseRateText('-0,5')).toEqual({ ok: false, error: RATE_MESSAGES.notPositive })
    expect(parseRateText('0,3355')).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
    expect(parseRateText('335')).toEqual({ ok: false, error: RATE_MESSAGES.tooHigh })
    expect(parseRateText('0,0000000001')).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
    expect(parseRateText('0,3350000001')).toEqual({ ok: false, error: RATE_MESSAGES.decimals })
  })
})

describe('formatRate (the rate shown)', () => {
  it('shows 2 to 3 decimals with the French comma, never rounded', () => {
    expect(formatRate(335)).toBe('0,335')
    expect(formatRate(500)).toBe('0,50')
    expect(formatRate(320)).toBe('0,32')
    expect(formatRate(1005)).toBe('1,005')
    expect(formatRate(10_000)).toBe('10,00')
  })
})

describe('source and year', () => {
  it('refuses a blank source and one over 255 characters, after trimming', () => {
    expect(SOURCE_MAX_LENGTH).toBe(255)
    expect(sourceError('')).toBe('Indiquez la source de ce taux.')
    expect(sourceError('   ')).toBe(RATE_MESSAGES.sourceMissing)
    expect(sourceError('a'.repeat(256))).toBe('La source ne peut pas dépasser 255 caractères.')
    expect(sourceError(`${'a'.repeat(255)}   `)).toBeNull()
    expect(sourceError('décision du bureau du 12/01/2026')).toBeNull()
  })

  it('accepts 2000 to next year, and says so otherwise', () => {
    expect(maxRateYear(NOW)).toBe(2027)
    expect(yearError(2026, NOW)).toBeNull()
    expect(yearError(2000, NOW)).toBeNull()
    expect(yearError(2027, NOW)).toBeNull()
    expect(yearError(1999, NOW)).toBe('Saisissez une année entre 2000 et 2027.')
    expect(yearError(2028, NOW)).toBe(RATE_MESSAGES.yearRange(2027))
    expect(yearError(2026.5, NOW)).toBe('Saisissez une année à quatre chiffres, par exemple 2026.')
    expect(yearError('2026', NOW)).toBe(RATE_MESSAGES.year)
  })
})

describe('missingRateMessage (the refusal shared by the editor and the server)', () => {
  it('names the year and the vehicle and points to the expense settings', () => {
    expect(missingRateMessage(2026, 'CAR')).toBe('Aucun taux au km des bénévoles n’est saisi pour 2026 (voiture). Ajoutez-le dans les réglages des notes de frais, carte « Barème des bénévoles ».')
    expect(missingRateMessage(2025, 'TWO_WHEELER')).toContain('pour 2025 (deux-roues)')
  })
})

describe('volunteerClassOf', () => {
  it('maps a car to CAR, and a motorcycle or a moped to TWO_WHEELER', () => {
    expect(volunteerClassOf('CAR')).toBe('CAR')
    expect(volunteerClassOf('MOTORCYCLE')).toBe('TWO_WHEELER')
    expect(volunteerClassOf('MOPED')).toBe('TWO_WHEELER')
    expect(volunteerClassOf(null)).toBe('CAR')
  })
})
