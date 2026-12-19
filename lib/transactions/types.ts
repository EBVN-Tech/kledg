/**
 * Types and interfaces for transaction rules engine
 */

import type { BankTransaction } from '@prisma/client';

/**
 * Where a donation comes from (association loi 1901): 'transfer' is a bank
 * transfer received from a donor, 'helloasso' a payout of HelloAsso (one
 * transfer for several online donations). A rule with a source books a
 * credit to 75411 "Dons manuels" (ANC 2018-06, art. 320-2) and its entries
 * keep the source (AccountingEntry.donationSource).
 */
export const DONATION_SOURCES = ['transfer', 'helloasso'] as const;
export type DonationSource = (typeof DONATION_SOURCES)[number];

/**
 * The sources an entry can carry: those of the rules, and 'expense_waiver', a
 * volunteer's waiver of an expense report (credit to 75412 "Abandons de frais
 * par les bénévoles", Règlement ANC 2018-06 art. 141-4 and 320-2). Not a bank
 * flow: no rule can carry it (DONATION_SOURCES is unchanged).
 */
export const ENTRY_DONATION_SOURCES = [...DONATION_SOURCES, 'expense_waiver'] as const;
export type EntryDonationSource = (typeof ENTRY_DONATION_SOURCES)[number];

export function isDonationSource(value: unknown): value is DonationSource {
  return typeof value === 'string' && (DONATION_SOURCES as readonly string[]).includes(value);
}

/**
 * Result of matching a transaction against a rule
 */
export interface TransactionMatchResult {
  ruleId: string;
  ruleName: string;
  matched: boolean;
  /** Specificity of the match, 0-1: grows with the number of conditions. Orders suggestions; never a threshold. */
  confidence: number;
  /** Priority of the rule (higher first). */
  priority?: number;
  /** "Créer automatiquement l'écriture": the refresh applies the rule without a click. */
  autoCreate?: boolean;
  suggestedEntry?: {
    journalId: string;
    entryLines: Array<{
      accountId: string;
      debit: number;
      credit: number;
      description: string;
    }>;
  };
}

/**
 * Transaction with enriched data for rule matching
 */
export interface EnrichedTransaction extends BankTransaction {
  bankAccount: { name: string; iban: string | null };
  logoUrl: string | null;
  counterpartyName: string | null;
  category: string | null;
  cashflowCategory: string | null;
  cashflowSubcategory: string | null;
  operationType: string | null;
}

/**
 * Entry line for accounting entry
 */
export interface EntryLine {
  accountId: string;
  debit: number;
  credit: number;
  description: string;
}

/**
 * Entry line with account details for simulation
 */
export interface SimulatedEntryLine {
  account: { code: string; label: string };
  debit: number;
  credit: number;
  description: string;
  vatInfo?: {
    type: string;
    rate: number;
    amount: number;
  };
}

/**
 * Result of simulating a rule
 */
export interface SimulationResult {
  entryLines: SimulatedEntryLine[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

/**
 * Transaction example for simulation
 */
export interface TransactionExample {
  amount: number;
  side: 'debit' | 'credit';
  label?: string;
  /** Optional: for simulating "Détecté (transaction)" (e.g. Qonto VAT) */
  vatRate?: number | null;
  vatAmount?: number | null;
}

/**
 * Input type for creating/updating transaction rule conditions
 */
export interface TransactionRuleConditionInput {
  conditionType: string;
  operator: string;
  value?: string | null;
  value2?: string | null;
}

/**
 * Input type for creating/updating transaction rule entry lines.
 * Rules store account codes (PCG) rather than FKs; the code is resolved
 * against the active fiscal year's accounts when the rule is applied.
 */
export interface TransactionRuleEntryLineInput {
  accountCode: string;
  lineType: string;
  amountType: string;
  amountValue?: number | null;
  description?: string | null;
  order?: number;
  vatType?: string | null;
  /** 'fixed' = taux saisi, 'transaction' = taux/montant détecté (ex. Qonto) */
  vatRateSource?: string | null;
  vatRate?: number | null;
  vatAccountCode?: string | null;
  vatAccount2Code?: string | null;
  vatOnDebit?: boolean;
}
