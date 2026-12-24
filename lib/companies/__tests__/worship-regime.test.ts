/**
 * Which companies keep the separate statement of the resources received from
 * abroad (lib/companies/worship-regime.ts): an association cultuelle (loi du
 * 9 décembre 1905, art. 21) and a loi 1901 association that also exercises a
 * worship (loi du 2 janvier 1907, art. 4 and 4-1), règlement ANC 2018-06
 * art. 434-1 (added by règlement ANC 2022-04).
 */

import { describe, expect, it } from 'vitest'
import {
  WORSHIP_1907_NOTE,
  WORSHIP_REGIME_CHOICES,
  WORSHIP_REGIME_FIELD,
  WORSHIP_REGIME_INVALID_MESSAGE,
  WORSHIP_REGIME_NONE_LABEL,
  WORSHIP_REGIME_ONLY_ASSOCIATION_MESSAGE,
  keepsForeignResources,
} from '../worship-regime'

describe('keepsForeignResources', () => {
  it.each(['law-1905', 'law-1907'])('holds for an association under the regime %s', (worshipRegime) => {
    expect(keepsForeignResources({ legalType: 'ASSOCIATION', worshipRegime })).toBe(true)
  })

  it.each([
    ['an association without a regime', 'ASSOCIATION', null],
    ['a company, whatever it stores', 'SAS', 'law-1905'],
    ['a company without a regime', 'SARL', null],
    ['a company without a legal type', null, 'law-1907'],
  ])('does not hold for %s', (_case, legalType, worshipRegime) => {
    expect(keepsForeignResources({ legalType, worshipRegime })).toBe(false)
  })
})

describe('French copy of the worship regime', () => {
  it('words the field, its hint and its help', () => {
    expect(WORSHIP_REGIME_FIELD).toEqual({
      label: 'Régime de culte',
      hint: "D'après les statuts de l'association. Laissez «\u00a0Aucun\u00a0» si elle n'exerce pas de culte.",
      help: "La loi qui s'applique à une association qui exerce un culte. Les deux régimes demandent, dans l'annexe des comptes, un état séparé des ressources reçues de l'étranger. Le régime d'Alsace-Moselle n'est pas géré dans Kledg.",
    })
  })

  it('words the three choices and their descriptions', () => {
    expect(WORSHIP_REGIME_NONE_LABEL).toBe('Aucun')
    expect(WORSHIP_REGIME_CHOICES).toEqual({
      'law-1905': { label: 'Association cultuelle (loi de 1905)', description: "L'exercice d'un culte est son seul objet." },
      'law-1907': {
        label: 'Association loi 1901 qui exerce aussi un culte (loi de 1907)',
        description: "Le culte est une de ses activités, à côté d'autres.",
      },
    })
  })

  it('says for 1907 what the regulation asks and what Kledg does not do (ANC 2018-06 art. 531-2)', () => {
    expect(WORSHIP_1907_NOTE).toBe(
      'Le règlement ANC 2018-06 (art. 531-2) demande de présenter à part les activités cultuelles dans les comptes. Kledg ne le fait pas encore\u00a0: préparez cette présentation en dehors de Kledg.',
    )
  })

  it('words the two API refusals', () => {
    expect(WORSHIP_REGIME_INVALID_MESSAGE).toBe('Régime de culte inconnu.')
    expect(WORSHIP_REGIME_ONLY_ASSOCIATION_MESSAGE).toBe('Le régime de culte ne concerne que les associations.')
  })
})
