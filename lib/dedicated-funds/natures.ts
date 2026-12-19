/**
 * The three natures of dedicated funds and their accounts (ANC 2018-06).
 *
 * - art. 132-1: the part of the resources a funder dedicates to a defined
 *   project and the association has not used at the closing goes to a fund
 *   (19x) against 689x; the fund is released to 789x as the project is carried
 *   out (art. 132-3);
 * - art. 132-2: the resources concerned are the subventions d'exploitation,
 *   the contributions financières of other bodies and the ressources liées à
 *   la générosité du public (dons manuels included);
 * - art. 320-2: accounts 194 to 196 (the funds), 6894 to 6896 (the reports)
 *   and 7894 to 7896 (the utilisations), after the resource accounts 74, 755
 *   and 754.
 */

export type FundNature = '194' | '195' | '196'

export interface FundNatureInfo {
  /** The fund account (balance sheet, credit). */
  fundAccount: FundNature
  /** Report in fund: debit of 689x, credit of 19x. */
  reportAccount: string
  /** Utilisation of the fund: debit of 19x, credit of 789x. */
  utilisationAccount: string
  /** The resource the fund is carved out of. */
  resourceAccount: string
  /** Wording of the account without its "Fonds dédiés sur" prefix (anc-2018-06-overrides.ts). */
  label: string
}

export const FUND_NATURES: readonly FundNatureInfo[] = [
  { fundAccount: '194', reportAccount: '6894', utilisationAccount: '7894', resourceAccount: '74', label: "Subventions d'exploitation" },
  { fundAccount: '195', reportAccount: '6895', utilisationAccount: '7895', resourceAccount: '755', label: "Contributions financières d'autres organismes" },
  { fundAccount: '196', reportAccount: '6896', utilisationAccount: '7896', resourceAccount: '754', label: 'Ressources liées à la générosité du public' },
]

export function natureInfo(nature: FundNature): FundNatureInfo {
  return FUND_NATURES.find((n) => n.fundAccount === nature)!
}

/** The account number (a sub-account included) starts with the prefix of a report or utilisation account: which nature, which side. */
export function classifyFundAccount(code: string): { nature: FundNature; kind: 'report' | 'utilisation' } | null {
  for (const n of FUND_NATURES) {
    if (code.startsWith(n.reportAccount)) return { nature: n.fundAccount, kind: 'report' }
    if (code.startsWith(n.utilisationAccount)) return { nature: n.fundAccount, kind: 'utilisation' }
  }
  return null
}
