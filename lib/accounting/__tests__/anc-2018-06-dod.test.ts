/**
 * Definition of Done of the ANC 2018-06 support (epic 1.2, docs/associations.md),
 * checked on the pure parts together: the labels of the accounts an association
 * and a company share (DoD 2), the accounts only an association has (DoD 1 and
 * 3), the allocation of the balances to the statement lines by prefix (DoD 10),
 * the allocation of an excédent (DoD 11) and the source of every account and
 * every statement line (DoD 15). Each part has its own detailed tests (chart:
 * anc-2018-06-overrides.test.ts; statements: lib/reports/statements/__tests__/
 * anc-2018-06-*.test.ts; allocation: result-allocation/__tests__/compute.test.ts).
 * What needs a database (chart creation and re-seeding, the allocation entry)
 * is covered by anc-2018-06-chart.db.test.ts and allocate-result.service.test.ts.
 *
 * Sources: règlement ANC n° 2018-06, art. 320-2 (chart), 331-3 (allocation),
 * 421-1 (balance sheet), 422-1 (income statement); loi du 1er juillet 1901,
 * art. 1 (no distribution).
 */

import { describe, expect, it } from 'vitest'
import { PCG_ACCOUNTS } from '@/lib/accounting/pcg-data'
import { ANC_2018_06_ACCOUNTS, chartAccountsFor, isOptionalChartAccount } from '@/lib/accounting/anc-2018-06-overrides'
import { legalReserveApplies, planAllocation } from '@/lib/accounting/result-allocation/compute'
import { allocateAccounts, type AccountTotals, type StatementLineRule } from '@/lib/reports/statements/allocation'
import { defaultBalanceSheetRules, defaultIncomeStatementRules } from '@/lib/reports/statements/default-rules'
import { statementModelOf } from '@/lib/reports/statements/statement-model'

const VARIANTS = ['complete', 'simplified'] as const

const labelOf = (legalType: string, code: string) => chartAccountsFor(legalType).find((a) => a.code === code)?.label

function account(code: string, debitCents: number, creditCents = 0): AccountTotals {
  return { accountId: `id-${code}`, code, label: code, debitCents, creditCents }
}

describe('DoD 2: the accounts shared by the PCG and the regulation', () => {
  const SHARED = [
    { code: '102', anc: 'Fonds propres sans droit de reprise' },
    { code: '455', anc: 'Partenaires - comptes courants' },
    { code: '754', anc: 'Ressources liées à la générosité du public' },
    { code: '756', anc: 'Cotisations' },
  ]

  it.each(SHARED)('gives $code the label of the regulation to an association', ({ code, anc }) => {
    expect(labelOf('ASSOCIATION', code)).toBe(anc)
  })

  it.each(SHARED)('gives $code the label of the PCG to a company', ({ code, anc }) => {
    const pcgLabel = PCG_ACCOUNTS.find((a) => a.code === code)?.label
    expect(pcgLabel).toBeTruthy()
    expect(pcgLabel).not.toBe(anc)
    for (const legalType of ['SAS', 'SARL', 'SCI']) expect(labelOf(legalType, code)).toBe(pcgLabel)
  })
})

