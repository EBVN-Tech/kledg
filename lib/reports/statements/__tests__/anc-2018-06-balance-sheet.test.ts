/**
 * The balance sheet of an association follows the model of règlement ANC
 * n° 2018-06, art. 421-1 (Recueil des normes comptables, secteur non
 * lucratif, version of 1 January 2026); a company keeps the PCG one.
 *
 * The expected outline below is the table of art. 421-1 (ACTIF and PASSIF),
 * row by row, with its labels. A row that the model does not show but the
 * chart of an association needs (fonds commercial, autres immobilisations
 * corporelles, avances et acomptes) is a finer subdivision, allowed by
 * art. 410-2; they are marked "subdivision". Typography: straight
 * apostrophes, no colon after a heading.
 */

import { describe, expect, it } from 'vitest'
import { chartAccountsFor } from '@/lib/accounting/anc-2018-06-overrides'
import { allocateAccounts, type AccountTotals } from '../allocation'
import { buildBalanceSheet, type BalanceSheetRule } from '../balance-sheet'
import { defaultBalanceSheetRules } from '../default-rules'
import { classifyLayout } from '../layout-upgrade'
import { statementModelOf } from '../statement-model'

const VARIANTS = ['complete', 'simplified'] as const

describe('statementModelOf', () => {
  it('gives the ANC 2018-06 model to an association', () => {
    expect(statementModelOf('ASSOCIATION')).toBe('anc-2018-06')
  })

  it('keeps the PCG model for every other legal type and for none', () => {
    for (const legalType of ['SAS', 'SARL', 'SCI', 'EI', null, undefined]) {
      expect(statementModelOf(legalType), String(legalType)).toBe('pcg')
    }
  })
})

/** Rows of the layout as an outline: two spaces of indentation per level, rows in display order. */
function outline(rules: BalanceSheetRule[]): string[] {
  const out: string[] = []
  const visit = (parentId: string | null, depth: number) => {
    const children = rules.filter((r) => (r.parentId ?? null) === parentId).sort((a, b) => a.order - b.order)
    for (const rule of children) {
      out.push(`${'  '.repeat(depth)}${rule.lineLabel}`)
      visit(rule.id, depth + 1)
    }
  }
  const actif = rules.filter((r) => !r.parentId && r.section === 'actif')
  const passif = rules.filter((r) => !r.parentId && r.section === 'passif')
  for (const [name, roots] of [
    ['ACTIF', actif],
    ['PASSIF', passif],
  ] as const) {
    out.push(`# ${name}`)
    for (const root of roots.sort((a, b) => a.order - b.order)) {
      out.push(root.lineLabel)
      visit(root.id, 1)
    }
  }
  return out
}

