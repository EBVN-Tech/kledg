/**
 * Settings of a HelloAsso connection, as typed and as stored: their schema and
 * the sentences that refuse them. Pure: the connect dialog imports it too.
 */

import { z } from 'zod'
import { isIsoDate } from '@/lib/utils/date'

export const SLUG_MESSAGE =
  "Saisissez l'identifiant de l'association dans HelloAsso, la fin de l'adresse de sa page\u00a0: lettres minuscules, chiffres, « - » et « _ »."
export const CUTOVER_MESSAGE = 'Saisissez la date de bascule.'
export const CUTOVER_AFTER_TODAY_MESSAGE =
  "La date de bascule ne peut pas être après aujourd'hui\u00a0: choisissez aujourd'hui ou une date passée."

/**
 * Settings of a connection (Integration.config), checked when they are typed
 * and when they are read. The slug is a path segment of the API URL: nothing
 * that could change the path (`..`, `/`) gets through.
 */
export const HelloAssoConfigSchema = z.object({
  organizationSlug: z.string({ error: SLUG_MESSAGE }).trim().regex(/^[a-z0-9][a-z0-9_-]*$/, SLUG_MESSAGE),
  /** Payouts before this day were booked outside the connection. */
  cutoverDate: z.string({ error: CUTOVER_MESSAGE }).refine(isIsoDate, CUTOVER_MESSAGE),
})

/** The cutover date a connection config or an account's providerData holds, null when neither has one. */
export function cutoverDateIn(value: unknown): string | null {
  const parsed = HelloAssoConfigSchema.pick({ cutoverDate: true }).safeParse(value)
  return parsed.success ? parsed.data.cutoverDate : null
}

/** A page of an association: https://www.helloasso.com/associations/<slug>/... */
const ASSOCIATION_PAGE = /^(?:https?:\/\/)?(?:www\.)?helloasso\.com\/associations\/([^/?#]+)/i

/**
 * The organisation slug in what the user typed: the slug itself, or the address
 * of a page of the association. A slug has no capital, so the result is in
 * lowercase. Anything else is left for the schema to refuse.
 */
export function organizationSlugFrom(typed: string): string {
  const trimmed = typed.trim()
  return (ASSOCIATION_PAGE.exec(trimmed)?.[1] ?? trimmed).toLowerCase()
}
