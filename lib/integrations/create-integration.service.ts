/**
 * Creates a bank integration from credentials typed by the user (Qonto API
 * key, Ponto client, Stripe key, HelloAsso API client). Invariant: one integration per company and provider,
 * checked under an advisory lock so two submissions cannot both create one;
 * secrets are always stored encrypted with the instance key. A HelloAsso
 * connection is created with its books or not at all (connectHelloAsso).
 */

import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ConflictError } from '@/lib/accounting/errors'
import { optionalText } from '@/lib/api/zod-fields'
import { requireEncryptionKey, sealCredentials, SECRET_FIELDS } from '@/lib/banking/credentials'
import { BANK_PROVIDER_LABELS } from '@/lib/banking/links'
import { assertHelloAssoConnectable, setUpHelloAssoBooks } from '@/lib/banking/helloasso-setup.service'
import { HelloAssoConfigSchema } from '@/lib/banking/providers/helloasso/config'
import { ensureConnection } from '@/lib/integrations/ensure-connection.service'
import { IntegrationFeature } from '@/lib/integrations/types'
import { INTEGRATION_SELECT, type IntegrationView } from '@/lib/integrations/list-integrations.service'

/** Providers whose credentials are typed in Kledg (Revolut goes through OAuth). */
export const TypedCredentialsProvider = z.enum(['QONTO', 'PONTO', 'STRIPE', 'HELLOASSO'], {
  message: 'Fournisseur non pris en charge\u00a0: choisissez Qonto, Ponto, Stripe ou HelloAsso.',
})

/**
 * Settings of a Stripe connection, kept on Integration.config: the account
 * of the Stripe balance (517 "Autres organismes financiers" by default, or
 * 467 "Divers comptes débiteurs", lib/banking/stripe-setup.service.ts) and
 * the granularity of its lines (per payment by default, or per automatic
 * payout, lib/banking/providers/stripe/map.ts). Both are set once: changing
 * the granularity of a connection with lines would book them twice.
 */
export const StripeConnectionConfig = z.object({
  balanceAccount: z.enum(['517', '467'], { message: 'Choisissez le compte du solde Stripe : 517 ou 467.' }).default('517'),
  granularity: z
    .enum(['payment', 'payout'], { message: 'Choisissez le détail des opérations Stripe : par paiement ou par virement.' })
    .default('payment'),
})
export type StripeConnectionConfig = z.infer<typeof StripeConnectionConfig>

const accountCode = z.string().trim().min(1).max(20).optional()

/**
 * Settings of a HelloAsso connection: the association, the cutover date and,
 * per type of payment, the account its rule credits. A type without an account
 * gets no rule. Donations have no choice: 75411 (ANC 2018-06, art. 320-2).
 */
export const HelloAssoConnectionConfig = HelloAssoConfigSchema.extend({
  accounts: z.object({ membership: accountCode, event: accountCode, shop: accountCode, other: accountCode }).default({}),
})
export type HelloAssoConnectionConfig = z.infer<typeof HelloAssoConnectionConfig>

/** The providers that have settings, kept on Integration.config. */
const CONNECTION_CONFIGS = { STRIPE: StripeConnectionConfig, HELLOASSO: HelloAssoConnectionConfig } as const

/** Credentials typed by the user (Qonto: login, secretKey; Ponto and HelloAsso: clientId, clientSecret). */
export const TypedCredentials = z.record(z.string(), z.string().max(500, '500 caractères au maximum'), {
  message: 'Saisissez les identifiants de la connexion.',
})

export const IntegrationFeatures = z
  .array(z.enum(IntegrationFeature, { message: 'Fonctionnalité inconnue : choisissez BANKING_ACCOUNTS ou BANKING_TRANSACTIONS.' }))
  .max(10)

