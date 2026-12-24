import { NextResponse } from 'next/server'
import { companyRoute, fromBody, fromQuery } from '@/lib/api/route'
import { listIntegrations } from '@/lib/integrations/list-integrations.service'
import { CreateIntegrationSchema, HelloAssoConnectionConfig, createIntegration } from '@/lib/integrations/create-integration.service'
import { guardBankConnect } from '@/lib/banking/guard'
import { setUpStripeBooks, stripeBalanceAccountOf } from '@/lib/banking/stripe-setup.service'
import { setUpHelloAssoBooks } from '@/lib/banking/helloasso-setup.service'
import { assertHelloAssoCutover } from '@/lib/banking/helloasso-cutover.service'
import { HelloAssoProvider } from '@/lib/banking/providers/helloasso/provider'

/**
 * GET /api/integrations?companyId= - Liste les intégrations d'une société.
 * The stored credentials are never returned.
 */
export const GET = companyRoute(
  { company: fromQuery(), permission: { banking: ['read'] } },
  async ({ companyId }) => NextResponse.json({ integrations: await listIntegrations(companyId) }),
)

/**
 * POST /api/integrations: creates a Qonto, Ponto, Stripe or HelloAsso connection (Stripe and HelloAsso with their
 * rules and their ledger account, lib/banking/stripe-setup.service.ts and helloasso-setup.service.ts).
 * Body: { companyId, provider, type: 'BANKING', name?, credentials, features?, config? }.
 * A new HelloAsso cutover date is checked first (lib/banking/helloasso-cutover.service.ts).
 * The credentials are checked first by POST /api/integrations/verify.
 */
export const POST = companyRoute(
  { company: fromBody(), permission: { banking: ['manage'] }, body: CreateIntegrationSchema },
  async ({ request, companyId, user, body }) => {
    // Instance policy, same origin, bank API rate limit (as every bank connection).
    await guardBankConnect(request, companyId, user)
    // Reads HelloAsso, so before the transaction that creates the connection
    if (body.provider === 'HELLOASSO') {
      const { cutoverDate } = HelloAssoConnectionConfig.parse(body.config)
      const { clientId, clientSecret } = body.credentials
      await assertHelloAssoCutover(companyId, new HelloAssoProvider({ clientId, clientSecret }, body.config), cutoverDate)
    }
    const integration = await createIntegration(companyId, body)
    // HelloAsso and Stripe: their ledger account and their rules, before the first sync maps the account
    if (body.provider === 'HELLOASSO') {
      const helloasso = await setUpHelloAssoBooks(companyId, HelloAssoConnectionConfig.parse(body.config).accounts)
      return NextResponse.json({ integration, helloasso })
    }
    if (body.provider !== 'STRIPE') return NextResponse.json({ integration })
    const stripe = await setUpStripeBooks(companyId, stripeBalanceAccountOf(body.config))
    return NextResponse.json({ integration, stripe })
  },
)
