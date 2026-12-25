/**
 * The bank connection of an integration, the row the Banque page lists: one
 * per company and provider, linked to the integration holding the
 * credentials. The first sync creates it, or the connection itself when it
 * must show before any read (create-integration.service.ts, HelloAsso).
 * Ensuring it reactivates a disconnected one: every caller holds an active
 * integration, which disconnecting deletes.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { BankProviderId } from '@/lib/banking/providers/types'

export async function ensureConnection(
  integration: { id: string; companyId: string; provider: string; credentials?: Prisma.JsonValue },
  db: Prisma.TransactionClient = prisma,
) {
  const provider = integration.provider as BankProviderId
  const login = (integration.credentials as Record<string, unknown> | null | undefined)?.login
  return db.bankConnection.upsert({
    where: { companyId_provider: { companyId: integration.companyId, provider } },
    update: { integrationId: integration.id, status: 'active' },
    create: {
      companyId: integration.companyId,
      provider,
      integrationId: integration.id,
      login: typeof login === 'string' ? login : '',
    },
    select: { id: true },
  })
}
