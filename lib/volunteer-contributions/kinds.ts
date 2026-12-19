/**
 * Contributions volontaires en nature of an association: the three kinds the
 * treasurer values, the class 8 accounts each one books, the valuation of
 * volunteer hours and the label of the entry. Pure: no database access, so
 * the page and the API share it.
 *
 * Sources, règlement ANC 2018-06:
 * - art. 211-1: definition (benevolat, prestations and dons received free);
 * - art. 211-2: the conditions to record them (the treasurer judges them);
 * - art. 211-3: class 8, credited by category (87), debited by use (86), the
 *   two totals equal;
 * - art. 320-2: accounts 860 to 864 and 870 to 875.
 *
 * The valuation basis is the association's: Kledg offers no rate or scale.
 * The IR under art. 431-10 asks for a verifiable basis applied consistently,
 * which is why the rate and its source are both required and kept in the
 * label of the entry.
 */

import { formatCentsFr } from '@/lib/utils/money'

export const VOLUNTEER_KINDS = ['benevolat', 'prestations', 'dons'] as const
export type VolunteerKind = (typeof VOLUNTEER_KINDS)[number]

/** Accounts 86 (debited by use, art. 320-2), in display order. */
export const USE_ACCOUNTS = [
  { code: '860', label: 'Secours en nature' },
  { code: '861', label: 'Mises à disposition gratuite de biens' },
  { code: '862', label: 'Prestations en nature' },
  { code: '864', label: 'Personnel bénévole' },
] as const
export type UseAccountCode = (typeof USE_ACCOUNTS)[number]['code']
export const USE_ACCOUNT_CODES: readonly UseAccountCode[] = USE_ACCOUNTS.map((a) => a.code)

export function isUseAccountCode(value: unknown): value is UseAccountCode {
  return typeof value === 'string' && (USE_ACCOUNT_CODES as readonly string[]).includes(value)
}

export interface KindInfo {
  /** Account 87 credited (by category). */
  creditAccount: '870' | '871' | '875'
  creditLabel: string
  /** Account 86 debited when the treasurer does not choose another. */
  defaultUseAccount: UseAccountCode
  /** Benevolat is always debited on 864: its use is not a choice. */
  useIsFixed: boolean
  /** Prefix of the entry label of prestations and dons. */
  labelPrefix: string
}

const KINDS: Record<VolunteerKind, KindInfo> = {
  benevolat: { creditAccount: '875', creditLabel: 'Bénévolat', defaultUseAccount: '864', useIsFixed: true, labelPrefix: 'Bénévolat' },
  prestations: { creditAccount: '871', creditLabel: 'Prestations en nature', defaultUseAccount: '862', useIsFixed: false, labelPrefix: 'Prestations en nature' },
  dons: { creditAccount: '870', creditLabel: 'Dons en nature', defaultUseAccount: '860', useIsFixed: false, labelPrefix: 'Dons en nature' },
}

export function kindInfo(kind: VolunteerKind): KindInfo {
  return KINDS[kind]
}

export function isVolunteerKind(value: unknown): value is VolunteerKind {
  return typeof value === 'string' && (VOLUNTEER_KINDS as readonly string[]).includes(value)
}

/** Bounds shared by the API and the dialog. */
export const MAX_HOURS_HUNDREDTHS = 10_000_000 // 100 000 h
export const MAX_RATE_CENTS = 999_999 // 9 999,99 € per hour
export const MAX_AMOUNT_CENTS = 99_999_999_999 // 999 999 999,99 €
export const MAX_SOURCE_LENGTH = 120
export const MAX_DESCRIPTION_LENGTH = 200

const HOURS = /^(\d+)(?:[.,](\d{1,2}))?$/

/** Hours as hundredths ("12,5" -> 1250), or null unless a plain decimal with at most two decimals. */
export function parseHoursHundredths(value: string | number): number | null {
  const match = HOURS.exec(String(value).trim())
  if (!match) return null
  const hundredths = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(hundredths) ? hundredths : null
}

/**
 * Value of volunteer hours in cents: hours x rate, rounded to the cent half
 * away from zero. Integer arithmetic (hundredths of an hour x cents), exact
 * within the bounds above.
 */
export function valueVolunteerHours(hoursHundredths: number, rateCents: number): number {
  return Math.floor((hoursHundredths * rateCents + 50) / 100)
}

const formatHours = (hundredths: number): string => {
  const whole = Math.floor(hundredths / 100)
  const fraction = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '')
  return fraction ? `${whole},${fraction}` : String(whole)
}

export type LabelInput =
  | { kind: 'benevolat'; hoursHundredths: number; rateCents: number; source: string }
  | { kind: 'prestations' | 'dons'; description: string }

/** Label of the entry. Hours, rate and source of the rate live here: the entry is the only storage. */
export function volunteerLabel(input: LabelInput): string {
  const prefix = `${kindInfo(input.kind).labelPrefix}\u00a0: `
  if (input.kind === 'benevolat') {
    return `${prefix}${formatHours(input.hoursHundredths)} h × ${formatCentsFr(input.rateCents)} (${input.source})`
  }
  return `${prefix}${input.description}`
}
