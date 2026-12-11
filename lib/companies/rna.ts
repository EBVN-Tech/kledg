/**
 * RNA number (Répertoire national des associations): "W" followed by nine
 * digits. Optional, and only an association has one.
 *
 * Pure module (no imports): shared by the creation and update schemas and
 * by the forms.
 */

export const RNA_PATTERN = /^W\d{9}$/

export const RNA_FORMAT_MESSAGE = 'Le numéro RNA commence par W suivi de 9 chiffres.'

export const RNA_ONLY_ASSOCIATION_MESSAGE = 'Le numéro RNA ne concerne que les associations.'

/** Canonical form: no spaces, upper case ("w123 456 789" becomes "W123456789"). Not validated. */
export function normalizeRna(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase()
}
