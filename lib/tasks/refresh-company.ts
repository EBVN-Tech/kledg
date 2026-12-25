import { EURO_ACCOUNT_TRANSACTION_WHERE, POSTABLE_TRANSACTION_WHERE } from '@/lib/banking/postable'
import { PARTIAL_REFUND_OPERATION_TYPE, REFUND_OPERATION_TYPE } from '@/lib/banking/providers/helloasso/map'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { getEncryptionKey } from '@/lib/crypto/encryption-key'
import { handleError } from '@/lib/accounting/errors'
import { errorReason } from '@/lib/banking/errors'
import { plural } from '@/lib/utils/plural'
import { pickRule } from '@/lib/transactions/rule-matcher'
import { ApprovedStateChangedError } from '@/lib/approved-state/guard'
import type { HelloAssoPayoutsOutcome } from '@/lib/banking/helloasso-payouts.service'
import type { HelloAssoRefundsOutcome } from '@/lib/banking/helloasso-refunds.service'

export interface RefreshCompanyResult {
  bankSync: { success: boolean; message: string; accountsSynced: number }
  rulesExecution: {
    success: boolean
    message: string
    /** Transactions reconciled by a rule (entry created). */
    transactionsProcessed: number
    /** Rule applications that failed: nothing was created for these transactions. */
    transactionsFailed: number
    /** Reconciled meanwhile (another run or a user): skipped. */
    transactionsSkipped: number
    /** First failures, for the toast and the logs. */
    failures: Array<{ transactionId: string; error: string }>
  }
}

const MAX_REPORTED_FAILURES = 10

/** A HelloAsso refund reverses the entry of its payment or waits for the treasurer: no rule books it. */
const NOT_A_HELLOASSO_REFUND_WHERE = {
  OR: [{ operationType: null }, { operationType: { notIn: [REFUND_OPERATION_TYPE, PARTIAL_REFUND_OPERATION_TYPE] } }],
}

const RULE_FAILED = "Impossible d'appliquer la règle : une erreur inattendue est survenue."
const RULES_FAILED = 'une erreur inattendue a interrompu les règles. Réessayez dans quelques minutes.'

/**
 * The message of a failure, safe to show: Kledg's typed errors keep their
 * French message, anything else (database, library, bug) becomes `fallback`.
 * The result reaches the client, so a raw `error.message` never does; the
 * detail is logged by handleError.
 */
function userMessage(error: unknown, fallback: string): string {
  const { message, statusCode } = handleError(error)
  return statusCode >= 500 ? fallback : message
}

/**
 * Body of POST /api/tasks/refresh: how many days of bank history to sync
 * (refreshCompany caps it at 730), the default window when absent.
 */
export const RefreshCompanyBodySchema = z
  .object({ maxDays: z.number({ error: 'Le nombre de jours doit être un nombre' }).int().positive().optional() })
  .optional()
  .default({})

/** French summary of a rules run. */
export function rulesExecutionMessage(processed: number, failed: number): string {
  const done = `${plural(processed, 'transaction traitée', 'transactions traitées')}`
  return failed > 0 ? `${done}, ${failed} en échec` : done
}

