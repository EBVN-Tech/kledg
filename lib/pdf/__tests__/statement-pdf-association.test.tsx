// @vitest-environment node
/**
 * The balance sheet and income statement PDFs of an association follow the
 * models of règlement ANC 2018-06 (art. 421-1 and 422-1): an « Exercice N-1 »
 * column (empty without a previous fiscal year), no form code, the titles
 * « Bilan » and « Compte de résultat ». A company's PDFs are unchanged.
 *
 * The PDFs are rendered for real and read back as text.
 */

import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToBuffer } from '@react-pdf/renderer'

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { pdfTextLines } from '@/lib/receipts/read/pdf-text'
import type { AccountTotals } from '@/lib/reports/statements/allocation'
import { buildBalanceSheet } from '@/lib/reports/statements/balance-sheet'
import { defaultBalanceSheetRules, defaultIncomeStatementRules } from '@/lib/reports/statements/default-rules'
import { buildIncomeStatement } from '@/lib/reports/statements/income-statement'
import { buildVolunteerContributions } from '@/lib/reports/statements/volunteer-contributions'
import type { StatementModel } from '@/lib/reports/statements/statement-model'
import type { BalanceSheetPDFData } from '../generate-balance-sheet-pdf-data.service'
import type { IncomeStatementPDFData } from '../generate-income-statement-pdf-data.service'
import { BalanceSheetPDF } from '../templates/balance-sheet-pdf'
import { IncomeStatementPDF } from '../templates/income-statement-pdf'

type Variant = 'complete' | 'simplified'

function account(code: string, debitCents: number, creditCents = 0): AccountTotals {
  return { accountId: `id-${code}`, code, label: code, debitCents, creditCents }
}

// N: 8 800,00 in the bank, 1 000,00 of fonds propres, 7 500,00 of dons manuels and 300,00 of cotisations: an excédent of 7 800,00.
const YEAR_N = [
  account('512', 8_800_00),
  account('1021', 0, 1_000_00),
  account('75411', 0, 7_500_00),
  account('756', 0, 300_00),
]
// N-1: 3 100,00 in the bank, 2 000,00 of fonds propres, 1 200,00 of dons manuels less 100,00 of charges: an excédent of 1 100,00.
const YEAR_N_MINUS_1 = [
  account('512', 3_100_00),
  account('1021', 0, 2_000_00),
  account('75411', 0, 1_200_00),
  account('6226', 100_00),
]

function balanceSheet(model: StatementModel, variant: Variant, accounts: AccountTotals[]) {
  return buildBalanceSheet({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules: defaultBalanceSheetRules(variant, model), accounts, fiscalYearStart: '2025-01-01' })
}

function incomeStatement(model: StatementModel, variant: Variant, accounts: AccountTotals[]) {
  return buildIncomeStatement({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules: defaultIncomeStatementRules(variant, false, model), accounts })
}

