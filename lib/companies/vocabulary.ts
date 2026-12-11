/**
 * Words that depend on the kind of entity: an association speaks of its
 * "excédent" and "déficit", a company of its "bénéfice" and "perte".
 *
 * Pure module (no imports): the single source of this vocabulary, applied
 * screen by screen, never as a global replacement.
 */

export interface Terms {
  /** The entity, lower case ("société", "association"). */
  entity: string
  /** The entity, capitalized ("Société", "Association"). */
  entityLabel: string
  /** Positive result, capitalized ("Bénéfice", "Excédent"). */
  profit: string
  /** Negative result, capitalized ("Perte", "Déficit"). */
  loss: string
}

const COMPANY_TERMS: Terms = { entity: 'société', entityLabel: 'Société', profit: 'Bénéfice', loss: 'Perte' }
const ASSOCIATION_TERMS: Terms = { entity: 'association', entityLabel: 'Association', profit: 'Excédent', loss: 'Déficit' }

/** The words for a legal type; a missing or other legal type gets the company words. */
export function termsOf(legalType: string | null | undefined): Terms {
  return legalType === 'ASSOCIATION' ? ASSOCIATION_TERMS : COMPANY_TERMS
}
