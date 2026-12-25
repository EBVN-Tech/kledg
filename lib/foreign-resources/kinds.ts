/**
 * The mentions of a resource received from abroad by an association that
 * exercises a worship: closed lists, French labels and the rules between
 * them. Pure (no database access): the service and the form share the schema.
 *
 * Sources:
 * - décret n° 2021-1812 du 24 décembre 2021: art. 1 (contributors), art. 4
 *   (mentions: date, contributor, nature, direct or indirect, payment method,
 *   amount or value);
 * - règlement ANC 2018-06 art. 434-2 and 434-3 (contributors and the table of
 *   the statement), added by règlement ANC 2022-04.
 *
 * No donor name and no free text: the accounting entry is the trace.
 */

import { z } from 'zod'
import { isIsoDate } from '@/lib/utils/date'
import { amountTooLargeMessage, exceedsAmountColumn, parseCents } from '@/lib/utils/money'
import { isCountryCode } from './countries'

export const CONTRIBUTOR_KINDS = ['public_body', 'legal_person', 'natural_person'] as const
export type ContributorKind = (typeof CONTRIBUTOR_KINDS)[number]
export const CONTRIBUTOR_KIND_LABELS: Record<ContributorKind, string> = {
  public_body: 'État ou autre collectivité publique',
  legal_person: 'Autre personne morale',
  natural_person: 'Personne physique',
}

/** Money (`cash_`), advantages in kind (`kind_`) and own funds (`equity`). */
export const NATURES = [
  'cash_contribution',
  'cash_loan',
  'cash_gift',
  'cash_liberality',
  'cash_membership',
  'cash_sale',
  'cash_sponsorship',
  'cash_other',
  'kind_staff',
  'kind_real_estate',
  'kind_goods',
  'kind_services',
  'kind_other',
  'equity',
] as const
export type Nature = (typeof NATURES)[number]
export const NATURE_LABELS: Record<Nature, string> = {
  cash_contribution: 'Contribution financière',
  cash_loan: 'Prêt',
  cash_gift: 'Don',
  cash_liberality: 'Libéralité',
  cash_membership: 'Cotisation',
  cash_sale: "Produit d'une vente de biens ou de services",
  cash_sponsorship: 'Ressource de mécénat',
  cash_other: 'Autre ressource pécuniaire',
  kind_staff: 'Mise à disposition de personnel à titre gratuit',
  kind_real_estate: 'Libéralité ou mise à disposition de biens immobiliers',
  kind_goods: 'Don, libéralité ou mise à disposition de biens mobiliers',
  kind_services: 'Fourniture gratuite de services',
  kind_other: 'Autre avantage en nature',
  equity: 'Apport en fonds propres avec ou sans droit de reprise',
}

export const isCashNature = (nature: Nature): boolean => nature.startsWith('cash_')
export const isKindNature = (nature: Nature): boolean => nature.startsWith('kind_')

export const CHANNELS = ['direct', 'indirect'] as const
export type Channel = (typeof CHANNELS)[number]
export const CHANNEL_LABELS: Record<Channel, string> = { direct: 'Direct', indirect: 'Indirect' }

export const PAYMENT_METHODS = ['cash', 'transfer', 'cheque', 'card', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Numéraire',
  transfer: 'Virement bancaire',
  cheque: 'Chèque',
  card: 'Carte bancaire',
  other: 'Autre',
}

/** The five overseas departments are France, for income tax too (BOI-IR-CHAMP-10, § 50). */
const OVERSEAS_DEPARTMENTS = new Set(['GP', 'MQ', 'GF', 'RE', 'YT'])
/**
 * The other overseas territories belong to the Republic (Constitution art. 72-3
 * and title XIII), so a public body or a legal person seated there is not
 * foreign. They are outside France for income tax (BOI-IR-CHAMP-10, § 50), so a
 * person resident there may be a contributor (décret art. 1, 4°).
 */
const OTHER_OVERSEAS_TERRITORIES = new Set(['PF', 'NC', 'WF', 'PM', 'BL', 'MF', 'TF'])

const FRANCE_IS_NOT_FOREIGN = "La France n'est pas un État étranger\u00a0: indiquez l'État du contributeur."
const DEPARTMENT_IS_FRANCE = "Ce territoire fait partie de la France\u00a0: indiquez l'État étranger du contributeur."
const TERRITORY_OF_THE_REPUBLIC =
  "Ce territoire relève de la République française\u00a0: une collectivité publique ou une personne morale qui y est établie n'est pas étrangère."

