/**
 * Pages of the company navigation that only some companies need
 * (components/layout/nav-config.ts, NavItem.feature):
 * - training: an establishment of the company is an organisme de formation
 *   (Establishment.isTrainingOrganization): Bilan pédagogique et financier;
 * - vatCoefficient: the company deducts its VAT by a coefficient (exempt,
 *   partly exempt) or is a training organisation, whose training is exempt
 *   (CGI art. 261, 4, 4° a), unless it is an association not liable to VAT:
 *   Coefficient de déduction de TVA;
 * - shareholders, corporateTax, liasse: the company is not an association
 *   (legalType other than ASSOCIATION, a null one included): capital,
 *   remuneration and dividends, corporate tax (an association is not liable
 *   to it, BOI-IS-CHAMP-10-50-10-10), liasse fiscale and its relevé des
 *   frais généraux (2067);
 * - vat: every company except an association not liable to VAT
 *   (BOI-TVA-CHAMP-30-10-30-10): Déclarations de TVA;
 * - association: the company is an association (legalType ASSOCIATION, a null
 *   one excluded): Fonds dédiés (ANC 2018-06 art. 132-1);
 * - foreignResources: an association with a worship regime
 *   (keepsForeignResources, lib/companies/worship-regime.ts): separate
 *   statement of the resources received from abroad (ANC 2018-06 art. 434-1);
 * - payrollTax: the former vatCoefficient rule, kept for an association not
 *   liable to VAT, which owes Taxe sur les salaires (due by employers not
 *   subject to VAT on 90 % of their turnover, CGI art. 231).
 * The pages stay reachable by URL; the navigation only lists them where
 * they apply. Reads run in the user's own row level security context,
 * narrowed to the companies the caller listed.
 */

import { prisma } from '@/lib/prisma'
import { withUserContext } from '@/lib/rls/context'
import type { CurrentUser } from '@/lib/session'
import { keepsForeignResources } from './worship-regime'

export type NavFeature = 'training' | 'vatCoefficient' | 'shareholders' | 'corporateTax' | 'liasse' | 'vat' | 'payrollTax' | 'association' | 'foreignResources'
export type NavFeatureRefs = Record<NavFeature, string[]>

/** Companies listed at most (the company switcher lists the user's companies). */
const MAX_COMPANIES = 500

export async function listNavFeatureRefs(user: Pick<CurrentUser, 'id' | 'role'>, companyIds: readonly string[]): Promise<NavFeatureRefs> {
  if (companyIds.length === 0) return { training: [], vatCoefficient: [], shareholders: [], corporateTax: [], liasse: [], vat: [], payrollTax: [], association: [], foreignResources: [] }
  const rows = await withUserContext(
    user.id,
    () =>
      prisma.company.findMany({
        where: { id: { in: [...companyIds] } },
        select: { id: true, slug: true, legalType: true, worshipRegime: true, isVatExempt: true, partialVatDeduction: true, establishments: { where: { isTrainingOrganization: true }, select: { id: true }, take: 1 } },
        take: MAX_COMPANIES,
      }),
    { companyIds },
  )
  const refs = (keep: (row: (typeof rows)[number]) => boolean) => rows.filter(keep).flatMap((c) => [c.id, c.slug])
  const training = (row: (typeof rows)[number]) => row.establishments.length > 0
  const notAssociation = (row: (typeof rows)[number]) => row.legalType !== 'ASSOCIATION'
  const association = (row: (typeof rows)[number]) => row.legalType === 'ASSOCIATION'
  const vatExemptAssociation = (row: (typeof rows)[number]) => !notAssociation(row) && row.isVatExempt
  const deductsByCoefficient = (row: (typeof rows)[number]) => training(row) || row.isVatExempt || row.partialVatDeduction
  return {
    training: refs(training),
    vatCoefficient: refs((row) => deductsByCoefficient(row) && !vatExemptAssociation(row)),
    shareholders: refs(notAssociation),
    corporateTax: refs(notAssociation),
    liasse: refs(notAssociation),
    vat: refs((row) => !vatExemptAssociation(row)),
    payrollTax: refs(deductsByCoefficient),
    association: refs(association),
    foreignResources: refs(keepsForeignResources),
  }
}

/** Whether an establishment of the company is a training organisation. */
export async function isTrainingOrganisation(companyId: string): Promise<boolean> {
  return (await prisma.establishment.count({ where: { companyId, isTrainingOrganization: true } })) > 0
}
