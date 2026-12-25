/**
 * Read tools of the bank feeds: get_bank_sync_status, for the monthly
 * closing, and list_helloasso_payouts (the rule of GET
 * /api/banking/helloasso/payouts). get_bank_sync_status has the same rule as GET /api/banking/connections: the company guard
 * with banking:read, then lib/banking/list-bank-connections.service.ts,
 * which never loads credentials. Only the state is returned (provider,
 * status, last synchronization, consent expiry, error), never an IBAN or
 * provider data; the unreconciled transactions are counted per account.
 */

import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import type { CompanyGuard } from '@/lib/mcp/company-access'
import { day, json, run } from '@/lib/mcp/tool-result'
import { READ_ONLY, describeTool } from '@/lib/mcp/tool-meta'
import { listBankConnections } from '@/lib/banking/list-bank-connections.service'
import { bankSyncPause } from '@/lib/banking/sync-pause'
import { listHelloAssoPayouts } from '@/lib/banking/helloasso-lettering.service'
import { fromCents, toCents } from '@/lib/utils/money'

const iso = (d: Date | null) => d?.toISOString() ?? null

export function registerBankingReadTools(server: McpServer, guard: CompanyGuard) {
  server.registerTool(
    'list_helloasso_payouts',
    {
      title: 'Versements HelloAsso',
      description: describeTool({
        summary:
          'Lists the HelloAsso payouts of an association, newest first (100 at most), and where the lettering of each with its payments on account 467 stands: lettered, waiting_transfer (no bank credit of its amount yet), waiting_validation (entries to validate, or a validated group the next refresh letters), cross_year (to letter by hand after the opening entries) or to_check (a payment missing, another amount, two possible credits). expected is what HelloAsso paid out, booked what the entries of its payments hold, received what reached the bank, null when unknown.',
        access: 'read',
        permission: { banking: ['read'] },
        amounts: 'euros',
        units: 'Dates as yyyy-mm-dd.',
        never: 'reads HelloAsso, letters or writes anything (read only).',
      }),
      inputSchema: z.object({ companyId: z.string().describe('Company id, from list_companies.') }),
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        await guard.require(args.companyId, { banking: ['read'] })
        return json(await listHelloAssoPayouts(args.companyId))
      }),
  )

  server.registerTool(
    'get_bank_sync_status',
    {
      title: 'État des synchronisations bancaires',
      description: describeTool({
        summary:
          'State of the bank feeds of a company: each connection (Qonto, Revolut, Ponto, or MANUAL for statement files) with its status, last successful synchronization, last attempt and its error, expiry of the bank consent; each account with its name, whether it is synced, last synchronization and error, balance reported by the bank, and the number of transactions not yet reconciled with the date of the oldest. Also the bank integrations (Qonto, Ponto) with their id for sync_bank_data, status, last synchronization and enabled features, and syncPaused: why the bank sync is paused while the company is read-only (archived, or the instance refuses its writes), else null; it resumes by itself and catches up once the company is writable again. Use it to check that the books are fed up to date before a closing.',
        access: 'read',
        permission: { banking: ['read'] },
        amounts: 'euros',
        units: 'Timestamps as ISO 8601 (UTC), days as yyyy-mm-dd.',
        never: 'synchronizes a bank, returns credentials, IBANs or provider data, or changes a connection.',
      }),
      inputSchema: z.object({ companyId: z.string().describe('Company id, from list_companies.') }),
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        await guard.require(args.companyId, { banking: ['read'] })
        const [connections, open, integrations, pause] = await Promise.all([
          listBankConnections(args.companyId),
          prisma.bankTransaction.groupBy({
            by: ['bankAccountId'],
            where: { bankAccount: { bankConnection: { companyId: args.companyId } }, reconciled: false },
            _count: { _all: true },
            _min: { date: true },
          }),
          // Integrations (sync_bank_data): their state only, never credentials nor provider data.
          prisma.integration.findMany({
            where: { companyId: args.companyId },
            orderBy: { createdAt: 'asc' },
            select: { id: true, provider: true, type: true, name: true, status: true, lastSyncAt: true, featureConfigs: { where: { enabled: true }, select: { feature: true } } },
          }),
          bankSyncPause(args.companyId),
        ])
        const unreconciled = new Map(open.map((row) => [row.bankAccountId, row]))
        return json({
          syncPaused: pause?.reason ?? null,
          connections: connections.map((c) => ({
            id: c.id,
            provider: c.provider,
            status: c.status,
            lastSyncAt: iso(c.lastSyncAt),
            lastSyncAttemptAt: iso(c.lastSyncAttemptAt),
            lastSyncError: c.lastSyncError,
            consentExpiresAt: iso(c.consentExpiresAt),
            accounts: c.bankAccounts
              .filter((a) => !a.supersededById)
              .map((a) => {
                const pending = unreconciled.get(a.id)
                return {
                  id: a.id,
                  name: a.displayName || a.name,
                  currency: a.currency,
                  synced: a.shouldSync,
                  ledgerAccount: a.ledgerAccountCode,
                  lastSyncedAt: iso(a.lastSyncedAt),
                  lastSyncError: a.lastSyncError,
                  consentExpiresAt: iso(a.consentExpiresAt),
                  balance: fromCents(toCents(a.balance) ?? 0),
                  unreconciledTransactions: pending?._count._all ?? 0,
                  oldestUnreconciled: pending?._min.date ? day(pending._min.date) : null,
                }
              }),
          })),
          integrations: integrations.map((i) => ({
            id: i.id,
            provider: i.provider,
            type: i.type,
            name: i.name,
            status: i.status,
            lastSyncAt: iso(i.lastSyncAt),
            features: i.featureConfigs.map((f) => f.feature),
          })),
        })
      }),
  )
}