const header = {
  company: { id: 'c', name: 'EBVN', siren: '552100554', identity: 'SIREN 552 100 554', address: null, logo: null },
  fiscalYear: { id: 'fy', year: 2025, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') },
}

async function textOf(document: React.ReactElement): Promise<string[]> {
  const lines = await pdfTextLines(new Uint8Array(await renderToBuffer(document as Parameters<typeof renderToBuffer>[0])))
  if (!lines) throw new Error('The PDF has no text')
  return lines
}

/** Occurrences of the text: the actif and the passif share their text lines. */
const count = (lines: string[], text: string) => lines.join('\n').split(text).length - 1

async function balanceSheetText(model: StatementModel, variant: Variant, withPrevious: boolean) {
  const data: BalanceSheetPDFData = {
    ...header,
    statementModel: model,
    balanceSheet: balanceSheet(model, variant, YEAR_N),
    previousBalanceSheet: withPrevious ? balanceSheet(model, variant, YEAR_N_MINUS_1) : null,
  }
  return textOf(<BalanceSheetPDF {...data} />)
}

async function incomeStatementText(model: StatementModel, variant: Variant, withPrevious: boolean) {
  const data: IncomeStatementPDFData = {
    ...header,
    statementModel: model,
    incomeStatement: incomeStatement(model, variant, YEAR_N),
    previousIncomeStatement: withPrevious ? incomeStatement(model, variant, YEAR_N_MINUS_1) : null,
  }
  return textOf(<IncomeStatementPDF {...data} />)
}

describe.each(['complete', 'simplified'] as const)('balance sheet PDF of an association (%s)', (variant) => {
  it('has an « Exercice N-1 » column on the actif and on the passif with the amounts of the previous year', async () => {
    const lines = await balanceSheetText('anc-2018-06', variant, true)
    expect(count(lines, 'Exercice N-1')).toBe(2)
    expect(lines.find((line) => line.includes('TOTAL ACTIF'))).toMatch(/8 800,00 3 100,00$/)
    expect(lines.find((line) => line.includes('TOTAL PASSIF'))).toMatch(/8 800,00 3 100,00$/)
  })

  it('keeps the column, empty, without a previous fiscal year', async () => {
    const lines = await balanceSheetText('anc-2018-06', variant, false)
    expect(count(lines, 'Exercice N-1')).toBe(2)
    expect(lines.find((line) => line.includes('TOTAL ACTIF'))).toMatch(/8 800,00\s*$/)
    expect(lines.join('\n')).not.toContain('3 100,00')
  })

  it('is titled « Bilan », whatever the variant', async () => {
    const lines = await balanceSheetText('anc-2018-06', variant, true)
    expect(lines).toContain('BILAN')
    expect(lines.join('\n')).not.toMatch(/SIMPLIFI/)
  })
})

describe.each(['complete', 'simplified'] as const)('income statement PDF of an association (%s)', (variant) => {
  it('has an « Exercice N-1 » column with the amounts of the previous year', async () => {
    const lines = await incomeStatementText('anc-2018-06', variant, true)
    expect(count(lines, 'Exercice N-1')).toBeGreaterThanOrEqual(1)
    expect(lines.find((line) => line.includes('Dons manuels'))).toMatch(/7 500,00.*1 200,00/)
    expect(lines.find((line) => line.includes('EXCEDENT OU DEFICIT'))).toMatch(/7 800,00.*1 100,00/)
  })

  it('keeps the column, empty, without a previous fiscal year', async () => {
    const lines = await incomeStatementText('anc-2018-06', variant, false)
    expect(count(lines, 'Exercice N-1')).toBeGreaterThanOrEqual(1)
    expect(lines.find((line) => line.includes('Dons manuels'))).toMatch(/7 500,00\s*$/)
    expect(lines.join('\n')).not.toContain('1 200,00')
  })

  it('prints no form code and is titled « Compte de résultat » ending on « Excédent ou déficit »', async () => {
    const lines = await incomeStatementText('anc-2018-06', variant, true)
    expect(lines.join('\n')).not.toMatch(/\[[A-Z0-9]{2,3}\]/)
    expect(lines).toContain('COMPTE DE RÉSULTAT')
    expect(lines.some((line) => line.includes('EXCEDENT OU DEFICIT'))).toBe(true)
  })
})

describe('PDFs of a company', () => {
  it('have no N-1 column on the balance sheet, even when a previous year is handed over', async () => {
    const lines = await balanceSheetText('pcg', 'simplified', true)
    expect(lines.join('\n')).not.toContain('Exercice N-1')
    expect(lines).toContain('BILAN SIMPLIFIÉ')
  })

  it('have no N-1 column on the income statement and keep the form codes', async () => {
    const lines = await incomeStatementText('pcg', 'complete', true)
    expect(lines.join('\n')).not.toContain('Exercice N-1')
    expect(lines.join('\n')).toMatch(/\[[A-Z]{2}\]/)
    expect(lines).toContain('COMPTE DE RÉSULTAT')
    expect(lines.some((line) => line.includes('RÉSULTAT NET'))).toBe(true)
  })
})

// Contributions volontaires en nature (ANC 2018-06, art. 211-3 and 422-1): 1 500,00 of bénévolat used as personnel bénévole in N,
// 200,00 of dons en nature used as secours en nature in N-1.
const VOLUNTEER_N = [account('875', 0, 1_500_00), account('864', 1_500_00)]
const VOLUNTEER_N_MINUS_1 = [account('870', 0, 200_00), account('860', 200_00)]

async function volunteerText(
  model: StatementModel,
  current: AccountTotals[],
  previous: AccountTotals[] | null,
): Promise<string[]> {
  const withBlock = (accounts: AccountTotals[]) => ({
    ...incomeStatement(model, 'complete', [...YEAR_N, ...accounts]),
    volunteerContributions: buildVolunteerContributions(accounts),
  })
  const data: IncomeStatementPDFData = {
    ...header,
    statementModel: model,
    incomeStatement: withBlock(current),
    previousIncomeStatement: previous ? withBlock(previous) : null,
  }
  return textOf(<IncomeStatementPDF {...data} />)
}

describe('income statement PDF of an association: contributions volontaires en nature', () => {
  it('prints the block after the result with the two tables, N and N-1', async () => {
    const lines = await volunteerText('anc-2018-06', VOLUNTEER_N, VOLUNTEER_N_MINUS_1)
    const text = lines.join('\n')

    expect(text.indexOf('EXCEDENT OU DEFICIT')).toBeLessThan(text.indexOf('Contributions volontaires en nature'))
    expect(lines).toContain('Par catégorie')
    expect(lines).toContain('Par destination')
    expect(lines.find((line) => line.includes('Bénévolat'))).toMatch(/1 500,00.*0,00/)
    expect(lines.find((line) => line.includes('Dons en nature'))).toMatch(/0,00.*200,00/)
    expect(lines.find((line) => line.includes('Personnel bénévole'))).toMatch(/1 500,00.*0,00/)
    expect(lines.find((line) => line.includes('Secours en nature'))).toMatch(/0,00.*200,00/)
    expect(lines.filter((line) => line.startsWith('Total') && /1 500,00/.test(line))).toHaveLength(2)
  })

  it('shows the block with N at zero when only N-1 has amounts', async () => {
    const lines = await volunteerText('anc-2018-06', [], VOLUNTEER_N_MINUS_1)

    expect(lines.find((line) => line.includes('Dons en nature'))).toMatch(/0,00.*200,00/)
  })

  it('leaves the N-1 cells empty without a previous fiscal year', async () => {
    const lines = await volunteerText('anc-2018-06', VOLUNTEER_N, null)

    expect(lines.find((line) => line.includes('Bénévolat'))).toMatch(/1 500,00\s*$/)
  })

  it('prints nothing when the block is empty in N and N-1', async () => {
    const lines = await volunteerText('anc-2018-06', [], [])

    expect(lines.join('\n')).not.toContain('Contributions volontaires en nature')
  })

  it('notes the account that has no row of its own', async () => {
    const lines = await volunteerText('anc-2018-06', [account('8651', 300_00)], null)

    expect(lines.join('\n')).toContain('Compte 8651 sans ligne dans ce bloc, son solde est compté dans le total.')
  })

  it('prints no block on the income statement of a company', async () => {
    const lines = await volunteerText('pcg', VOLUNTEER_N, VOLUNTEER_N_MINUS_1)

    expect(lines.join('\n')).not.toContain('Contributions volontaires en nature')
  })
})