export async function refreshCompany(
  companyId: string,
  maxDaysParam?: number
): Promise<RefreshCompanyResult> {
  const maxDays =
    typeof maxDaysParam === 'number' && maxDaysParam > 0
      ? Math.min(maxDaysParam, 730)
      : 30

  const results: RefreshCompanyResult = {
    bankSync: { success: false, message: '', accountsSynced: 0 },
    rulesExecution: {
      success: false,
      message: '',
      transactionsProcessed: 0,
      transactionsFailed: 0,
      transactionsSkipped: 0,
      failures: [],
    },
  }

  // Step 1: Sync bank accounts
  try {
    const encryptionKey = getEncryptionKey()
    if (!encryptionKey) {
      throw new Error('Encryption key not configured')
    }

    // A read-only company is not synced (issue #15, lib/banking/sync-pause.ts).
    const { bankSyncPause, bankSyncPausedMessage } = await import('@/lib/banking/sync-pause')
    const pause = await bankSyncPause(companyId)

    const integrations = pause ? [] : await prisma.integration.findMany({
      where: {
        companyId,
        status: 'active',
        type: 'BANKING',
      },
      include: {
        resources: {
          where: { shouldSync: true, resourceType: 'bank_account' },
        },
      },
    })

    let accountsSynced = 0
    for (const integration of integrations) {
      try {
        const { syncIntegration } = await import('@/lib/integrations/sync')
        const { IntegrationFeature } = await import('@/lib/integrations/types')

        const syncResult = await syncIntegration(
          integration.id,
          encryptionKey,
          [IntegrationFeature.BANKING_ACCOUNTS, IntegrationFeature.BANKING_TRANSACTIONS],
          { maxDays }
        )

        if (syncResult.success) {
          accountsSynced += integration.resources.length
        }
      } catch (error) {
        logger.error(`Error syncing integration ${integration.id}:`, error)
      }
    }

    results.bankSync = pause
      ? { success: false, message: bankSyncPausedMessage(pause), accountsSynced: 0 }
      : {
          success: accountsSynced > 0,
          message: `${plural(accountsSynced, 'compte synchronisé', 'comptes synchronisés')}`,
          accountsSynced,
        }
  } catch (error) {
    logger.error(`Bank sync failed for company ${companyId}:`, error)
    results.bankSync = {
      success: false,
      message: `Erreur lors de la synchronisation : ${errorReason(error)}`,
      accountsSynced: 0,
    }
  }

  // Step 2 first books the Stripe payments without invoice (Checkout,
  // Payment Links) whose tax Stripe computed with that tax, by rate and
  // country (#190), before the "Paiements reçus sur Stripe" rule would book
  // them at 20 %. It also reads the tax of the payments a payout line sums,
  // which the next step books with the line.
  try {
    const stripeConnected = await prisma.integration.count({ where: { companyId, provider: 'STRIPE', status: 'active', type: 'BANKING' } })
    if (stripeConnected > 0) {
      const { stripeClientFor } = await import('@/lib/invoices/import-stripe-invoices.service')
      const { bookStripeTaxPayments } = await import('@/lib/invoices/stripe-tax-payments.service')
      await bookStripeTaxPayments(companyId, await stripeClientFor(companyId))
    }
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`Stripe tax payments failed for company ${companyId}:`, error)
  }

  // Then the Stripe payments of the invoices imported from Stripe against
  // their invoice (customer account, #189), so no rule books them as a sale,
  // and the payout lines. A failure here never stops the rules.
  try {
    const { bookStripeInvoicePayments } = await import('@/lib/invoices/stripe-payments.service')
    await bookStripeInvoicePayments(companyId)
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`Stripe invoice payments failed for company ${companyId}:`, error)
  }

  // And the HelloAsso payouts received at the bank from the cutover on, which
  // settle the HelloAsso account before a donation rule would see them.
  let helloAssoPayouts: HelloAssoPayoutsOutcome = { booked: 0, failures: [], waiting: [] }
  try {
    const { bookHelloAssoPayouts } = await import('@/lib/banking/helloasso-payouts.service')
    helloAssoPayouts = await bookHelloAssoPayouts(companyId)
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`HelloAsso payouts failed for company ${companyId}:`, error)
  }

  // Then the payments refunded on HelloAsso, each cancelling its validated entry.
  let helloAssoRefunds: HelloAssoRefundsOutcome = { booked: 0, failures: [] }
  try {
    const { bookHelloAssoRefunds } = await import('@/lib/banking/helloasso-refunds.service')
    helloAssoRefunds = await bookHelloAssoRefunds(companyId)
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`HelloAsso refunds failed for company ${companyId}:`, error)
  }

  // Step 2: apply the rules marked "Créer automatiquement l'écriture" to the
  // unreconciled transactions of the active fiscal year, and of every open year
  // for the HelloAsso account. The other rules stay suggestions in the
  // Rapprochement queue (lib/transactions/rule-matcher.ts).
  try {
    const { loadRuleMatcher } = await import('@/lib/transactions/rule-service')
    const { applyRule } = await import('@/lib/transactions/rule-executor')
    const { getActiveFiscalYear } = await import('@/lib/accounting/fiscal-year-utils')
    const { startOfDay, endOfDay } = await import('@/lib/utils/date')

    const activeFiscalYear = await getActiveFiscalYear(companyId)
    const openFiscalYears = await prisma.fiscalYear.findMany({
      where: { companyId, isClosed: false },
      select: { startDate: true, endDate: true },
    })
    const datedIn = ({ startDate, endDate }: { startDate: Date; endDate: Date }) => ({
      date: { gte: startOfDay(startDate), lte: endOfDay(endDate) },
    })
    // HelloAsso payments are booked in every open year, like their payouts:
    // each operation belongs to the year of its date (Code de commerce art.
    // L123-12 and L123-13). The other banks stay on the active year.
    const periodFilter = [
      { bankAccount: { bankConnection: { provider: { not: 'HELLOASSO' as const } } }, ...(activeFiscalYear && datedIn(activeFiscalYear)) },
      ...openFiscalYears.map((year) => ({ bankAccount: { bankConnection: { provider: 'HELLOASSO' as const } }, ...datedIn(year) })),
    ]

    const transactions = await prisma.bankTransaction.findMany({
      where: {
        bankAccount: {
          bankConnection: {
            companyId,
          },
        },
        reconciled: false,
        // A payout that waits or could not be booked is left in the queue, not to another rule
        id: { notIn: [...helloAssoPayouts.waiting, ...helloAssoPayouts.failures.map((failure) => failure.transactionId)] },
        // Pending, declined or reversed operations are never posted (#118)
        AND: [POSTABLE_TRANSACTION_WHERE, EURO_ACCOUNT_TRANSACTION_WHERE, NOT_A_HELLOASSO_REFUND_WHERE],
        OR: periodFilter,
      },
      include: {
        bankAccount: { select: { name: true, iban: true } },
      },
    })

    // Rules are read once for the run, not once per transaction
    const matchRules = transactions.length > 0 ? await loadRuleMatcher(companyId) : () => []
    let processed = helloAssoPayouts.booked + helloAssoRefunds.booked
    let failed = 0
    let skipped = 0
    const failures: Array<{ transactionId: string; error: string }> = []
    const recordFailure = (transactionId: string, error: string) => {
      failed++
      if (failures.length < MAX_REPORTED_FAILURES) failures.push({ transactionId, error })
    }
    for (const failure of [...helloAssoPayouts.failures, ...helloAssoRefunds.failures]) recordFailure(failure.transactionId, failure.error)
    for (const transaction of transactions) {
      try {
        const rule = pickRule(matchRules(transaction).filter((match) => match.autoCreate))
        if (rule) {
          const result = await applyRule(rule.ruleId, transaction.id, companyId)
          if (result.success) processed++
          else if (result.status === 409) skipped++
          else recordFailure(transaction.id, result.error || "Impossible d'appliquer la règle")
        }
      } catch (error) {
        // The rules approved for an MCP run changed: the run stops (KLEDG-R3-MCP-01).
        if (error instanceof ApprovedStateChangedError) throw error
        logger.error(`Error processing transaction ${transaction.id}:`, error)
        recordFailure(transaction.id, userMessage(error, RULE_FAILED))
      }
    }
    if (failed > 0) {
      logger.warn(`Rules execution: ${failed} failure(s) for company ${companyId}`, { failures })
    }

    results.rulesExecution = {
      success: true,
      message: rulesExecutionMessage(processed, failed),
      transactionsProcessed: processed,
      transactionsFailed: failed,
      transactionsSkipped: skipped,
      failures,
    }
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`Rules execution failed for company ${companyId}:`, error)
    results.rulesExecution = {
      success: false,
      message: `Erreur lors de l'exécution des règles : ${userMessage(error, RULES_FAILED)}`,
      transactionsProcessed: 0,
      transactionsFailed: 0,
      transactionsSkipped: 0,
      failures: [],
    }
  }

  // Last, each HelloAsso payout is lettered with the payments it contains, once
  // every entry of the group is validated.
  try {
    const { settleHelloAssoPayouts } = await import('@/lib/banking/helloasso-lettering.service')
    await settleHelloAssoPayouts(companyId)
  } catch (error) {
    if (error instanceof ApprovedStateChangedError) throw error
    logger.error(`HelloAsso lettering failed for company ${companyId}:`, error)
  }

  return results
}
