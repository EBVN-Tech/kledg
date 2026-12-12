/**
 * The two assignment rules a new association starts with: every bank transfer
 * it receives is a donation (source `transfer`, with its issuer), except a
 * HelloAsso payout, which is one donation of source `helloasso`. Both book the
 * whole amount to 75411 "Dons manuels" (ANC 2018-06, art. 320-2), credits
 * only. Owner decision on KL-11 (2026-12-12): an association has no other
 * revenue by transfer. The rules are ordinary rules: the treasurer can edit,
 * disable or delete them. A company that is not an association gets none, and
 * associations created before these rules existed are not given any.
 *
 * Entries stay drafts a person validates (`autoCreate` applies the rule at
 * the refresh, it never validates).
 */

import { prisma } from '@/lib/prisma'
import { createRule, type RuleInput } from './manage-rules.service'

export const TRANSFER_RULE_NAME = 'Dons par virement'
export const HELLOASSO_RULE_NAME = 'Versements HelloAsso'

/**
 * A received transfer label of La Banque Postale: "VIREMENT DE ..." or
 * "VIREMENT INSTANTANE DE ...", with or without an issuer (the preset's
 * LA_BANQUE_POSTALE_TRANSFER_PATTERN reads the issuer, this one only tells it
 * is a transfer: that pattern needs a lookahead, which rule regexes refuse,
 * rule-regex.ts). Case-insensitive like every rule regex.
 */
export const TRANSFER_LABEL_PATTERN = '^VIREMENT (?:INSTANTANE )?DE(?: |$)'

/** Substring of the label of a HelloAsso payout ("... HelloAssoPay ... HELLOASSO ..."). Rule conditions ignore case. */
export const HELLOASSO_LABEL_KEYWORD = 'helloasso'

type DefaultDonationRule = RuleInput & Required<Pick<RuleInput, 'name' | 'enabled' | 'autoCreate' | 'priority' | 'journalCode' | 'conditions' | 'entryLines'>> & {
  donationSource: NonNullable<RuleInput['donationSource']>
}

const CREDIT_ONLY = { conditionType: 'side', operator: 'equals', value: 'credit' } as const
const DONATION_LINE = { accountCode: '75411', lineType: 'auto', amountType: 'full' } as const

export const DEFAULT_DONATION_RULES: readonly DefaultDonationRule[] = [
  {
    name: TRANSFER_RULE_NAME,
    description: 'Tout virement reçu est un don (source : virement). Les versements HelloAsso ont leur propre règle.',
    donationSource: 'transfer',
    enabled: true,
    autoCreate: true,
    priority: 0,
    journalCode: 'BQ',
    conditions: [CREDIT_ONLY, { conditionType: 'label', operator: 'regex', value: TRANSFER_LABEL_PATTERN }],
    entryLines: [DONATION_LINE],
  },
  {
    // Higher priority: a HelloAsso payout also starts with "VIREMENT DE" and must not be taken for a transfer donation.
    name: HELLOASSO_RULE_NAME,
    description: 'Un versement HelloAsso est un seul don (source : HelloAsso).',
    donationSource: 'helloasso',
    enabled: true,
    autoCreate: true,
    priority: 10,
    journalCode: 'BQ',
    conditions: [CREDIT_ONLY, { conditionType: 'label', operator: 'contains', value: HELLOASSO_LABEL_KEYWORD }],
    entryLines: [DONATION_LINE],
  },
]

/**
 * Creates the default donation rules the company does not have yet (same name
 * and donation source), through createRule so its checks apply (association
 * only). Running it twice changes nothing. Returns the names it created.
 */
export async function ensureDefaultDonationRules(companyId: string): Promise<string[]> {
  const existing = await prisma.transactionRule.findMany({ where: { companyId, donationSource: { not: null } }, select: { name: true, donationSource: true } })
  const created: string[] = []
  for (const rule of DEFAULT_DONATION_RULES) {
    if (existing.some((e) => e.name === rule.name && e.donationSource === rule.donationSource)) continue
    await createRule(companyId, { ...rule, conditions: [...rule.conditions], entryLines: [...rule.entryLines] })
    created.push(rule.name)
  }
  return created
}
