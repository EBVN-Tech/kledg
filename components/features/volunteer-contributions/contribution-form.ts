import {
  MAX_AMOUNT_CENTS,
  MAX_HOURS_HUNDREDTHS,
  MAX_RATE_CENTS,
  kindInfo,
  parseHoursHundredths,
  valueVolunteerHours,
  volunteerLabel,
  type UseAccountCode,
  type VolunteerKind,
} from '@/lib/volunteer-contributions/kinds'
import { formatIsoDateFr } from '@/lib/utils/date'

/**
 * State and validation of the "Valoriser une contribution" dialog (UX spec
 * of KL-131). Pure: the messages are the ones of the spec, the figures are
 * checked with the rules of the API (lib/volunteer-contributions/kinds.ts),
 * so a value the dialog accepts is one the API books.
 */

export type ContributionField = 'hours' | 'rate' | 'source' | 'amount' | 'description' | 'date'

/** Fields in the order of the dialog: the first invalid one gets the focus. */
export const FIELD_ORDER: readonly ContributionField[] = ['hours', 'rate', 'source', 'amount', 'description', 'date']

export interface ContributionValues {
  kind: VolunteerKind
  /** Typed text: comma or dot. */
  hours: string
  rateCents: number | null
  source: string
  amountCents: number | null
  description: string
  /** ISO day. */
  date: string
  useAccount: UseAccountCode
}

export interface YearBounds {
  startDate: string
  endDate: string
}

export interface ContributionCheck {
  errors: Partial<Record<ContributionField, string>>
  /** Amount to book, null until the figures are valid. */
  amountCents: number | null
  /** Label of the entry Kledg will write, null until the text fields are valid. */
  label: string | null
  firstInvalid: ContributionField | null
}

export function emptyValues(kind: VolunteerKind, year: YearBounds): ContributionValues {
  return { kind, hours: '', rateCents: null, source: '', amountCents: null, description: '', date: year.endDate, useAccount: kindInfo(kind).defaultUseAccount }
}

const TOO_MANY_DECIMALS = /^\d+[.,]\d{3,}$/

function hoursError(text: string): { hundredths: number | null; error?: string } {
  const typed = text.trim()
  if (typed === '') return { hundredths: null, error: "Indiquez le nombre d'heures." }
  const hundredths = parseHoursHundredths(typed)
  if (hundredths === null) {
    return { hundredths: null, error: TOO_MANY_DECIMALS.test(typed) ? 'Deux décimales au maximum.' : 'Saisissez un nombre, par exemple 120 ou 12,5.' }
  }
  if (hundredths <= 0) return { hundredths: null, error: "Le nombre d'heures doit être supérieur à zéro." }
  if (hundredths > MAX_HOURS_HUNDREDTHS) return { hundredths: null, error: 'Au plus 100 000 heures.' }
  return { hundredths }
}

function rateError(cents: number | null): string | undefined {
  if (cents === null) return 'Indiquez le taux horaire.'
  if (cents <= 0) return 'Le taux doit être supérieur à zéro.'
  if (cents > MAX_RATE_CENTS) return "Au plus 9 999,99 € de l'heure."
  return undefined
}

function amountError(cents: number | null): string | undefined {
  if (cents === null) return 'Indiquez le montant.'
  if (cents <= 0) return 'Le montant doit être supérieur à zéro.'
  if (cents > MAX_AMOUNT_CENTS) return 'Le montant dépasse 999 999 999,99 €.'
  return undefined
}

function dateError(date: string, year: YearBounds): string | undefined {
  if (date === '') return 'Indiquez une date.'
  if (date < year.startDate || date > year.endDate) {
    return `La date doit être dans l'exercice, du ${formatIsoDateFr(year.startDate)} au ${formatIsoDateFr(year.endDate)}.`
  }
  return undefined
}

export function validateContribution(values: ContributionValues, year: YearBounds): ContributionCheck {
  const errors: ContributionCheck['errors'] = {}
  const set = (field: ContributionField, message: string | undefined) => {
    if (message) errors[field] = message
  }
  let amountCents: number | null = null
  let label: string | null = null

  if (values.kind === 'benevolat') {
    const h = hoursError(values.hours)
    set('hours', h.error)
    set('rate', rateError(values.rateCents))
    const source = values.source.trim()
    set('source', source === '' ? "Indiquez d'où vient le taux, par exemple « SMIC horaire brut 2026 »." : undefined)
    if (h.hundredths !== null && values.rateCents !== null && !errors.rate) {
      const value = valueVolunteerHours(h.hundredths, values.rateCents)
      if (value < 1) errors.amount = 'Le montant est inférieur à 0,01 €.'
      else if (value > MAX_AMOUNT_CENTS) errors.amount = 'Le montant dépasse 999 999 999,99 €.'
      else amountCents = value
      if (source !== '' && amountCents !== null) label = volunteerLabel({ kind: 'benevolat', hoursHundredths: h.hundredths, rateCents: values.rateCents, source })
    }
  } else {
    set('amount', amountError(values.amountCents))
    const description = values.description.trim()
    set('description', description === '' ? 'Décrivez la prestation ou le bien reçu.' : undefined)
    if (!errors.amount) amountCents = values.amountCents
    if (description !== '') label = volunteerLabel({ kind: values.kind, description })
  }
  set('date', dateError(values.date, year))

  return { errors, amountCents, label, firstInvalid: FIELD_ORDER.find((field) => errors[field]) ?? null }
}
