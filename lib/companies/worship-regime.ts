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

export function isWorshipRegime(value: string): value is WorshipRegime {
  return (WORSHIP_REGIMES as readonly string[]).includes(value)
}

export const WORSHIP_REGIME_FIELD = {
  label: 'Régime de culte',
  hint: "D'après les statuts de l'association. Laissez «\u00a0Aucun\u00a0» si elle n'exerce pas de culte.",
  help: "La loi qui s'applique à une association qui exerce un culte. Les deux régimes demandent, dans l'annexe des comptes, un état séparé des ressources reçues de l'étranger. Le régime d'Alsace-Moselle n'est pas géré dans Kledg.",
}

export const WORSHIP_REGIME_NONE_LABEL = 'Aucun'

export const WORSHIP_REGIME_CHOICES: Record<WorshipRegime, { label: string; description: string }> = {
  'law-1905': {
    label: 'Association cultuelle (loi de 1905)',
    description: "L'exercice d'un culte est son seul objet.",
  },
  'law-1907': {
    label: 'Association loi 1901 qui exerce aussi un culte (loi de 1907)',
    description: "Le culte est une de ses activités, à côté d'autres.",
  },
}

/** ANC 2018-06 art. 531-1 and 531-2: the separate presentation of the 1907 regime, not built yet. */
export const WORSHIP_1907_NOTE =
  'Le règlement ANC 2018-06 (art. 531-2) demande de présenter à part les activités cultuelles dans les comptes. Kledg ne le fait pas encore\u00a0: préparez cette présentation en dehors de Kledg.'

export const WORSHIP_REGIME_INVALID_MESSAGE = 'Régime de culte inconnu.'

export const WORSHIP_REGIME_ONLY_ASSOCIATION_MESSAGE = 'Le régime de culte ne concerne que les associations.'

/**
 * Whether the obligations of an association that exercises a worship apply,
 * starting with the separate statement of the resources received from abroad
 * (loi du 9 décembre 1905 art. 21, loi du 2 janvier 1907 art. 4 and 4-1,
 * règlement ANC 2018-06 art. 434-1). The only place that decides it.
 */
export function keepsForeignResources(company: { legalType: string | null; worshipRegime: string | null }): boolean {
  return company.legalType === 'ASSOCIATION' && company.worshipRegime !== null
}
