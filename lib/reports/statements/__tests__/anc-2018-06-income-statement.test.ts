/**
 * The income statement of an association follows the model of règlement ANC
 * n° 2018-06, art. 422-1 (Recueil des normes comptables, secteur non
 * lucratif, version of 1 January 2026); a company keeps the PCG one.
 *
 * The expected outline below is the table of art. 422-1, row by row, with
 * its labels (straight apostrophes, no colon after a heading). The rows
 * "Autres ventes de biens" and "Autres prestations de service" are finer
 * subdivisions that carry what the two "dont" rows leave out (art. 410-2
 * allows a more detailed subdivision). The block "Contributions volontaires
 * en nature" is not built here (it comes with lot 6).
 */

import { describe, expect, it } from 'vitest'
import { chartAccountsFor } from '@/lib/accounting/anc-2018-06-overrides'
import { allocateAccounts, type AccountTotals } from '../allocation'
import { buildBalanceSheet } from '../balance-sheet'
import { defaultBalanceSheetRules, defaultIncomeStatementRules } from '../default-rules'
import { buildIncomeStatement, type IncomeStatementRule } from '../income-statement'
import { classifyLayout } from '../layout-upgrade'

const VARIANTS = ['complete', 'simplified'] as const

/** Rows of the layout as an outline: two spaces of indentation per level, rows in display order. */
function outline(rules: IncomeStatementRule[]): string[] {
  const out: string[] = []
  const visit = (parentId: string | null, depth: number) => {
    const children = rules.filter((r) => (r.parentId ?? null) === parentId).sort((a, b) => a.order - b.order)
    for (const rule of children) {
      out.push(`${'  '.repeat(depth)}${rule.lineLabel}`)
      visit(rule.id, depth + 1)
    }
  }
  for (const section of ['produits', 'charges'] as const) {
    out.push(`# ${section.toUpperCase()}`)
    for (const root of rules.filter((r) => !r.parentId && r.section === section).sort((a, b) => a.order - b.order)) {
      out.push(root.lineLabel)
      visit(root.id, 1)
    }
  }
  return out
}

const ART_422_1_OUTLINE = [
  '# PRODUITS',
  "PRODUITS D'EXPLOITATION",
  '  Cotisations',
  '  Ventes de biens et services',
  '    Ventes de biens',
  '      dont ventes de dons en nature',
  '      Autres ventes de biens', // subdivision
  '    Ventes de prestations de service',
  '      dont parrainages',
  '      Autres prestations de service', // subdivision
  '  Produits de tiers financeurs',
  "    Concours publics et subventions d'exploitation",
  '    Versements des fondateurs ou consommations de la dotation consomptible',
  '    Ressources liées à la générosité du public',
  '      Dons manuels',
  '      Mécénats',
  '      Legs, donations et assurances-vie',
  '    Contributions financières',
  '  Reprises sur amortissements, dépréciations et provisions',
  "  Produits des cessions d'immobilisations incorporelles et corporelles",
  '  Utilisations des fonds dédiés',
  '  Autres produits',
  "1. RESULTAT D'EXPLOITATION (I - II)",
  'PRODUITS FINANCIERS',
  '  De participation',
  "  D'autres valeurs mobilières et créances de l'actif immobilisé",
  '  Autres intérêts et produits assimilés',
  '  Reprises sur dépréciations et provisions',
  '  Différences positives de change',
  '  Produits des immobilisations financières cédées',
  "  Produits nets sur cessions de valeurs mobilières de placement et d'instruments de trésorerie",
  '2. RESULTAT FINANCIER (III - IV)',
  "3. RESULTAT COURANT avant impôts (I - II + III - IV)",
  'PRODUITS EXCEPTIONNELS (V)',
  '4. RESULTAT EXCEPTIONNEL (V - VI)',
  'Total des produits (I + III + V)',
  'EXCEDENT OU DEFICIT',
  '# CHARGES',
  "CHARGES D'EXPLOITATION",
  '  Achats de marchandises',
  '  Variation de stock',
  '  Autres achats et charges externes',
  '  Aides financières',
  '  Impôts, taxes et versements assimilés',
  '  Salaires',
  '  Cotisations sociales',
  '  Dotations aux amortissements et aux dépréciations',
  '  Dotations aux provisions',
  '  Valeurs comptables des immobilisations incorporelles et corporelles cédées',
  '  Reports en fonds dédiés',
  '  Autres charges',
  'CHARGES FINANCIERES',
  '  Dotations aux amortissements, aux dépréciations et aux provisions',
  '  Intérêts et charges assimilées',
  '  Différences négatives de change',
  '  Valeurs comptables des immobilisations financières cédées',
  "  Charges nettes sur cessions de valeurs mobilières de placement et d'instruments de trésorerie",
  'CHARGES EXCEPTIONNELLES (VI)',
  'Participation des salariés aux résultats (VII)',
  'Impôts sur les bénéfices (VIII)',
  'Total des charges (II + IV + VI + VII + VIII)',
]

