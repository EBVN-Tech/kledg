/**
 * Checks credentials typed by the user with the bank before they are saved
 * (listing the accounts proves they work). The API contract is an answer,
 * not an error: `{ valid: false, error }` carries a French reason
 * (lib/banking/errors.ts errorReason), never the provider's message, which
 * goes to the server log only. `field: 'cutoverDate'` when the refusal is
 * about the HelloAsso cutover date.
 *
 * HelloAsso: the cutover date is checked as at creation
 * (lib/banking/helloasso-cutover.service.ts). The checks that need nothing
 * from HelloAsso (assertHelloAssoDateAllowed) come first: a date they refuse
 * never calls it. The checks of the credits and payouts run after the
 * credentials are tried.
 */

import { z } from 'zod'
import { AccountingError } from '@/lib/accounting/errors'
import { createBankProvider } from '@/lib/banking/providers'
import { errorReason } from '@/lib/banking/errors'
import { HelloAssoConfigSchema } from '@/lib/banking/providers/helloasso/config'
import { HelloAssoProvider } from '@/lib/banking/providers/helloasso/provider'
import { assertHelloAssoCutover } from '@/lib/banking/helloasso-cutover.service'
import { assertHelloAssoDateAllowed } from '@/lib/banking/helloasso-setup.service'
import { prisma } from '@/lib/prisma'
import { TypedCredentials, TypedCredentialsProvider } from '@/lib/integrations/create-integration.service'

export const VerifyBankCredentialsSchema = z
  .object({
    /** Providers whose credentials can be checked before saving (Revolut goes through OAuth). */
    provider: z
      .string({ message: 'Choisissez le fournisseur\u00a0: Qonto, Ponto, Stripe ou HelloAsso.' })
      .transform((value) => value.toUpperCase())
      .pipe(TypedCredentialsProvider),
    credentials: TypedCredentials,
    /** HelloAsso only: the association and the cutover date, without which its API cannot be read. */
    config: z.record(z.string(), z.unknown(), { message: 'Saisissez les réglages de la connexion.' }).optional(),
  })
  .transform(({ config, ...body }, ctx) => {
    if (body.provider !== 'HELLOASSO') return { ...body, config: undefined }
    const parsed = HelloAssoConfigSchema.safeParse(config ?? {})
    if (parsed.success) return { ...body, config: parsed.data }
    for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: issue.message, path: ['config', ...issue.path] })
    return z.NEVER
  })
export type VerifyBankCredentialsInput = z.infer<typeof VerifyBankCredentialsSchema>

export type VerifyBankCredentialsResult =
  | { valid: true; organization: { bankAccountsCount: number } }
  | { valid: false; error: string; field?: 'cutoverDate' }

export async function verifyBankCredentials(companyId: string, input: VerifyBankCredentialsInput): Promise<VerifyBankCredentialsResult> {
  try {
    if (input.config) await assertHelloAssoDateAllowed(prisma, companyId, input.config.cutoverDate)
    const options: [] | [{ config: unknown }] = input.config ? [{ config: input.config }] : []
    const accounts = await createBankProvider(input.provider, input.credentials, ...options).listAccounts()
    if (input.config) {
      const { clientId, clientSecret } = input.credentials
      await assertHelloAssoCutover(companyId, new HelloAssoProvider({ clientId, clientSecret }, input.config), input.config.cutoverDate)
    }
    return { valid: true, organization: { bankAccountsCount: accounts.length } }
  } catch (error) {
    // Refused credentials are an expected answer here, not a failure of the request
    const refusesDate = error instanceof AccountingError && error.details?.field === 'cutoverDate'
    return { valid: false, error: errorReason(error), ...(refusesDate ? { field: 'cutoverDate' as const } : {}) }
  }
}