/**
 * Why `country` cannot be the State of this contributor, null when it can. The
 * State is the foreign State, the seat or the tax residence of the contributor
 * (décret art. 3). Without a contributor yet, only France and its departments
 * are refused: the form lists the States from this rule.
 */
export function refusedCountryMessage(country: string, contributorKind: ContributorKind | null): string | null {
  if (country === 'FR') return FRANCE_IS_NOT_FOREIGN
  if (OVERSEAS_DEPARTMENTS.has(country)) return DEPARTMENT_IS_FRANCE
  if (contributorKind === null || contributorKind === 'natural_person') return null
  return OTHER_OVERSEAS_TERRITORIES.has(country) ? TERRITORY_OF_THE_REPUBLIC : null
}

export type MentionRuleField = 'country' | 'entryId' | 'paymentMethod' | 'periodEnd'

export interface PartialMentions {
  country?: string | null
  contributorKind?: ContributorKind | null
  nature?: Nature | null
  entryId?: string | null
  paymentMethod?: PaymentMethod | null
  date?: string | null
  periodEnd?: string | null
}

/**
 * The rules between the mentions, by field. A rule whose mentions are missing
 * says nothing, so the form can show a refusal before the rest is filled.
 */
export function mentionRefusals(resource: PartialMentions): Partial<Record<MentionRuleField, string>> {
  const refusals: Partial<Record<MentionRuleField, string>> = {}
  const { country, contributorKind, nature, entryId, paymentMethod, date, periodEnd } = resource
  const refusedCountry = country ? refusedCountryMessage(country, contributorKind ?? null) : null
  if (refusedCountry) refusals.country = refusedCountry
  if (!nature) return refusals
  if (isCashNature(nature)) {
    if (!entryId) refusals.entryId = "Une ressource en numéraire se rattache à son écriture\u00a0: choisissez l'écriture."
    if (!paymentMethod) refusals.paymentMethod = "Indiquez le mode de paiement d'une ressource en numéraire."
  }
  if (isKindNature(nature)) {
    if (paymentMethod) refusals.paymentMethod = "Un avantage en nature n'a pas de mode de paiement."
    if (periodEnd && date && periodEnd < date) refusals.periodEnd = 'La fin de la période ne peut pas précéder la date de la ressource.'
  } else if (periodEnd) {
    refusals.periodEnd = 'Seul un avantage en nature a une fin de période.'
  }
  return refusals
}

const INVALID_AMOUNT = 'Saisissez un montant supérieur à zéro, avec deux décimales au maximum.'
const INVALID_DATE = 'Date invalide\u00a0: utilisez le format AAAA-MM-JJ.'

const day = z.string({ error: INVALID_DATE }).refine(isIsoDate, INVALID_DATE)

/** Above 0 with at most two decimals. Left as sent: the service converts it to cents. */
const amount = z.union([z.number(), z.string().max(40)], { error: INVALID_AMOUNT }).superRefine((value, ctx) => {
  const cents = parseCents(value)
  if (cents !== null && cents > 0) return
  const tooLarge = cents === null && exceedsAmountColumn(value)
  ctx.addIssue({ code: 'custom', message: tooLarge ? amountTooLargeMessage() : INVALID_AMOUNT })
})

/** The mentions one by one; ForeignResourceSchema adds the rules between them. */
export const ForeignResourceFields = z.object({
  fiscalYearId: z.string({ error: "L'exercice est requis." }).min(1, "L'exercice est requis.").max(64),
  entryId: z.string().min(1).max(64).nullable().optional(),
  country: z
    .string({ error: "Indiquez l'État du contributeur." })
    .refine(isCountryCode, { error: 'Pays inconnu\u00a0: indiquez le code ISO à deux lettres.', abort: true })
    .superRefine((code, ctx) => {
      const message = refusedCountryMessage(code, null)
      if (message) ctx.addIssue({ code: 'custom', message })
    }),
  contributorKind: z.enum(CONTRIBUTOR_KINDS, { error: 'Personnalité juridique inconnue.' }),
  nature: z.enum(NATURES, { error: 'Nature de la ressource inconnue.' }),
  channel: z.enum(CHANNELS, { error: 'Indiquez si la ressource est directe ou indirecte.' }),
  paymentMethod: z.enum(PAYMENT_METHODS, { error: 'Mode de paiement inconnu.' }).nullable().optional(),
  date: day,
  periodEnd: day.nullable().optional(),
  amount,
})

export const ForeignResourceSchema = ForeignResourceFields.superRefine((resource, ctx) => {
  for (const [field, message] of Object.entries(mentionRefusals(resource))) ctx.addIssue({ code: 'custom', path: [field], message })
})

export type ForeignResourceInput = z.infer<typeof ForeignResourceFields>
