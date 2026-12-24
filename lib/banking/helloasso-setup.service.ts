/**
 * What Kledg checks and sets up when an association connects HelloAsso.
 *
 * 1. The HelloAsso account in every open fiscal year: 467100 "HelloAsso"
 *    (PCG 467 "Divers comptes débiteurs et produits à recevoir": what
 *    HelloAsso owes the association until it pays out). A code used by an
 *    account of another name is skipped for the next one (467101...). The
 *    account of the connection is mapped to it by the sync.
 * 2. One automatic rule per type of payment: donations on 75411 "Dons
 *    manuels" (ANC 2018-06, art. 320-2) with their donation source, the other
 *    types on the account the treasurer chose, and no rule for a type without
 *    one.
 *
 * Both steps are idempotent: running them again creates nothing new.
 */

import type { Prisma } from '@prisma/client'
import { ConflictError, ValidationError } from '@/lib/accounting/errors'
import { todayParis } from '@/lib/accounting/entry-date'
import { ensureAccounts } from '@/lib/accounting/fiscal-year-closure/ledger'
import { prisma } from '@/lib/prisma'
import { createRule } from '@/lib/transactions/manage-rules.service'
import { formatIsoDateFr, toIsoDateUtc } from '@/lib/utils/date'
import { cutoverDateIn } from '@/lib/banking/providers/helloasso/provider'
import type { HelloAssoConnectionConfig } from '@/lib/integrations/create-integration.service'

const LEDGER_LABEL = 'HelloAsso'
const DONATION_ACCOUNT = '75411'

/** Above "Versements HelloAsso" (10): a line of the HelloAsso account is booked by the rule of its type. */
const RULE_PRIORITY = 20

const RULE_NAMES = {
  donation: 'Dons HelloAsso',
  membership: 'Adhésions HelloAsso',
  event: 'Billetterie HelloAsso',
  shop: 'Boutique HelloAsso',
  other: 'Autres paiements HelloAsso',
} as const
type PaymentKind = keyof typeof RULE_NAMES

/**
 * The cutover date the stored HelloAsso lines were read with, null without any.
 * It is written once: those lines and the payouts already settled depend on it.
 */
async function frozenCutover(tx: Prisma.TransactionClient, companyId: string): Promise<string | null> {
  const line = await tx.bankTransaction.findFirst({
    where: { bankAccount: { bankConnection: { companyId, provider: 'HELLOASSO' } } },
    select: { bankAccount: { select: { providerData: true } } },
  })
  return cutoverDateIn(line?.bankAccount.providerData)
}

/**
 * Refuses a connection Kledg could not book: HelloAsso is for associations,
 * the cutover is a day of an open fiscal year, today in Paris at the latest,
 * and does not change once lines are stored, and every account chosen for a
 * type of payment exists in each open year (its rule resolves the code in the
 * fiscal year of the payment).
 */
export async function assertHelloAssoConnectable(tx: Prisma.TransactionClient, companyId: string, config: HelloAssoConnectionConfig): Promise<void> {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (company?.legalType !== 'ASSOCIATION') throw new ConflictError('HelloAsso ne se connecte qu’à une association.')

  const frozen = await frozenCutover(tx, companyId)
  if (frozen && frozen !== config.cutoverDate) {
    throw new ConflictError(
      `La date de bascule HelloAsso de cette association est le ${formatIsoDateFr(frozen)} et ne change plus\u00a0: des opérations HelloAsso sont déjà enregistrées.`,
    )
  }

  const years = await tx.fiscalYear.findMany({ where: { companyId, isClosed: false }, select: { id: true, startDate: true, endDate: true } })
  const inOpenYear = years.some((y) => toIsoDateUtc(y.startDate) <= config.cutoverDate && config.cutoverDate <= toIsoDateUtc(y.endDate))
  // A frozen date stays valid once its year is closed: it is the only one the association can give
  if (!frozen && !inOpenYear) throw new ValidationError('La date de bascule doit être dans un exercice ouvert.')
  // A donation not paid out yet is booked on 75411; paid out before a later cutover, its payout would book it again
  if (!frozen && config.cutoverDate > todayParis()) {
    throw new ValidationError("La date de bascule ne peut pas être après aujourd'hui\u00a0: choisissez aujourd'hui ou une date passée.")
  }

  const codes = [...new Set(Object.values(config.accounts).filter((code): code is string => !!code))]
  if (codes.length === 0) return
  const found = await tx.account.findMany({
    where: { companyId, fiscalYearId: { in: years.map((y) => y.id) }, code: { in: codes } },
    select: { code: true },
  })
  const missing = codes.filter((code) => found.filter((account) => account.code === code).length < years.length)
  if (missing.length > 0) {
    throw new ValidationError(`Ces comptes n'existent pas dans chaque exercice ouvert\u00a0: ${missing.join(', ')}. Choisissez des comptes du plan comptable.`)
  }
}

