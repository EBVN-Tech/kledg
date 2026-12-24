/**
 * Law under which an association exercises a worship (Company.worshipRegime):
 * - 'law-1905': association cultuelle, loi du 9 décembre 1905;
 * - 'law-1907': loi 1901 association that also exercises a worship, loi du
 *   2 janvier 1907;
 * - null: none, the default.
 *
 * Pure module (no imports): shared by the update schema and by the form.
 */

export const WORSHIP_REGIMES = ['law-1905', 'law-1907'] as const

export type WorshipRegime = (typeof WORSHIP_REGIMES)[number]

export const WORSHIP_REGIME_INVALID_MESSAGE = "Régime d'exercice du culte inconnu."

export const WORSHIP_REGIME_ONLY_ASSOCIATION_MESSAGE = "Le régime d'exercice du culte ne concerne que les associations."

/**
 * Whether the obligations of an association that exercises a worship apply,
 * starting with the separate statement of the resources received from abroad
 * (loi du 9 décembre 1905 art. 21, loi du 2 janvier 1907 art. 4 and 4-1,
 * règlement ANC 2018-06 art. 434-1). The only place that decides it.
 */
export function keepsForeignResources(company: { legalType: string | null; worshipRegime: string | null }): boolean {
  return company.legalType === 'ASSOCIATION' && company.worshipRegime !== null
}
