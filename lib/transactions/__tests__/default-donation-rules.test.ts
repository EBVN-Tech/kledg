/**
 * The two rules an association gets with its creation (default-donation-rules.ts):
 * their definitions, and what the matcher does with the real anonymized labels of
 * La Banque Postale (fixture of the import tests). A donation is a credit to 75411
 * "Dons manuels" (ANC 2018-06, art. 320-2); an association receives no other
 * revenue by transfer, so every received transfer is a donation, except a
 * HelloAsso payout (owner decision on KL-11, 2026-12-12).
 */

import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { parseStatementFile } from '@/lib/banking/import/parse'
import { LA_BANQUE_POSTALE_TRANSFER_PATTERN } from '@/lib/banking/import/presets'
import { findMatchingRules, pickRule, type MatchableRule, type MatchableTransaction } from '../rule-matcher'
import { compileRulePattern } from '../rule-regex'
import { DEFAULT_DONATION_RULES, HELLOASSO_RULE_NAME, TRANSFER_RULE_NAME } from '../default-donation-rules'

const HELLOASSO_LABEL = 'VIREMENT DE HelloAssoPay QV7L9AAAAAA9G5Y HELLOASSO 3800000 09-11-2026 REFERENCE : 0190000000000002'

const rules: MatchableRule[] = DEFAULT_DONATION_RULES.map((rule, index) => ({
  id: `rule-${index}`,
  name: rule.name,
  priority: rule.priority ?? 0,
  autoCreate: rule.autoCreate ?? false,
  donationSource: rule.donationSource,
  conditions: (rule.conditions ?? []).map((c) => ({ conditionType: c.conditionType, operator: c.operator, value: c.value ?? null, value2: c.value2 ?? null })),
}))

function tx(label: string, side: 'credit' | 'debit'): MatchableTransaction {
  return { label, side, amount: '50.00' } as MatchableTransaction
}

/** Name of the rule the matcher picks for a transaction, null when none matches. */
function pickedRuleName(label: string, side: 'credit' | 'debit'): string | null {
  const picked = pickRule(findMatchingRules(rules, tx(label, side)))
  return picked ? picked.ruleName : null
}

const fixture = new Uint8Array(readFileSync(path.join(__dirname, '../../banking/import/__tests__/fixtures/la-banque-postale-transfers.csv')))

describe('default donation rules: definitions', () => {
  it('defines "Dons par virement" (transfer) and "Versements HelloAsso" (helloasso), enabled, journal BQ, one 75411 credit line for the full amount', () => {
    expect(DEFAULT_DONATION_RULES.map((r) => [r.name, r.donationSource])).toEqual([
      [TRANSFER_RULE_NAME, 'transfer'],
      [HELLOASSO_RULE_NAME, 'helloasso'],
    ])
    expect(TRANSFER_RULE_NAME).toBe('Dons par virement')
    expect(HELLOASSO_RULE_NAME).toBe('Versements HelloAsso')
    for (const rule of DEFAULT_DONATION_RULES) {
      expect(rule.enabled).toBe(true)
      expect(rule.autoCreate).toBe(true)
      expect(rule.journalCode).toBe('BQ')
      expect(rule.entryLines).toEqual([expect.objectContaining({ accountCode: '75411', lineType: 'auto', amountType: 'full' })])
      expect(rule.conditions).toContainEqual({ conditionType: 'side', operator: 'equals', value: 'credit' })
    }
  })

  it('gives the HelloAsso rule a higher priority than the transfer rule', () => {
    const priority = (name: string) => DEFAULT_DONATION_RULES.find((r) => r.name === name)!.priority ?? 0
    expect(priority(HELLOASSO_RULE_NAME)).toBeGreaterThan(priority(TRANSFER_RULE_NAME))
  })

  it('only uses regex conditions the safe matcher accepts', () => {
    for (const rule of DEFAULT_DONATION_RULES) {
      for (const condition of rule.conditions ?? []) {
        if (condition.operator !== 'regex') continue
        expect(compileRulePattern(condition.value!).ok, `${rule.name}: ${condition.value}`).toBe(true)
      }
    }
  })
})

describe('default donation rules: matching received transfers', () => {
  it('matches the real HelloAsso payout label with the HelloAsso rule, not the transfer rule that also matches its prefix', () => {
    const names = findMatchingRules(rules, tx(HELLOASSO_LABEL, 'credit')).map((m) => m.ruleName)
    expect(names.sort()).toEqual([HELLOASSO_RULE_NAME, TRANSFER_RULE_NAME].sort())
    expect(pickedRuleName(HELLOASSO_LABEL, 'credit')).toBe(HELLOASSO_RULE_NAME)
    expect(pickedRuleName('VIREMENT DE HelloAssoPay', 'credit')).toBe(HELLOASSO_RULE_NAME)
  })

  it.each([
    'VIREMENT DE M MARTIN',
    'VIREMENT DE DURAND Virement permanent REFERENCE : 0190000000000001',
    'VIREMENT INSTANTANE DE Sumup Limited DH600000000 SUMUP PID1400000 PAYOUT 091126',
    'VIREMENT INSTANTANE DE',
  ])('matches the received transfer "%s" with the transfer rule', (label) => {
    expect(pickedRuleName(label, 'credit')).toBe(TRANSFER_RULE_NAME)
  })

  it('matches every credit of the La Banque Postale fixture that names an issuer, whatever the rule picked', async () => {
    const result = await parseStatementFile(fixture, { delimiter: ';' })
    const withIssuer = result.transactions.filter((t) => t.amountCents > 0 && LA_BANQUE_POSTALE_TRANSFER_PATTERN.test(t.label))
    expect(withIssuer.length).toBeGreaterThan(5)
    for (const t of withIssuer) {
      expect(pickedRuleName(t.label, 'credit'), t.label).toMatch(new RegExp(`^(${TRANSFER_RULE_NAME}|${HELLOASSO_RULE_NAME})$`))
    }
  })

  it.each([
    'VIREMENT DE M LEROY',
    'VIREMENT INSTANTANE DE Sumup Limited DH600000000',
    'VIREMENT FRAIS HELLOASSO',
    HELLOASSO_LABEL,
    'HELLOASSO',
    'VIREMENT',
  ])('matches neither rule for the debit "%s"', (label) => {
    expect(findMatchingRules(rules, tx(label, 'debit'))).toEqual([])
  })

  it.each(['ACHAT CB SUPERMARCHE 03.11.26', 'PRELEVEMENT SEPA EDF CLIENTS PARTICULIERS', 'CHEQUE 1234567', 'FRAIS DE TENUE DE COMPTE'])(
    'matches neither rule for the credit "%s", which is not a transfer',
    (label) => {
      expect(findMatchingRules(rules, tx(label, 'credit'))).toEqual([])
    },
  )
})
