/**
 * Body of PUT /api/expense-reports/volunteer-mileage-rates: what the API
 * refuses before it touches the database, with the French messages the
 * settings form shows too (same constants, volunteer-mileage-rate-rules.ts).
 */

import { describe, expect, it, vi } from 'vitest'

// The schema lives next to the service: keep its database and audit imports out of this pure test
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/audit', () => ({ writeAuditLog: vi.fn() }))

import { ValidationError } from '@/lib/accounting/errors'
import { parseInput } from '@/lib/api/zod-fields'
import { VolunteerRateBodySchema } from '../volunteer-mileage-rates.service'

const THIS_YEAR = new Date().getFullYear()
const valid = { year: THIS_YEAR, vehicleClass: 'CAR', rate: 0.335, source: 'décision du bureau du 12/01/2026' }

function refusal(over: Record<string, unknown>): string {
  try {
    parseInput(VolunteerRateBodySchema, { ...valid, ...over })
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError)
    return (error as Error).message
  }
  throw new Error('the body was accepted')
}

describe('VolunteerRateBodySchema', () => {
  it('accepts a rate of 0.335 for a car with its source', () => {
    expect(parseInput(VolunteerRateBodySchema, valid)).toEqual({ ...valid })
  })

  it('accepts the two-wheeler class and trims the source', () => {
    expect(parseInput(VolunteerRateBodySchema, { ...valid, vehicleClass: 'TWO_WHEELER', source: '  AG du 20/03/2025  ' })).toMatchObject({ vehicleClass: 'TWO_WHEELER', source: 'AG du 20/03/2025' })
  })

  it('refuses a rate of 0 or below', () => {
    expect(refusal({ rate: 0 })).toContain('rate: Le taux doit être supérieur à 0.')
    expect(refusal({ rate: -0.1 })).toContain('Le taux doit être supérieur à 0.')
  })

  it('refuses more than 3 decimals', () => {
    expect(refusal({ rate: 0.3355 })).toContain('Le taux ne peut pas avoir plus de 3 décimales.')
    expect(refusal({ rate: 1e-10 })).toContain('Le taux ne peut pas avoir plus de 3 décimales.')
  })

  it('refuses a rate that is not a number, or above the cap', () => {
    expect(refusal({ rate: '0,335' })).toContain('Saisissez un taux en euros, par exemple 0,335.')
    expect(refusal({ rate: 335 })).toContain('Le taux ne peut pas dépasser 10,00 € par km.')
  })

  it('refuses a missing or blank source and one over 255 characters', () => {
    expect(refusal({ source: undefined })).toContain('Indiquez la source de ce taux.')
    expect(refusal({ source: '   ' })).toContain('Indiquez la source de ce taux.')
    expect(refusal({ source: 'a'.repeat(256) })).toContain('La source ne peut pas dépasser 255 caractères.')
    expect(parseInput(VolunteerRateBodySchema, { ...valid, source: 'a'.repeat(255) }).source).toHaveLength(255)
  })

  it('refuses a class other than CAR or TWO_WHEELER', () => {
    expect(refusal({ vehicleClass: 'MOTORCYCLE' })).toContain('Choisissez le type de véhicule')
    expect(refusal({ vehicleClass: undefined })).toContain('Choisissez le type de véhicule')
  })

  it('refuses a year outside 2000 to next year', () => {
    expect(refusal({ year: 1999 })).toBe(`year: Saisissez une année entre 2000 et ${THIS_YEAR + 1}.`)
    expect(refusal({ year: THIS_YEAR + 2 })).toContain('Saisissez une année entre 2000')
    expect(refusal({ year: '2026' })).toContain('Saisissez une année à quatre chiffres, par exemple 2026.')
  })
})