describe('DoD 1 and 3: the accounts of art. 320-2 in the chart of an association', () => {
  const chart = chartAccountsFor('ASSOCIATION')
  const codes = new Set(chart.map((a) => a.code))

  it('has 4681, 75411 and 75412 with the labels of the regulation', () => {
    expect(labelOf('ASSOCIATION', '4681')).toBe('Frais des bénévoles')
    expect(labelOf('ASSOCIATION', '75411')).toBe('Dons manuels')
    expect(labelOf('ASSOCIATION', '75412')).toBe('Abandons de frais par les bénévoles')
  })

  it.each([
    ['19x', '19'],
    ['689x', '689'],
    ['789x', '789'],
    ['86x', '86'],
    ['87x', '87'],
  ])('has the accounts %s, the heading and at least one subdivision', (_label, prefix) => {
    expect(codes.has(prefix)).toBe(true)
    expect(chart.filter((a) => a.code.startsWith(prefix) && a.code !== prefix).length).toBeGreaterThan(0)
  })

  it('has every entry of the regulation, none missing', () => {
    expect(ANC_2018_06_ACCOUNTS.filter((a) => !codes.has(a.code))).toEqual([])
  })

  it('keeps every account of the regulation, class 8 included, when the optional accounts are excluded', () => {
    const left = ANC_2018_06_ACCOUNTS.filter((a) => isOptionalChartAccount(a.code, 'ASSOCIATION'))
    expect(left.map((a) => a.code)).toEqual([])
    expect(isOptionalChartAccount('75411', 'ASSOCIATION')).toBe(false)
    expect(isOptionalChartAccount('4681', 'ASSOCIATION')).toBe(false)
    expect(isOptionalChartAccount('861', 'ASSOCIATION')).toBe(false)
    expect(isOptionalChartAccount('871', 'ASSOCIATION')).toBe(false)
    // The PCG rule is unchanged for a company: class 8 is optional
    expect(isOptionalChartAccount('861', 'SAS')).toBe(true)
  })

  it('leaves the chart of a company as the PCG', () => {
    expect(chartAccountsFor('SAS')).toBe(PCG_ACCOUNTS)
    expect(chartAccountsFor('SAS').some((a) => a.code === '75411')).toBe(false)
  })
})

describe('DoD 15: every account and every statement line names its article', () => {
  it('names an article of the regulation as the source of every overlay entry', () => {
    for (const entry of ANC_2018_06_ACCOUNTS) {
      expect(entry.source, entry.code).toMatch(/^art\. (320-2|131-3)$/)
    }
  })

  it.each(VARIANTS)('names art. 421-1 as the source of every balance sheet line (%s)', (variant) => {
    const rules = defaultBalanceSheetRules(variant, statementModelOf('ASSOCIATION'))
    expect(rules.length).toBeGreaterThan(50)
    for (const rule of rules) {
      expect(rule.notes ?? '', rule.lineLabel).toMatch(/^ANC 2018-06 art\. 421-1/)
    }
  })

  it.each(VARIANTS)('names art. 422-1 as the source of every income statement line (%s)', (variant) => {
    const rules = defaultIncomeStatementRules(variant, false, statementModelOf('ASSOCIATION'))
    expect(rules.length).toBeGreaterThan(50)
    for (const rule of rules) {
      expect(rule.notes ?? '', rule.lineLabel).toMatch(/^ANC 2018-06 art\. 422-1/)
    }
  })

  it('has no such source on the PCG layouts, which keep their own notes', () => {
    const pcg = defaultBalanceSheetRules('complete')
    expect(pcg.some((r) => (r.notes ?? '').startsWith('ANC 2018-06'))).toBe(false)
  })
})

/** The law is read on the first day of the 2026 fiscal year. */
const DAY = '2026-01-01'