/**
 * Creates the HelloAsso account in every open fiscal year and returns its
 * code, the first of 467100 to 467199 that no open year holds under another
 * name (null without an open fiscal year, or without a free code).
 */
export async function ensureHelloAssoLedgerAccount(companyId: string): Promise<string | null> {
  const years = await prisma.fiscalYear.findMany({ where: { companyId, isClosed: false }, select: { id: true } })
  if (years.length === 0) return null
  const existing = await prisma.account.findMany({
    where: { companyId, fiscalYearId: { in: years.map((y) => y.id) }, code: { startsWith: '4671' } },
    select: { code: true, label: true },
  })
  const taken = new Set(existing.filter((a) => a.label.trim().toLowerCase() !== LEDGER_LABEL.toLowerCase()).map((a) => a.code))
  const code = Array.from({ length: 100 }, (_, n) => `467${100 + n}`).find((candidate) => !taken.has(candidate))
  if (!code) return null
  await prisma.$transaction(async (tx) => {
    for (const year of years) await ensureAccounts(tx, companyId, year.id, [{ code, label: LEDGER_LABEL }])
  })
  return code
}

/**
 * Adds the rules the company does not have yet and returns their names. A rule
 * with the same name, or already matching the same type, is left as it is.
 */
async function installHelloAssoRules(companyId: string, accounts: HelloAssoConnectionConfig['accounts']): Promise<string[]> {
  const existing = await prisma.transactionRule.findMany({
    where: { companyId },
    select: { name: true, conditions: { where: { conditionType: 'operationType' }, select: { value: true } } },
  })
  const added: string[] = []
  const codes: Partial<Record<PaymentKind, string>> = { ...accounts, donation: DONATION_ACCOUNT }
  for (const [kind, name] of Object.entries(RULE_NAMES) as Array<[PaymentKind, string]>) {
    const accountCode = codes[kind]
    const operationType = `helloasso.${kind}`
    if (!accountCode || existing.some((rule) => rule.name === name || rule.conditions.some((c) => c.value === operationType))) continue
    await createRule(companyId, {
      name,
      priority: RULE_PRIORITY,
      autoCreate: true,
      journalCode: 'BQ',
      donationSource: kind === 'donation' ? 'helloasso' : null,
      conditions: [
        { conditionType: 'side', operator: 'equals', value: 'credit' },
        { conditionType: 'operationType', operator: 'equals', value: operationType },
      ],
      entryLines: [{ accountCode, lineType: 'auto', amountType: 'full' }],
    })
    added.push(name)
  }
  return added
}

/** Both steps, run once the HelloAsso connection is saved. */
export async function setUpHelloAssoBooks(companyId: string, accounts: HelloAssoConnectionConfig['accounts']) {
  const ledgerAccountCode = await ensureHelloAssoLedgerAccount(companyId)
  return { ledgerAccountCode, rules: { added: await installHelloAssoRules(companyId, accounts) } }
}
