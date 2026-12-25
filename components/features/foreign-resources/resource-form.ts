import { COUNTRY_CODES, countryName } from '@/lib/foreign-resources/countries'
import {
  ForeignResourceFields,
  NATURES,
  isCashNature,
  isKindNature,
  mentionRefusals,
  refusedCountryMessage,
  type Channel,
  type ContributorKind,
  type Nature,
  type PaymentMethod,
} from '@/lib/foreign-resources/kinds'
import type { StatementResource } from '@/lib/foreign-resources/statement'
import { formatIsoDateFr } from '@/lib/utils/date'
import { centsToDecimal, formatCentsFr } from '@/lib/utils/money'

/**
 * State and validation of the dialog of a resource received from abroad (UX
 * spec of KL-245). Pure. The mentions are judged by the schema of the API
 * (lib/foreign-resources/kinds.ts), so a value the dialog accepts is one the
 * API records; only the texts for a field left empty are the dialog's.
 */

/** In the order of the dialog: the first invalid one gets the focus. */
export const FIELD_ORDER = ['contributorKind', 'country', 'nature', 'channel', 'paymentMethod', 'date', 'periodEnd', 'amount'] as const
export type ResourceField = (typeof FIELD_ORDER)[number]

/** What an input says of a text it cannot read. */
export type TypedErrors = Partial<Record<'date' | 'periodEnd' | 'amount', string>>

export interface ResourceValues {
  contributorKind: ContributorKind | null
  /** ISO code, '' while none is chosen. */
  country: string
  nature: Nature | null
  channel: Channel | null
  paymentMethod: PaymentMethod | null
  /** ISO days, '' when empty. */
  date: string
  periodEnd: string
  amountCents: number | null
}

export interface YearBounds {
  startDate: string
  endDate: string
}

export function initialValues(record: StatementResource | null, prefill?: { date: string; amountCents: number | null }): ResourceValues {
  if (!record) {
    return { contributorKind: null, country: '', nature: null, channel: null, paymentMethod: null, date: prefill?.date ?? '', periodEnd: '', amountCents: prefill?.amountCents ?? null }
  }
  const { contributorKind, country, nature, channel, paymentMethod, date, periodEnd, amountCents } = record
  return { contributorKind, country, nature, channel, paymentMethod, date, periodEnd: periodEnd ?? '', amountCents }
}

/** What to say of a failed write: the message of the API, and `fallback` when the server could not be reached (fetch throws a TypeError, in English). */
export const failureMessage = (error: unknown, fallback: string): string => (error instanceof Error && !(error instanceof TypeError) ? error.message : fallback)

export const asksPaymentMethod = (nature: Nature | null): boolean => nature !== null && !isKindNature(nature)
export const asksPeriodEnd = (nature: Nature | null): boolean => nature !== null && isKindNature(nature)

/** The mentions as the API takes them: a value the chosen nature hides is sent as null. */
export function mentionsOf(values: ResourceValues) {
  return {
    country: values.country,
    contributorKind: values.contributorKind,
    nature: values.nature,
    channel: values.channel,
    paymentMethod: asksPaymentMethod(values.nature) ? values.paymentMethod : null,
    date: values.date,
    periodEnd: asksPeriodEnd(values.nature) && values.periodEnd ? values.periodEnd : null,
    amount: values.amountCents === null ? null : centsToDecimal(values.amountCents),
  }
}

/** Without an entry money cannot be recorded; a record keeps its own nature (own funds without entry). */
export function offeredNatures(hasEntry: boolean, current: Nature | null): Nature[] {
  return NATURES.filter((nature) => hasEntry || (!isCashNature(nature) && (nature !== 'equity' || current === 'equity')))
}

export interface OfferedCountry {
  code: string
  name: string
  /** The name without accents, so that « etats » finds États-Unis. */
  search: string
}

/** The States the API accepts for the contributor, in French alphabetical order. */
export function offeredCountries(contributorKind: ContributorKind | null): OfferedCountry[] {
  return COUNTRY_CODES.filter((code) => refusedCountryMessage(code, contributorKind) === null)
    .map((code) => ({ code, name: countryName(code), search: countryName(code).normalize('NFD').replace(/\p{Diacritic}/gu, '') }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}

export interface ResourceContext {
  year: YearBounds
  entryId: string | null
  /** What the entry can take, null when it is not known or there is no entry. */
  maxCents: number | null
  typed: TypedErrors
}

const Mentions = ForeignResourceFields.pick({
  country: true,
  contributorKind: true,
  nature: true,
  channel: true,
  paymentMethod: true,
  date: true,
  periodEnd: true,
  amount: true,
})

const isField = (name: PropertyKey): name is ResourceField => FIELD_ORDER.some((field) => field === name)

export interface ResourceCheck {
  errors: Partial<Record<ResourceField, string>>
  firstInvalid: ResourceField | null
}

export function validateResource(values: ResourceValues, { year, entryId, maxCents, typed }: ResourceContext): ResourceCheck {
  const mentions = mentionsOf(values)
  const errors: ResourceCheck['errors'] = {}
  // Left empty, a mention is absent for the schema, which then asks for it
  const parsed = Mentions.safeParse({
    ...mentions,
    country: mentions.country || undefined,
    contributorKind: mentions.contributorKind ?? undefined,
    nature: mentions.nature ?? undefined,
    channel: mentions.channel ?? undefined,
    date: mentions.date || undefined,
    amount: mentions.amount ?? undefined,
  })
  for (const issue of parsed.error?.issues ?? []) {
    const field = issue.path[0]
    if (field !== undefined && isField(field)) errors[field] ??= issue.message
  }
  if (values.contributorKind === null) errors.contributorKind = 'Choisissez la personnalité juridique du contributeur.'
  if (values.nature === null) errors.nature = 'Choisissez la nature de la ressource.'

  const rules = mentionRefusals({ ...mentions, entryId })
  for (const field of ['country', 'paymentMethod', 'periodEnd'] as const) {
    if (rules[field]) errors[field] ??= rules[field]
  }

  if (values.date === '') errors.date = 'Indiquez la date de la ressource.'
  else if (values.date < year.startDate || values.date > year.endDate) {
    errors.date = `La date doit être dans l'exercice, du ${formatIsoDateFr(year.startDate)} au ${formatIsoDateFr(year.endDate)}.`
  }
  if (maxCents !== null && values.amountCents !== null && values.amountCents > maxCents) {
    errors.amount ??= `Le montant dépasse ce qu'il reste à enregistrer sur cette écriture\u00a0: ${formatCentsFr(maxCents)} au maximum.`
  }

  if (typed.date) errors.date = typed.date
  if (typed.periodEnd && asksPeriodEnd(values.nature)) errors.periodEnd = typed.periodEnd
  if (typed.amount) errors.amount = typed.amount

  return { errors, firstInvalid: FIELD_ORDER.find((field) => errors[field]) ?? null }
}
