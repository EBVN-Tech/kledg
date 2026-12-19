/**
 * Status of an expense report, on plain values. Pure module: lists, the
 * detail page and the services share it.
 *
 * - brouillon, soumise, validée: stored (ExpenseReport.status), changed by
 *   the workflow (manage-expense-reports.service.ts);
 * - comptabilisée: a validated report with its entry (entryId);
 * - remboursée: the claimant line of that entry is lettered, with the bank
 *   payment of the reimbursement (expense-reimbursement.service.ts) or by
 *   hand in Lettrage. Derived, never stored, like the paid status of an
 *   invoice;
 * - abandonnée: the waivers of a volunteer (expense-waiver.service.ts) make
 *   the whole total of the report, whether or not its claimant line is
 *   lettered yet. Derived from the waived total, never stored.
 */

export type StoredExpenseStatus = 'DRAFT' | 'SUBMITTED' | 'VALIDATED'
export type ExpenseReportStatus = 'draft' | 'submitted' | 'validated' | 'posted' | 'reimbursed' | 'abandoned'

export const EXPENSE_STATUS_LABELS: Record<ExpenseReportStatus, string> = {
  draft: 'Brouillon',
  submitted: 'Soumise',
  validated: 'Validée',
  posted: 'Comptabilisée',
  reimbursed: 'Remboursée',
  abandoned: 'Abandonnée',
}

export const EXPENSE_STATUS_TONES: Record<ExpenseReportStatus, 'neutral' | 'info' | 'warning' | 'success'> = {
  draft: 'neutral',
  submitted: 'warning',
  validated: 'info',
  posted: 'info',
  reimbursed: 'success',
  // Settled and closed like a closed year, and not a refund: not success
  abandoned: 'neutral',
}

export function expenseReportStatus(input: {
  status: StoredExpenseStatus
  posted: boolean
  lettered: boolean
  /** What the report owes the claimant. */
  totalCents: number
  /** The sum of the waivers recorded on the report. */
  waivedCents: number
}): ExpenseReportStatus {
  if (input.status === 'VALIDATED' && input.posted) {
    if (input.waivedCents > 0 && input.waivedCents >= input.totalCents) return 'abandoned'
    return input.lettered ? 'reimbursed' : 'posted'
  }
  return input.status === 'DRAFT' ? 'draft' : input.status === 'SUBMITTED' ? 'submitted' : 'validated'
}

/** Filters of the lists, matched in the database. */
export const EXPENSE_STATUS_FILTERS = ['all', 'draft', 'submitted', 'validated', 'posted', 'reimbursed', 'abandoned'] as const
export type ExpenseStatusFilter = (typeof EXPENSE_STATUS_FILTERS)[number]

export type ClaimantKind = 'EMPLOYEE' | 'DIRIGEANT' | 'ASSOCIE' | 'VOLUNTEER'

export const CLAIMANT_KIND_LABELS: Record<ClaimantKind, string> = {
  EMPLOYEE: 'Salarié',
  DIRIGEANT: 'Dirigeant',
  ASSOCIE: 'Associé',
  VOLUNTEER: 'Bénévole',
}

/**
 * Account credited by default for each kind of claimant (PCG art. 932-1,
 * liste des comptes, classe 4):
 * - a salarié: 421 "Personnel, rémunérations dues", where the company
 *   records what it owes its staff;
 * - an associé (dirigeant or not): 455 "Associés, comptes courants", the
 *   current account the associé lends through;
 * - a dirigeant who is neither salarié nor associé (a président of SAS
 *   without salary or shares, a gérant non associé): 467 "Autres comptes
 *   débiteurs ou créditeurs";
 * - a bénévole of an association: 4681 "Frais des bénévoles" (Règlement ANC
 *   2018-06 art. 320-2).
 * A dirigeant assimilé salarié is set to 421, an associé dirigeant to 455:
 * the account is chosen per claimant (accountCode).
 */
export const DEFAULT_CLAIMANT_ACCOUNT: Record<ClaimantKind, { root: string; label: string }> = {
  EMPLOYEE: { root: '421', label: 'Personnel, rémunérations dues' },
  DIRIGEANT: { root: '467', label: 'Autres comptes débiteurs ou créditeurs' },
  ASSOCIE: { root: '455', label: 'Associés, comptes courants' },
  VOLUNTEER: { root: '4681', label: 'Frais des bénévoles' },
}

/** Prefix of the auxiliary numbers given to claimants (S00001 for salariés, B00001 for bénévoles...). */
export const CLAIMANT_AUX_PREFIX: Record<ClaimantKind, string> = {
  EMPLOYEE: 'S',
  DIRIGEANT: 'D',
  ASSOCIE: 'A',
  VOLUNTEER: 'B',
}

/**
 * The kinds of claimant a legal type offers, the default one first: an
 * association has volunteers and employees, no associés nor dirigeants to
 * reimburse; a company has employees, dirigeants and associés, no
 * volunteers. A missing legal type is a company.
 */
export function allowedClaimantKinds(legalType: string | null | undefined): ClaimantKind[] {
  return legalType === 'ASSOCIATION' ? ['VOLUNTEER', 'EMPLOYEE'] : ['EMPLOYEE', 'DIRIGEANT', 'ASSOCIE']
}

const KIND_REFUSED_IN_ASSOCIATION = 'Cette qualité n’existe pas pour une association. Choisissez Bénévole ou Salarié.'
const KIND_REFUSED_IN_COMPANY = 'La qualité Bénévole est réservée aux associations. Choisissez Salarié, Dirigeant ou Associé.'

/** French reason a kind does not fit a legal type, null when it does. */
export function claimantKindError(legalType: string | null | undefined, kind: ClaimantKind): string | null {
  if (allowedClaimantKinds(legalType).includes(kind)) return null
  return legalType === 'ASSOCIATION' ? KIND_REFUSED_IN_ASSOCIATION : KIND_REFUSED_IN_COMPANY
}
