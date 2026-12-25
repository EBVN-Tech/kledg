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
 *    one. On a reconnection, the account chosen replaces the one of the rule.
 *
 * Both steps are idempotent: running them again creates nothing new. Both run
 * in the transaction that creates the connection (connectHelloAsso,
 * lib/integrations/create-integration.service.ts): it succeeds or fails whole.
 */

import type { Prisma } from '@prisma/client'
import { ConflictError, ValidationError } from '@/lib/accounting/errors'
import { todayParis } from '@/lib/accounting/entry-date'
import { ensureAccounts } from '@/lib/accounting/fiscal-year-closure/ledger'
import { prisma } from '@/lib/prisma'
import { createRule, listRules, updateRuleInTx, type RuleWithDetails } from '@/lib/transactions/manage-rules.service'
import { formatIsoDateFr, toIsoDateUtc } from '@/lib/utils/date'
import { CUTOVER_AFTER_TODAY_MESSAGE, cutoverDateIn } from '@/lib/banking/providers/helloasso/config'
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
 * The checks of a cutover date that need nothing from HelloAsso: HelloAsso is
 * for associations, and the cutover is a day of an open fiscal year, today in
 * Paris at the latest, that does not change once lines are stored (`frozen`).
 * Returns the open fiscal years.
 */
export async function assertHelloAssoDateAllowed(tx: Prisma.TransactionClient, companyId: string, cutoverDate: string) {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { legalType: true } })
  if (company?.legalType !== 'ASSOCIATION') throw new ConflictError('HelloAsso ne se connecte qu’à une association.')

  const frozen = await frozenCutover(tx, companyId)
  if (frozen && frozen !== cutoverDate) {
    throw new ConflictError(
      `La date de bascule HelloAsso de cette association est le ${formatIsoDateFr(frozen)} et ne change plus\u00a0: des opérations HelloAsso sont déjà enregistrées.`,
    ).withDetails({ field: 'cutoverDate' })
  }

  const years = await tx.fiscalYear.findMany({ where: { companyId, isClosed: false }, select: { id: true, startDate: true, endDate: true } })
  const inOpenYear = years.some((y) => toIsoDateUtc(y.startDate) <= cutoverDate && cutoverDate <= toIsoDateUtc(y.endDate))
  // A frozen date stays valid once its year is closed: it is the only one the association can give
  if (!frozen && !inOpenYear) {
    throw new ValidationError('La date de bascule doit être dans un exercice ouvert.').withDetails({ field: 'cutoverDate' })
  }
  // A donation not paid out yet is booked on 75411; paid out before a later cutover, its payout would book it again
  if (!frozen && cutoverDate > todayParis()) {
    throw new ValidationError(CUTOVER_AFTER_TODAY_MESSAGE).withDetails({ field: 'cutoverDate' })
  }
  return { frozen: frozen !== null, years }
}

/**
 * Refuses a connection Kledg could not book: the checks of its cutover date
 * above, and every account chosen for a type of payment exists in each open
 * year (its rule resolves the code in the fiscal year of the payment).
 */
export async function assertHelloAssoConnectable(tx: Prisma.TransactionClient, companyId: string, config: HelloAssoConnectionConfig): Promise<void> {
  const { years } = await assertHelloAssoDateAllowed(tx, companyId, config.cutoverDate)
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
 * name (null without an open fiscal year, or without a free code). Runs in
 * `tx`, or in a transaction of its own.
 */
export async function ensureHelloAssoLedgerAccount(companyId: string, tx?: Prisma.TransactionClient): Promise<string | null> {
  if (!tx) return prisma.$transaction((own) => ensureHelloAssoLedgerAccount(companyId, own))
  const years = await tx.fiscalYear.findMany({ where: { companyId, isClosed: false }, select: { id: true } })
  if (years.length === 0) return null
  const existing = await tx.account.findMany({
    where: { companyId, fiscalYearId: { in: years.map((y) => y.id) }, code: { startsWith: '4671' } },
    select: { code: true, label: true },
  })
  const taken = new Set(existing.filter((a) => a.label.trim().toLowerCase() !== LEDGER_LABEL.toLowerCase()).map((a) => a.code))
  const code = Array.from({ length: 100 }, (_, n) => `467${100 + n}`).find((candidate) => !taken.has(candidate))
  if (!code) return null
  for (const year of years) await ensureAccounts(tx, companyId, year.id, [{ code, label: LEDGER_LABEL }])
  return code
}

/** Puts `accountCode` on the only entry line of a rule, the rest of the rule unchanged. */
async function setRuleAccount(tx: Prisma.TransactionClient, companyId: string, rule: RuleWithDetails, accountCode: string): Promise<void> {
  const [line] = rule.entryLines
  await updateRuleInTx(tx, companyId, rule.id, {
    description: rule.description,
    defaultVatAccountCode: rule.defaultVatAccountCode,
    conditions: rule.conditions,
    entryLines: [{ ...line, accountCode, amountValue: line.amountValue?.toNumber(), vatRate: line.vatRate?.toNumber() }],
  })
}

/**
 * Adds the rules the company does not have yet, and puts the account chosen
 * for a type on the rule that already books it (a reconnection). A rule the
 * treasurer gave several lines is theirs: left as it is and returned in
 * `kept`, like several rules of a type none of which Kledg named, and a rule
 * with Kledg's name once no rule is on the type. Donations have no choice, so
 * their rule is never changed.
 */
async function installHelloAssoRules(tx: Prisma.TransactionClient, companyId: string, accounts: HelloAssoConnectionConfig['accounts']) {
  const existing = await listRules(companyId, tx)
  const added: string[] = []
  const kept: string[] = []
  const codes: Partial<Record<PaymentKind, string>> = { ...accounts, donation: DONATION_ACCOUNT }
  for (const [kind, name] of Object.entries(RULE_NAMES) as Array<[PaymentKind, string]>) {
    const accountCode = codes[kind]
    if (!accountCode) continue
    const operationType = `helloasso.${kind}`
    const ofType = existing.filter((rule) => rule.conditions.some((c) => c.conditionType === 'operationType' && c.value === operationType))
    if (ofType.length === 0 && !existing.some((rule) => rule.name === name)) {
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
      }, tx)
      added.push(name)
      continue
    }
    if (kind === 'donation') continue
    const rule = ofType.find((r) => r.name === name) ?? (ofType.length === 1 ? ofType[0] : undefined)
    if (!rule) kept.push(...(ofType.length > 0 ? ofType.map((r) => r.name) : [name]))
    else if (rule.entryLines.length !== 1) kept.push(rule.name)
    else if (rule.entryLines[0].accountCode !== accountCode) await setRuleAccount(tx, companyId, rule, accountCode)
  }
  return { added, kept }
}

/** Both steps, in the transaction that saves the HelloAsso connection. */
export async function setUpHelloAssoBooks(tx: Prisma.TransactionClient, companyId: string, accounts: HelloAssoConnectionConfig['accounts']) {
  const ledgerAccountCode = await ensureHelloAssoLedgerAccount(companyId, tx)
  return { ledgerAccountCode, rules: await installHelloAssoRules(tx, companyId, accounts) }
}