const ART_421_1_OUTLINE = [
  '# ACTIF',
  "Frais d'établissement (I)",
  'ACTIF IMMOBILISE',
  '  Immobilisations incorporelles',
  '    Frais de développement',
  "    Donations temporaires d'usufruit",
  '    Concessions, brevets, licences, marques, procédés, solutions informatiques, droits et valeurs similaires',
  '    Fonds commercial', // subdivision
  '    Autres immobilisations incorporelles', // subdivision
  '    Immobilisations incorporelles en cours, avances et acomptes',
  '  Immobilisations corporelles',
  '    Terrains',
  '    Constructions',
  '    Installations techniques, matériel et outillage industriels',
  '    Autres immobilisations corporelles', // subdivision
  '    Immobilisations corporelles en cours, avances et acomptes',
  '  Biens reçus par legs ou donations destinés à être cédés',
  '  Immobilisations financières',
  '    Participations',
  '    Créances rattachées à des participations',
  '    Autres titres immobilisés',
  '    Prêts',
  '    Autres immobilisations financières',
  'ACTIF CIRCULANT',
  '  Stocks et en-cours',
  '  Avances et acomptes versés sur commandes', // subdivision
  '  Créances',
  '    Créances clients, usagers et comptes rattachés',
  '    Créances reçues par legs ou donations',
  '    Autres créances',
  "    Charges constatées d'avance",
  '  Valeurs mobilières de placement',
  '  Instruments financiers à terme et jetons détenus',
  '  Disponibilités',
  "Frais d'émission des emprunts (IV)",
  'Primes de remboursement des emprunts (V)',
  "Ecarts de conversion et différences d'évaluation Actif (VI)",
  '# PASSIF',
  'FONDS PROPRES',
  '  Situation nette',
  '    Fonds propres sans droit de reprise',
  '      Fonds propres statutaires',
  '      Fonds propres complémentaires',
  '    Fonds propres avec droit de reprise',
  '      Fonds propres statutaires',
  '      Fonds propres complémentaires',
  '    Ecarts de réévaluation',
  '    Réserves',
  '      Réserves statutaires ou contractuelles',
  "      Réserves pour projet de l'entité",
  '      Autres',
  '    Report à nouveau',
  "    Excédent ou déficit de l'exercice",
  '  Fonds propres consomptibles',
  "  Subventions d'investissement",
  '  Provisions réglementées',
  'AUTRES FONDS PROPRES',
  '  Fonds non remboursables',
  '  Avances conditionnées',
  '  Droits du concédant',
  'FONDS REPORTES ET DEDIES',
  '  Fonds reportés liés aux legs ou donations',
  '  Fonds dédiés',
  'PROVISIONS',
  '  Provisions pour risques',
  '  Provisions pour charges',
  'DETTES',
  '  Emprunts obligataires et assimilés',
  '  Emprunts et dettes auprès des établissements de crédit',
  '  Emprunts et dettes financières diverses',
  '  Instruments financiers à terme',
  '  Avances et acomptes reçus sur commandes en cours', // subdivision
  '  Dettes fournisseurs et comptes rattachés',
  '  Dettes des legs ou donations',
  '  Dettes fiscales et sociales',
  '  Dettes sur immobilisations et comptes rattachés',
  '  Autres dettes',
  "  Produits constatés d'avance",
  "Ecarts de conversion et différences d'évaluation Passif (VI)",
]

