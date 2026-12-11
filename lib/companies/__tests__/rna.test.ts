/**
 * RNA number (Répertoire national des associations): "W" followed by nine
 * digits, optional, kept without spaces in upper case.
 */

import { describe, expect, it } from 'vitest'
import { RNA_FORMAT_MESSAGE, RNA_PATTERN, normalizeRna } from '../rna'

describe('normalizeRna', () => {
  it('removes spaces and upper-cases the number', () => {
    expect(normalizeRna('W123456789')).toBe('W123456789')
    expect(normalizeRna('w123 456 789')).toBe('W123456789')
    expect(normalizeRna('  W123456789  ')).toBe('W123456789')
  })

  it('leaves an invalid number invalid so the pattern can refuse it', () => {
    expect(RNA_PATTERN.test(normalizeRna('W12345678'))).toBe(false)
    expect(RNA_PATTERN.test(normalizeRna('123456789'))).toBe(false)
    expect(RNA_PATTERN.test(normalizeRna('X123456789'))).toBe(false)
    expect(RNA_PATTERN.test(normalizeRna('W1234567890'))).toBe(false)
  })

  it('states the expected format', () => {
    expect(RNA_FORMAT_MESSAGE).toBe('Le numéro RNA commence par W suivi de 9 chiffres.')
  })
})