describe('DoD 10: the balances of the accounts of an association fall on the line that names them', () => {
  const place = (rules: StatementLineRule[], kind: 'balance-sheet' | 'income-statement', accounts: AccountTotals[]) => {
    const result =
      kind === 'balance-sheet'
        ? allocateAccounts(rules, accounts, kind, { variant: 'complete', asOf: DAY })
        : allocateAccounts(rules, accounts, kind)
    expect(result.unmapped, 'unmapped').toEqual([])
    expect(result.ambiguous, 'ambiguous').toEqual([])
    return result
  }

  it.each(VARIANTS)('takes each balance sheet account once, on its own line (%s)', (variant) => {
    const rules = defaultBalanceSheetRules(variant, 'anc-2018-06')
    const accounts = [account('4681', 1_200_00), account('191', 0, 3_000_00), account('1068', 0, 500_00), account('6891', 0, 0)]
    const result = place(rules, 'balance-sheet', accounts)
    const lineOf = (code: string) => rules.find((r) => r.id === result.allocations.find((a) => a.account.code === code)?.lineId)?.lineLabel
    expect(result.allocations).toHaveLength(3)
    expect(lineOf('191')).toBe('Fonds reportés liés aux legs ou donations')
    expect(lineOf('1068')).toBe("Réserves pour projet de l'entité")
    expect(lineOf('4681')).toBeTruthy()
    // No balance lost nor counted twice
    const placed = result.allocations.reduce((sum, a) => sum + a.account.debitCents - a.account.creditCents, 0)
    expect(placed).toBe(1_200_00 - 3_000_00 - 500_00)
  })

  it.each(VARIANTS)('takes each income statement account once, on its own line (%s)', (variant) => {
    const rules = defaultIncomeStatementRules(variant, false, 'anc-2018-06')
    const accounts = [account('75411', 0, 2_500_00), account('75412', 0, 500_00), account('756', 0, 1_000_00), account('6891', 400_00), account('7891', 0, 700_00)]
    const result = place(rules, 'income-statement', accounts)
    const lineOf = (code: string) => rules.find((r) => r.id === result.allocations.find((a) => a.account.code === code)?.lineId)?.lineLabel
    expect(result.allocations).toHaveLength(5)
    expect(lineOf('756')).toBe('Cotisations')
    expect(lineOf('75411')).toBe('Dons manuels')
    expect(lineOf('7891')).toBe('Utilisations des fonds dédiés')
    expect(lineOf('6891')).toBe('Reports en fonds dédiés')
    const placed = result.allocations.reduce((sum, a) => sum + a.account.debitCents - a.account.creditCents, 0)
    expect(placed).toBe(400_00 - 2_500_00 - 500_00 - 1_000_00 - 700_00)
  })
})

describe('DoD 11: the allocation of an excédent of an association', () => {
  const balances = { resultCents: 100_000, legalReserveCents: 0, capitalCents: 0, retainedEarningsCents: 0, priorLossesCents: 0 }

  it('applies no legal reserve to an association', () => {
    expect(legalReserveApplies('ASSOCIATION', DAY)).toBe(false)
    expect(legalReserveApplies('SAS', DAY)).toBe(true)
  })

  it('puts an excédent to 1068 and 110, without legal reserve nor dividends', () => {
    const plan = planAllocation(balances, { dividendsCents: 0, otherReservesCents: 30_000 }, { legalReserveRequired: false, association: true, asOf: DAY })
    expect(plan.errors).toEqual([])
    expect(plan.lines).toEqual([
      { code: '120', debitCents: 100_000, creditCents: 0 },
      { code: '1068', debitCents: 0, creditCents: 30_000 },
      { code: '110', debitCents: 0, creditCents: 70_000 },
    ])
    expect(plan.lines.some((l) => l.code === '1061' || l.code === '457')).toBe(false)
    expect(plan.legalReserveCents).toBe(0)
    const debit = plan.lines.reduce((sum, l) => sum + l.debitCents, 0)
    const credit = plan.lines.reduce((sum, l) => sum + l.creditCents, 0)
    expect(debit).toBe(credit)
  })

  it('refuses dividends to an association (loi du 1er juillet 1901, art. 1)', () => {
    const plan = planAllocation(balances, { dividendsCents: 10_000, otherReservesCents: 0 }, { legalReserveRequired: false, association: true, asOf: DAY })
    expect(plan.errors.join(' ')).toContain('loi du 1er juillet 1901')
    expect(plan.lines).toEqual([])
  })

  it('puts a déficit to 119 only (owner decision of 2026-12-11)', () => {
    const plan = planAllocation({ ...balances, resultCents: -40_000 }, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: false, association: true, asOf: DAY })
    expect(plan.errors).toEqual([])
    expect(plan.lines).toEqual([
      { code: '119', debitCents: 40_000, creditCents: 0 },
      { code: '129', debitCents: 0, creditCents: 40_000 },
    ])
  })

  it('keeps the legal reserve for the same excédent of a company', () => {
    const plan = planAllocation({ ...balances, capitalCents: 1_000_000 }, { dividendsCents: 0, otherReservesCents: 0 }, { legalReserveRequired: true, asOf: DAY })
    expect(plan.legalReserveCents).toBe(5_000)
    expect(plan.lines.some((l) => l.code === '1061')).toBe(true)
  })
})