describe.each(VARIANTS)('ANC 2018-06 balance sheet layout (%s)', (variant) => {
  const rules = defaultBalanceSheetRules(variant, 'anc-2018-06')
  const lineOf = (label: string) => {
    const matches = rules.filter((r) => r.lineLabel === label)
    expect(matches, label).toHaveLength(1)
    return matches[0]
  }

  it('has the rows of art. 421-1 in its order and with its labels, in both variants', () => {
    expect(outline(rules)).toEqual(ART_421_1_OUTLINE)
  })

  it('cites art. 421-1 in the notes of every line', () => {
    const without = rules.filter((r) => !r.notes?.includes('ANC 2018-06 art. 421-1')).map((r) => r.lineLabel)
    expect(without).toEqual([])
  })

  it('keeps the PCG layout for a company', () => {
    expect(outline(defaultBalanceSheetRules(variant))).not.toContain('FONDS REPORTES ET DEDIES')
    expect(outline(defaultBalanceSheetRules(variant, 'pcg'))).toEqual(outline(defaultBalanceSheetRules(variant)))
  })

  it('maps every class 1 to 5 account of the chart of an association, in debit and in credit, to exactly one line', () => {
    const codes = chartAccountsFor('ASSOCIATION')
      .map((a) => a.code)
      .filter((code) => code.length >= 2 && /^[1-5]/.test(code))
    const problems: string[] = []
    for (const code of codes) {
      for (const side of ['debit', 'credit'] as const) {
        const { allocations, unmapped, ambiguous } = allocateAccounts(
          rules,
          [account(code, side === 'debit' ? 100 : 0, side === 'credit' ? 100 : 0)],
          'balance-sheet',
          { variant, asOf: '2026-01-01' }
        )
        if (unmapped.length > 0) problems.push(`${code} ${side}: unmapped`)
        if (ambiguous.length > 0) problems.push(`${code} ${side}: ambiguous ${ambiguous[0].lineIds.join(' / ')}`)
        if (allocations.length !== 1) problems.push(`${code} ${side}: ${allocations.length} lines`)
      }
    }
    expect(codes.length).toBeGreaterThan(300)
    expect(problems).toEqual([])
  })

  it('places the accounts specific to an association on their line', () => {
    const place = (code: string, side: 'debit' | 'credit' = 'credit') => {
      const { allocations } = allocateAccounts(
        rules,
        [account(code, side === 'debit' ? 100 : 0, side === 'credit' ? 100 : 0)],
        'balance-sheet',
        { variant, asOf: '2026-01-01' }
      )
      return rules.find((r) => r.id === allocations[0].lineId)!.lineLabel
    }
    expect(place('1068')).toBe("Réserves pour projet de l'entité")
    expect(place('1021')).toBe('Fonds propres statutaires')
    expect(rules.find((r) => r.id === rules.find((x) => x.accountCodes.includes('1021'))!.parentId)!.lineLabel).toBe(
      'Fonds propres sans droit de reprise'
    )
    expect(place('1032')).toBe('Fonds propres statutaires')
    expect(rules.find((r) => r.id === rules.find((x) => x.accountCodes.includes('1032'))!.parentId)!.lineLabel).toBe(
      'Fonds propres avec droit de reprise'
    )
    expect(place('1063')).toBe('Réserves statutaires ou contractuelles')
    expect(place('108')).toBe('Fonds propres consomptibles')
    expect(place('191')).toBe('Fonds reportés liés aux legs ou donations')
    expect(place('194')).toBe('Fonds dédiés')
    expect(place('466')).toBe('Dettes des legs ou donations')
    expect(place('461', 'debit')).toBe('Créances reçues par legs ou donations')
    expect(place('24', 'debit')).toBe('Biens reçus par legs ou donations destinés à être cédés')
    expect(place('204', 'debit')).toBe("Donations temporaires d'usufruit")
    expect(place('163')).toBe('Emprunts obligataires et assimilés')
    // 1671 and its sub-accounts are the non-repayable funds; 1673 stays a conditional advance
    for (const code of ['1671', '16711', '16712']) expect(place(code), code).toBe('Fonds non remboursables')
    expect(place('1673')).toBe('Avances conditionnées')
    expect(place('12')).toBe("Excédent ou déficit de l'exercice")
  })

  it('puts 10232 on the complementary funds and 1021, 1022, 10231 on the statutory ones (art. 320-2)', () => {
    const parentLabel = (code: string) => {
      const { allocations } = allocateAccounts(rules, [account(code, 0, 100)], 'balance-sheet', { variant, asOf: '2026-01-01' })
      const line = rules.find((r) => r.id === allocations[0].lineId)!
      return `${rules.find((r) => r.id === line.parentId)!.lineLabel} / ${line.lineLabel}`
    }
    expect(parentLabel('10232')).toBe('Fonds propres sans droit de reprise / Fonds propres complémentaires')
    for (const code of ['1021', '1022', '10231']) {
      expect(parentLabel(code), code).toBe('Fonds propres sans droit de reprise / Fonds propres statutaires')
    }
  })

  it('deducts the depreciation of donated assets from their line', () => {
    const place = (code: string) =>
      allocateAccounts(rules, [account(code, 0, 100)], 'balance-sheet', { variant, asOf: '2026-01-01' }).allocations[0]
    expect(rules.find((r) => r.id === place('2804').lineId)!.lineLabel).toBe("Donations temporaires d'usufruit")
    expect(place('2804').slot).toBe('amortissement')
    expect(rules.find((r) => r.id === place('294').lineId)!.lineLabel).toBe(
      'Biens reçus par legs ou donations destinés à être cédés'
    )
    expect(place('294').slot).toBe('amortissement')
  })

  it('balances on a worked example and puts the year result on "Excédent ou déficit de l\'exercice"', () => {
    const accounts: AccountTotals[] = [
      // Actif: a donated building for sale, a receivable by legacy, an office, cash
      account('24', 20_000_00),
      account('461', 5_000_00),
      account('2183', 3_000_00),
      account('512', 7_000_00),
      // Passif
      account('1021', 0, 4_000_00),
      account('1068', 0, 6_000_00),
      account('191', 0, 12_000_00),
      account('194', 0, 2_000_00),
      account('466', 0, 3_000_00),
      account('401', 0, 1_000_00),
      // The year: 7 500 of donations, 500 of fees, result 7 000
      account('75411', 0, 7_500_00),
      account('6226', 500_00),
    ]
    const sheet = buildBalanceSheet({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules, accounts, fiscalYearStart: '2026-01-01' })
    expect(sheet.imbalance).toBeUndefined()
    expect(sheet.warnings).toEqual([])
    expect(sheet.actifTotal).toBe(35_000)
    expect(sheet.passifTotal).toBe(35_000)
    expect(sheet.netResult).toBe(7_000)

    const netOf = (label: string) => {
      const find = (lines: typeof sheet.actif.lines): number | undefined => {
        for (const line of lines) {
          if (line.lineLabel === label) return line.net
          const inChild = find(line.children ?? [])
          if (inChild !== undefined) return inChild
        }
        return undefined
      }
      return find(sheet.actif.lines) ?? find(sheet.passif.lines)
    }
    expect(netOf("Excédent ou déficit de l'exercice")).toBe(7_000)
    expect(netOf("Réserves pour projet de l'entité")).toBe(6_000)
    expect(netOf('Fonds reportés liés aux legs ou donations')).toBe(12_000)
    expect(netOf('Fonds dédiés')).toBe(2_000)
    expect(netOf('Dettes des legs ou donations')).toBe(3_000)
    expect(netOf('Créances reçues par legs ou donations')).toBe(5_000)
    expect(netOf('Biens reçus par legs ou donations destinés à être cédés')).toBe(20_000)
    // Situation nette: 4 000 + 6 000 + 7 000
    expect(netOf('Situation nette')).toBe(17_000)
    expect(netOf('FONDS PROPRES')).toBe(17_000)
  })

  it('exposes the line that receives the year result', () => {
    const sheet = buildBalanceSheet({ companyId: 'c', fiscalYearId: 'fy', reportVariant: variant, rules, accounts: [], fiscalYearStart: '2026-01-01' })
    expect(sheet.resultLineId).toBe(lineOf("Excédent ou déficit de l'exercice").id)
  })

  it('is classified default, not customized, when untouched', () => {
    expect(classifyLayout('balance-sheet', variant, rules)).toBe('default')
  })

  it('upgrades a stored ANC layout from before 10232 moved to the complementary funds', () => {
    const before = rules.map((r) =>
      r.accountCodes.includes('10232') ? { ...r, accountCodes: r.accountCodes.filter((c) => c !== '10232') } : r
    )
    expect(classifyLayout('balance-sheet', variant, before)).toBe('previous-default')
  })

  it('is customized once a line changed', () => {
    const changed = rules.map((r) => (r.lineLabel === 'Fonds dédiés' ? { ...r, accountCodes: ['194'] } : r))
    expect(classifyLayout('balance-sheet', variant, changed)).toBe('customized')
  })
})

describe('the PCG balance sheet', () => {
  it('exposes the line that receives the year result', () => {
    const rules = defaultBalanceSheetRules('complete')
    const sheet = buildBalanceSheet({ companyId: 'c', fiscalYearId: 'fy', reportVariant: 'complete', rules, accounts: [], fiscalYearStart: '2026-01-01' })
    expect(sheet.resultLineId).toBe(rules.find((r) => r.lineLabel === "Résultat de l'exercice")!.id)
  })

  it('is still classified default', () => {
    expect(classifyLayout('balance-sheet', 'complete', defaultBalanceSheetRules('complete'))).toBe('default')
  })
})

function account(code: string, debitCents: number, creditCents = 0): AccountTotals {
  return { accountId: `id-${code}`, code, label: code, debitCents, creditCents }
}
