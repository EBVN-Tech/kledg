/**
 * What Kledg proposes for each fund at the closing, on plain values, no
 * database (ANC 2018-06, recueil du secteur non lucratif).
 *
 * - art. 132-1: the part of the resources a funder dedicated to a project and
 *   the association has not used at the closing is carried to a fund (19x)
 *   by the debit of 689x: a report;
 * - art. 132-2 and its IR3: the amount is the unconsumed part of the year, or
 *   of the part of a multi-year convention attached to the year, hence a
 *   proposal the treasurer corrects, never an automatic entry. The resources
 *   concerned are the subventions d'exploitation (74), the contributions
 *   financières of other bodies (755) and the ressources liées à la
 *   générosité du public (754, dons manuels 75411 included);
 * - art. 132-3: the fund is released to 789x as the project is carried out,
 *   in the year the charges exceed the resources: a utilisation;
 * - art. 320-2: the accounts (natures.ts).
 *
 * With R the analytic result of the tag for the year (tagged class 7 minus
 * tagged class 6) and A the fund at the opening: R > 0 proposes a report of
 * R, R < 0 a utilisation of min(-R, A). One entry carries one nature, so a
 * tag whose resources (report) or fund (utilisation) span several natures
 * gets no proposal.
 */

import { formatCentsFr } from '@/lib/utils/money'
import type { TaggedSum } from './compute'
import { FUND_NATURES, type FundNature } from './natures'

export type ClosureKind = 'report' | 'utilisation'

export interface ClosureInput {
  /** Tagged class 7 minus tagged class 6 of the year, in cents. */
  resultCents: number
  /** Tagged 74, 755 and 754 of the year, credit minus debit, by nature. */
  resourcesCents: Record<FundNature, number>
  /** The fund at the opening of the year, by nature. */
  openingCents: Record<FundNature, number>
  /** Whether the tag holds any class 6 or 7 line in the year. */
  hasTaggedLines: boolean
}

export type ClosureProposal =
  | { kind: ClosureKind; nature: FundNature; amountCents: number; maxCents: number }
  /** `reason` is null when there is nothing to say (no tagged line). */
  | { kind: 'none'; reason: string | null }

export const SEVERAL_NATURES_REASON = "Ressources de natures différentes\u00a0: créez une étiquette par financement ou passez l'écriture à la main"
export const NO_RESOURCE_REASON =
  "Aucune ressource affectée (74, 755 ou 754) étiquetée sur ce projet\u00a0: étiquetez la subvention ou le don, ou passez l'écriture à la main"
export const NO_FUND_REASON = "Rien à proposer\u00a0: les charges dépassent les ressources et il n'y a aucun fonds à utiliser."
export const ZERO_RESULT_REASON = 'Rien à proposer\u00a0: les ressources et les charges du projet sont égales.'
export const AMOUNT_REQUIRED_MESSAGE = 'Saisissez un montant supérieur à zéro.'

const emptyByNature = (): Record<FundNature, number> => ({ '194': 0, '195': 0, '196': 0 })

/** Tagged resources of the year by nature (credit minus debit), from the tagged sums of the tag. */
export function taggedResourcesByNature(rows: TaggedSum[]): Record<FundNature, number> {
  const resources = emptyByNature()
  for (const row of rows) {
    const nature = FUND_NATURES.find((n) => row.code.startsWith(n.resourceAccount))
    if (nature) resources[nature.fundAccount] -= row.cents
  }
  return resources
}

/** The natures of `amounts` that hold something positive. */
const positiveNatures = (amounts: Record<FundNature, number>): FundNature[] => FUND_NATURES.map((n) => n.fundAccount).filter((n) => amounts[n] > 0)

/**
 * The nature an entry of `kind` is booked on, with the most it may carry: the
 * tagged resources of the year for a report, the fund at the opening for a
 * utilisation. `reason` when the tag has none, or several natures.
 */
export function closureTarget(kind: ClosureKind, input: ClosureInput): { nature: FundNature; maxCents: number } | { reason: string } {
  const amounts = kind === 'report' ? input.resourcesCents : input.openingCents
  const natures = positiveNatures(amounts)
  if (natures.length === 0) return { reason: kind === 'report' ? NO_RESOURCE_REASON : NO_FUND_REASON }
  if (natures.length > 1) return { reason: SEVERAL_NATURES_REASON }
  return { nature: natures[0], maxCents: amounts[natures[0]] }
}

function propose(kind: ClosureKind, input: ClosureInput): ClosureProposal {
  const target = closureTarget(kind, input)
  if ('reason' in target) return { kind: 'none', reason: target.reason }
  const wanted = kind === 'report' ? input.resultCents : -input.resultCents
  return { kind, ...target, amountCents: Math.min(wanted, target.maxCents) }
}

export function proposeClosureEntry(input: ClosureInput): ClosureProposal {
  if (input.resultCents > 0) return propose('report', input)
  if (input.resultCents < 0) return propose('utilisation', input)
  return { kind: 'none', reason: input.hasTaggedLines ? ZERO_RESULT_REASON : null }
}

/** The message of a refused amount, null when `amountCents` can be booked (the same text in the dialog and in the API). */
export function checkClosureAmount(kind: ClosureKind, amountCents: number, maxCents: number): string | null {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return AMOUNT_REQUIRED_MESSAGE
  if (amountCents <= maxCents) return null
  return kind === 'report'
    ? `Le report ne peut pas dépasser les ressources étiquetées de l'exercice (${formatCentsFr(maxCents)}).`
    : `L'utilisation ne peut pas dépasser le fonds disponible à l'ouverture (${formatCentsFr(maxCents)}).`
}