describe.each(VARIANTS)('the ANC 2018-06 income statement (%s)', (variant) => {
  const rules = defaultIncomeStatementRules(variant, false, 'anc-2018-06')
  const lineOf = (label: string) => {
    const found = rules.filter((r) => r.lineLabel === label)
    expect(found, label).toHaveLength(1)
    return found[0]
  }
  const place = (code: string, side: 'debit' | 'credit' = 'credit') => {
    const { allocations } = allocateAccounts(
      rules,
      [account(code, side === 'debit' ? 100 : 0, side === 'credit' ? 100 : 0)],
      'income-statement'
    )
    return rules.find((r) => r.id === allocations[0].lineId)!.lineLabel
  }

  it('follows the rows of art. 422-1, in its order and with its labels', () => {
    expect(outline(rules)).toEqual(ART_422_1_OUTLINE)
  })

  it('keeps the PCG layout for a company, construction companies included', () => {
    const labels = (r: IncomeStatementRule[]) => r.map((x) => x.lineLabel)
    expect(labels(defaultIncomeStatementRules(variant))).not.toContain('EXCEDENT OU DEFICIT')
    expect(labels(defaultIncomeStatementRules(variant, true))).not.toContain('EXCEDENT OU DEFICIT')
    expect(labels(defaultIncomeStatementRules(variant, false, 'pcg'))).toEqual(labels(defaultIncomeStatementRules(variant)))
  })

  it('cites art. 422-1 on every line', () => {
    const missing = rules.filter((r) => !r.notes?.includes('ANC 2018-06 art. 422-1')).map((r) => r.lineLabel)
    expect(missing).toEqual([])
  })

  it('maps every class 6 and 7 account of the chart of an association, in debit and in credit, to exactly one line', () => {
    const codes = chartAccountsFor('ASSOCIATION')
      .map((a) => a.code)
      .filter((code) => code.length >= 2 && /^[67]/.test(code))
    const problems: string[] = []
    for (const code of codes) {
      for (const side of ['debit', 'credit'] as const) {
        const { allocations, unmapped, ambiguous } = allocateAccounts(
          rules,
          [account(code, side === 'debit' ? 100 : 0, side === 'credit' ? 100 : 0)],
          'income-statement'
        )
        if (unmapped.length > 0) problems.push(`${code} ${side}: unmapped`)
        if (ambiguous.length > 0) problems.push(`${code} ${side}: ambiguous ${ambiguous[0].lineIds.join(' / ')}`)
        if (allocations.length !== 1) problems.push(`${code} ${side}: ${allocations.length} lines`)
      }
    }
    expect(codes.length).toBeGreaterThan(100)
    expect(problems).toEqual([])
  })

  it('places the accounts specific to an association on their line', () => {
    expect(place('756')).toBe('Cotisations')
    expect(place('75411')).toBe('Dons manuels')
    expect(place('75412')).toBe('Dons manuels')
    expect(place('7542')).toBe('Mécénats')
    expect(place('7543')).toBe('Legs, donations et assurances-vie')
    expect(place('755')).toBe('Contributions financières')
    expect(place('74')).toBe("Concours publics et subventions d'exploitation")
    expect(place('753')).toBe('Versements des fondateurs ou consommations de la dotation consomptible')
    expect(place('789')).toBe('Utilisations des fonds dédiés')
    expect(place('657', 'debit')).toBe('Aides financières')
    expect(place('689', 'debit')).toBe('Reports en fonds dédiés')
    expect(place('652', 'debit')).toBe('Valeurs comptables des immobilisations incorporelles et corporelles cédées')
    expect(place('7073')).toBe('dont ventes de dons en nature')
    expect(place('7063')).toBe('dont parrainages')
    expect(place('707')).toBe('Autres ventes de biens')
    expect(place('706')).toBe('Autres prestations de service')
    expect(place('757')).toBe("Produits des cessions d'immobilisations incorporelles et corporelles")
  })

  it('counts "Ventes de biens" and "Ventes de prestations de service" once, as the sum of their sub-lines', () => {
    const accounts = [
      account('7073', 0, 300_00),
      account('707', 0, 700_00),
      account('7063', 0, 200_00),
      account('706', 0, 900_00),
    ]
    const is = buildIncomeStatement({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules, accounts })
    const value = (label: string) => valueOf(is.produits.lines, label)
    expect(value('dont ventes de dons en nature')).toBe(300)
    expect(value('Autres ventes de biens')).toBe(700)
    expect(value('Ventes de biens')).toBe(1_000)
    expect(value('dont parrainages')).toBe(200)
    expect(value('Autres prestations de service')).toBe(900)
    expect(value('Ventes de prestations de service')).toBe(1_100)
    expect(value('Ventes de biens et services')).toBe(2_100)
    expect(is.totalProduits).toBe(2_100)
  })

  it('computes the totals, the intermediate results and the "EXCEDENT OU DEFICIT" on a worked example', () => {
    const accounts: AccountTotals[] = [
      account('756', 0, 1_000_00),
      account('75411', 0, 2_500_00),
      account('75412', 0, 500_00),
      account('7542', 0, 1_500_00),
      account('7543', 0, 4_000_00),
      account('755', 0, 800_00),
      account('74', 0, 6_000_00),
      account('789', 0, 700_00),
      account('7073', 0, 300_00),
      account('7063', 0, 200_00),
      account('761', 0, 100_00),
      account('77', 0, 400_00),
      account('6226', 1_200_00),
      account('657', 900_00),
      account('641', 3_000_00),
      account('689', 2_000_00),
      account('652', 250_00),
      account('661', 50_00),
      account('67', 150_00),
    ]
    const is = buildIncomeStatement({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules, accounts })
    expect(is.warnings).toEqual([])
    const value = (label: string) => valueOf([...is.produits.lines, ...is.charges.lines], label)
    // Total I: cotisations 1 000, ventes 300 + 200, subventions 6 000, dons 3 000, mécénats 1 500, legs 4 000, contributions 800, fonds dédiés 700
    expect(value("PRODUITS D'EXPLOITATION")).toBe(17_500)
    expect(value('Dons manuels')).toBe(3_000)
    expect(value('Ressources liées à la générosité du public')).toBe(3_000 + 1_500 + 4_000)
    expect(value('Produits de tiers financeurs')).toBe(6_000 + 8_500 + 800)
    expect(value("CHARGES D'EXPLOITATION")).toBe(1_200 + 900 + 3_000 + 2_000 + 250)
    expect(value("1. RESULTAT D'EXPLOITATION (I - II)")).toBe(17_500 - 7_350)
    expect(value('2. RESULTAT FINANCIER (III - IV)')).toBe(100 - 50)
    expect(value('3. RESULTAT COURANT avant impôts (I - II + III - IV)')).toBe(17_500 - 7_350 + 100 - 50)
    expect(value('4. RESULTAT EXCEPTIONNEL (V - VI)')).toBe(400 - 150)
    expect(value('Total des produits (I + III + V)')).toBe(18_000)
    expect(value('Total des charges (II + IV + VI + VII + VIII)')).toBe(7_550)
    expect(value('EXCEDENT OU DEFICIT')).toBe(10_450)
    expect(is.netResult).toBe(10_450)
  })

  it('gives the same result as the ANC balance sheet', () => {
    const accounts: AccountTotals[] = [
      account('512', 9_000_00),
      account('1021', 0, 1_000_00),
      account('75411', 0, 7_500_00),
      account('7543', 0, 1_000_00),
      account('789', 0, 200_00),
      account('6226', 500_00),
      account('689', 300_00),
      account('657', 100_00),
    ]
    const is = buildIncomeStatement({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules, accounts })
    const bs = buildBalanceSheet({
      companyId: 'c',
      fiscalYearId: 'fy',
      reportVariant: variant,
      rules: defaultBalanceSheetRules(variant, 'anc-2018-06'),
      accounts,
    })
    expect(valueOf([...is.produits.lines, ...is.charges.lines], 'EXCEDENT OU DEFICIT')).toBe(7_800)
    expect(bs.netResult).toBe(7_800)
    expect(bs.passifTotal).toBe(bs.actifTotal)
  })

  it('is classified default, not customized, when untouched', () => {
    expect(classifyLayout('income-statement', variant, rules)).toBe('default')
  })

  it('is customized once a line changed', () => {
    const changed = rules.map((r) => (r.lineLabel === 'Cotisations' ? { ...r, accountCodes: ['7561'] } : r))
    expect(classifyLayout('income-statement', variant, changed)).toBe('customized')
  })
})

type Line = { lineLabel: string; value: number; children?: Line[] }

function valueOf(lines: Line[], label: string): number | undefined {
  for (const line of lines) {
    if (line.lineLabel === label) return line.value
    const inChild = valueOf(line.children ?? [], label)
    if (inChild !== undefined) return inChild
  }
  return undefined
}

function account(code: string, debitCents: number, creditCents = 0): AccountTotals {
  return { accountId: `id-${code}`, code, label: code, debitCents, creditCents }
}