export const CreateIntegrationSchema = z
  .object({
    provider: TypedCredentialsProvider,
    type: z.literal('BANKING', { message: 'Seules les connexions bancaires (BANKING) sont prises en charge.' }),
    name: optionalText(100),
    credentials: TypedCredentials,
    features: IntegrationFeatures.optional(),
    /** Stripe and HelloAsso only: settings of the connection, checked for the provider. */
    config: z.record(z.string(), z.unknown(), { message: 'Saisissez les réglages de la connexion.' }).optional(),
  })
  .transform(({ config, ...body }, ctx) => {
    if (body.provider !== 'STRIPE' && body.provider !== 'HELLOASSO') return { ...body, config: undefined }
    const parsed = CONNECTION_CONFIGS[body.provider].safeParse(config ?? {})
    if (parsed.success) return { ...body, config: parsed.data }
    for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: issue.message, path: ['config', ...issue.path] })
    return z.NEVER
  })
export type CreateIntegrationInput = z.infer<typeof CreateIntegrationSchema>

/** Rules, accounts and years take more round trips than the default 5 s of a transaction allow on a distant database. */
const HELLOASSO_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const

export async function createIntegration(
  companyId: string,
  input: CreateIntegrationInput,
  encryptionKey: string = requireEncryptionKey(),
): Promise<IntegrationView> {
  return prisma.$transaction((tx) => createIntegrationInTx(tx, companyId, input, encryptionKey))
}

/**
 * Creates a HelloAsso connection with everything it books with: the
 * integration, the connection the Banque page lists (before any sync), the
 * HelloAsso account and the rules, in one transaction. A failure leaves none.
 */
export async function connectHelloAsso(companyId: string, input: CreateIntegrationInput, encryptionKey: string = requireEncryptionKey()) {
  const { accounts } = HelloAssoConnectionConfig.parse(input.config ?? {})
  return prisma.$transaction(async (tx) => {
    const integration = await createIntegrationInTx(tx, companyId, input, encryptionKey)
    await ensureConnection(integration, tx)
    return { integration, helloasso: await setUpHelloAssoBooks(tx, companyId, accounts) }
  }, HELLOASSO_TX_OPTIONS)
}

async function createIntegrationInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  input: CreateIntegrationInput,
  encryptionKey: string,
): Promise<IntegrationView> {
  const { provider } = input
  const storedCredentials = sealCredentials(provider, input.credentials, encryptionKey, companyId)
  const hasSecret = SECRET_FIELDS[provider].some((field) => typeof storedCredentials[field] === 'string')
  const features = [...new Set(input.features ?? [])]
  const helloAsso = provider === 'HELLOASSO' ? HelloAssoConnectionConfig.parse(input.config ?? {}) : null
  const config = provider === 'STRIPE' ? StripeConnectionConfig.parse(input.config ?? {}) : helloAsso

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kledg:integration:${companyId}:${provider}`}))`
  // One connection per provider and company: edit the existing one instead
  const existing = await tx.integration.count({ where: { companyId, provider, type: 'BANKING' } })
  if (existing > 0) {
    throw new ConflictError(
      `${BANK_PROVIDER_LABELS[provider] ?? provider} est déjà connecté pour cette société : modifiez la connexion existante.`,
    )
  }
  if (helloAsso) {
    await assertHelloAssoConnectable(tx, companyId, helloAsso)
    // A renewed connection has read nothing yet: its first read goes back before the cutover again (sync.ts)
    await tx.bankAccount.updateMany({ where: { bankConnection: { companyId, provider } }, data: { lastSyncedAt: null } })
  }
  return tx.integration.create({
    data: {
      companyId,
      provider,
      type: 'BANKING',
      name: input.name ?? BANK_PROVIDER_LABELS[provider] ?? provider,
      credentials: storedCredentials as Prisma.InputJsonValue,
      credentialsEncrypted: hasSecret,
      status: 'active',
      ...(config ? { config } : {}),
      featureConfigs: { create: features.map((feature) => ({ feature, enabled: true })) },
    },
    select: INTEGRATION_SELECT,
  })
}
