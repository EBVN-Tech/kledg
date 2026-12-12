/**
 * Words of an association's fiscal year closing (règlement ANC 2018-06, art.
 * 131-3: "excédent" and "déficit", never "bénéfice" and "perte"). The closing
 * service still labels accounts 120 and 129 with the PCG words, so the screen
 * words the result from its sign. Amounts shown to the user carry no sign:
 * the word does. Pure: no React.
 */

import { termsOf } from '@/lib/companies/vocabulary'

const NBSP = ' '
const terms = termsOf('ASSOCIATION')

/** "Excédent de l'exercice", "Déficit de l'exercice", "Excédent ou déficit de l'exercice" at zero. */
export function closingResultHeading(amount: number): string {
  if (amount > 0) return `${terms.profit} de l'exercice`
  if (amount < 0) return `${terms.loss} de l'exercice`
  return `${terms.profit} ou ${terms.loss.toLowerCase()} de l'exercice`
}

/** Label of the result account (120 or 129) in the closing simulation. */
export function closingResultAccountLabel(amount: number): string {
  if (amount > 0) return `Résultat de l'exercice - ${terms.profit.toLowerCase()}`
  if (amount < 0) return `Résultat de l'exercice - ${terms.loss.toLowerCase()}`
  return "Résultat de l'exercice"
}

/** Toast after the closing; `formattedAmount` is the amount without sign ("1 200,00 €"). */
export function closedToastMessage(amount: number, formattedAmount: string): string {
  if (amount > 0) return `Exercice clôturé${NBSP}: ${terms.profit.toLowerCase()} de ${formattedAmount}`
  if (amount < 0) return `Exercice clôturé${NBSP}: ${terms.loss.toLowerCase()} de ${formattedAmount}`
  return `Exercice clôturé${NBSP}: ${terms.profit.toLowerCase()} ou ${terms.loss.toLowerCase()} nul`
}
