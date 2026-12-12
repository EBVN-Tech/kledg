/**
 * The default statement configurations as flat rule lists, the way
 * createDefaultBalanceSheetConfig / createDefaultIncomeStatementConfig store
 * them (section inherited from the parent, line type inferred when absent).
 * Used to check the default mapping without a database.
 */

import {
  COMPLETE_ANC_2018_06_BALANCE_SHEET_CONFIG_2026,
  SIMPLIFIED_ANC_2018_06_BALANCE_SHEET_CONFIG_2026,
} from '../balance-sheet/config/default-anc-2018-06-config-2026'
import {
  COMPLETE_BALANCE_SHEET_CONFIG_2026,
  type DefaultBalanceSheetConfigEntry,
} from '../balance-sheet/config/default-pcg-config-complete-2026'
import { SIMPLIFIED_BALANCE_SHEET_CONFIG_2026 } from '../balance-sheet/config/default-pcg-config-simplified-2026'
import {
  COMPLETE_INCOME_STATEMENT_CONFIG_2026,
  type DefaultIncomeStatementConfigEntry,
} from '../income-statement/config/default-pcg-config-complete-2026'
import { SIMPLIFIED_INCOME_STATEMENT_CONFIG_2026 } from '../income-statement/config/default-pcg-config-simplified-2026'
import {
  COMPLETE_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026,
  SIMPLIFIED_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026,
} from '../income-statement/config/default-anc-2018-06-config-2026'
import { withWorksAsGoods } from '../income-statement/config/works-as-goods'
import type { BalanceSheetRule } from './balance-sheet'
import type { IncomeStatementRule } from './income-statement'
import type { StatementModel } from './statement-model'

type Variant = 'complete' | 'simplified'

function lineTypeOf(entry: { lineType?: string; balanceType?: string; accountCodes?: string[] }) {
  if (entry.lineType) return entry.lineType
  if (entry.balanceType === 'auto') return 'sum'
  return (entry.accountCodes?.length ?? 0) === 0 ? 'group' : 'line'
}

export function defaultBalanceSheetRules(variant: Variant, model: StatementModel = 'pcg'): BalanceSheetRule[] {
  return balanceSheetRulesFrom(defaultBalanceSheetEntries(variant, model), variant)
}

/** The default balance sheet entries of a variant and statement model (one ANC layout for both variants). */
export function defaultBalanceSheetEntries(variant: Variant, model: StatementModel = 'pcg'): DefaultBalanceSheetConfigEntry[] {
  if (model === 'anc-2018-06') {
    return variant === 'complete' ? COMPLETE_ANC_2018_06_BALANCE_SHEET_CONFIG_2026 : SIMPLIFIED_ANC_2018_06_BALANCE_SHEET_CONFIG_2026
  }
  return variant === 'complete' ? COMPLETE_BALANCE_SHEET_CONFIG_2026 : SIMPLIFIED_BALANCE_SHEET_CONFIG_2026
}

/** Rules as createDefaultBalanceSheetConfig stores the given entries. */
function balanceSheetRulesFrom(entries: DefaultBalanceSheetConfigEntry[], variant: Variant): BalanceSheetRule[] {
  const rules: BalanceSheetRule[] = []
  let n = 0
  const visit = (entry: DefaultBalanceSheetConfigEntry, parentId: string | null, parentSection: string | null) => {
    const id = `bs-${variant}-${n++}`
    const section = entry.section ?? parentSection
    rules.push({
      id,
      parentId,
      section,
      lineType: lineTypeOf(entry),
      lineLabel: entry.lineLabel,
      formCode: entry.formCode ?? null,
      amortissementFormCode: entry.amortissementFormCode ?? null,
      accountCodes: entry.accountCodes ?? [],
      excludedAccountCodes: entry.excludedAccountCodes ?? [],
      amortissementAccountCodes: entry.amortissementAccountCodes ?? [],
      filterType: entry.filterType ?? null,
      balanceType: entry.balanceType ?? 'debit',
      displayType: entry.displayType ?? ((entry.amortissementAccountCodes?.length ?? 0) > 0 ? 'brut_amort_net' : 'net'),
      notes: entry.notes ?? null,
      order: entry.order,
    })
    for (const child of entry.children ?? []) visit(child, id, section ?? null)
  }
  for (const entry of entries) visit(entry, null, null)
  return rules
}

/** The default income statement entries of a variant and statement model (one ANC layout for both variants). */
export function defaultIncomeStatementEntries(
  variant: Variant,
  worksAsGoods = false,
  model: StatementModel = 'pcg'
): DefaultIncomeStatementConfigEntry[] {
  // The works go with the goods for a construction company (works-as-goods.ts); the ANC layout has no such case
  if (model === 'anc-2018-06') {
    return variant === 'complete' ? COMPLETE_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026 : SIMPLIFIED_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026
  }
  const base = variant === 'complete' ? COMPLETE_INCOME_STATEMENT_CONFIG_2026 : SIMPLIFIED_INCOME_STATEMENT_CONFIG_2026
  return worksAsGoods ? withWorksAsGoods(base) : base
}

/** The default rules; `worksAsGoods` for a construction company (works-as-goods.ts), `model` for an association. */
export function defaultIncomeStatementRules(variant: Variant, worksAsGoods = false, model: StatementModel = 'pcg'): IncomeStatementRule[] {
  return incomeStatementRulesFrom(defaultIncomeStatementEntries(variant, worksAsGoods, model), variant)
}

/** Rules as createDefaultIncomeStatementConfig stores the given entries. */
function incomeStatementRulesFrom(entries: DefaultIncomeStatementConfigEntry[], variant: Variant): IncomeStatementRule[] {
  const rules: IncomeStatementRule[] = []
  let n = 0
  const visit = (entry: DefaultIncomeStatementConfigEntry, parentId: string | null, parentSection: string | null) => {
    const id = `is-${variant}-${n++}`
    const section = entry.section ?? parentSection
    rules.push({
      id,
      parentId,
      section,
      lineType: lineTypeOf(entry),
      lineLabel: entry.lineLabel,
      formCode: entry.formCode ?? null,
      accountCodes: entry.accountCodes ?? [],
      excludedAccountCodes: entry.excludedAccountCodes ?? [],
      filterType: entry.filterType ?? null,
      balanceType: entry.balanceType ?? 'credit',
      notes: entry.notes ?? null,
      order: entry.order,
    })
    for (const child of entry.children ?? []) visit(child, id, section ?? null)
  }
  for (const entry of entries) visit(entry, null, null)
  return rules
}
