/**
 * Chart of accounts of an association (règlement ANC n° 2018-06): the PCG
 * plus the specific accounts of art. 320-2, applied as an overlay on
 * PCG_ACCOUNTS (art. 111-2 and 320-1; ADR 0001 of the project memory).
 * Source of the labels: Recueil des normes comptables, secteur non lucratif,
 * version of 1 January 2026, art. 320-2; 120 and 129 from art. 131-3.
 */

import { describe, expect, it } from 'vitest'
import { PCG_ACCOUNTS } from '@/lib/accounting/pcg-data'
import {
  ANC_2018_06_ACCOUNTS,
  chartAccountsFor,
  isOptionalChartAccount,
} from '@/lib/accounting/anc-2018-06-overrides'

const labelOf = (legalType: string | null, code: string) => chartAccountsFor(legalType).find((a) => a.code === code)?.label

describe('ANC_2018_06_ACCOUNTS', () => {
  it('lists the 117 entries of art. 320-2 (21 headings, 96 accounts) and the result accounts 120 and 129', () => {
    const art3202 = ANC_2018_06_ACCOUNTS.filter((a) => a.source === 'art. 320-2')
    expect(art3202).toHaveLength(117)
    expect(art3202.filter((a) => a.code.length === 2)).toHaveLength(21)
    expect(art3202.filter((a) => a.code.length > 2)).toHaveLength(96)
    expect(ANC_2018_06_ACCOUNTS).toHaveLength(119)
    expect(ANC_2018_06_ACCOUNTS.find((a) => a.code === '120')).toEqual({
      code: '120',
      label: "Résultat de l'exercice - excédent",
      source: 'art. 131-3',
    })
    expect(ANC_2018_06_ACCOUNTS.find((a) => a.code === '129')).toEqual({
      code: '129',
      label: "Résultat de l'exercice - déficit",
      source: 'art. 131-3',
    })
  })

  it('names an article as the source of every entry, with a label and a unique code', () => {
    for (const account of ANC_2018_06_ACCOUNTS) {
      expect(account.source, account.code).toMatch(/^art\. \d{3}-\d+$/)
      expect(account.label.trim(), account.code).not.toBe('')
    }
    expect(new Set(ANC_2018_06_ACCOUNTS.map((a) => a.code)).size).toBe(ANC_2018_06_ACCOUNTS.length)
  })

  it('writes the labels with straight apostrophes and no separator left from the regulation', () => {
    for (const account of ANC_2018_06_ACCOUNTS) {
      expect(account.label, account.code).not.toMatch(/[’–]/)
      expect(account.label, account.code).not.toMatch(/^\s*[-–]/)
    }
    expect(ANC_2018_06_ACCOUNTS.find((a) => a.code === '6521')?.label).toBe('Immobilisations reçues par legs ou donations')
  })
})

describe('chartAccountsFor', () => {
  it('gives an association the labels of the regulation for the accounts it shares with the PCG', () => {
    expect(labelOf('ASSOCIATION', '102')).toBe('Fonds propres sans droit de reprise')
    expect(labelOf('ASSOCIATION', '455')).toBe('Partenaires - comptes courants')
    expect(labelOf('ASSOCIATION', '754')).toBe('Ressources liées à la générosité du public')
    expect(labelOf('ASSOCIATION', '756')).toBe('Cotisations')
    expect(labelOf('ASSOCIATION', '1068')).toBe("Réserves pour projet de l'entité")
    expect(labelOf('ASSOCIATION', '657')).toBe('Aides financières')
    expect(labelOf('ASSOCIATION', '120')).toBe("Résultat de l'exercice - excédent")
    expect(labelOf('ASSOCIATION', '129')).toBe("Résultat de l'exercice - déficit")
  })

  it('gives any other legal form, and no legal form, exactly the PCG', () => {
    expect(chartAccountsFor('SAS')).toBe(PCG_ACCOUNTS)
    expect(chartAccountsFor('SARL')).toBe(PCG_ACCOUNTS)
    expect(chartAccountsFor(null)).toBe(PCG_ACCOUNTS)
    expect(chartAccountsFor(undefined)).toBe(PCG_ACCOUNTS)
    expect(labelOf('SAS', '754')).toBe('Ristournes perçues des coopératives provenant des excédents')
    expect(labelOf('SAS', '657')).toBe('Valeurs comptables des immobilisations incorporelles et corporelles cédées')
  })

  it('adds the accounts the PCG does not have, each under a parent of the same chart', () => {
    const chart = chartAccountsFor('ASSOCIATION')
    const codes = new Set(chart.map((a) => a.code))
    const added = [
      '4681', '75411', '75412', '191', '194', '195', '196', '6891', '6894', '6895', '6896',
      '7891', '7894', '7895', '7896', '652', '6521', '860', '861', '862', '864', '870', '871', '875',
    ]
    for (const code of added) {
      const account = chart.find((a) => a.code === code)
      expect(account, code).toBeDefined()
      expect(account?.parentCode, code).toBeDefined()
      expect(codes.has(account?.parentCode ?? ''), `parent of ${code}`).toBe(true)
    }
    expect(chart.find((a) => a.code === '4681')?.parentCode).toBe('468')
    expect(chart.find((a) => a.code === '75411')?.parentCode).toBe('7541')
    expect(chart.find((a) => a.code === '191')?.parentCode).toBe('19')
    expect(chart.find((a) => a.code === '19')?.parentCode).toBe('1')
    expect(chart.find((a) => a.code === '86')?.parentCode).toBe('8')
  })

  it('keeps the PCG accounts the regulation does not name, and a chart where every parent exists', () => {
    const chart = chartAccountsFor('ASSOCIATION')
    const codes = new Set(chart.map((a) => a.code))
    expect(new Set(chart.map((a) => a.code)).size).toBe(chart.length)
    expect(labelOf('ASSOCIATION', '401')).toBe(labelOf('SAS', '401'))
    for (const account of chart) {
      if (account.parentCode) expect(codes.has(account.parentCode), `parent of ${account.code}`).toBe(true)
    }
    expect(PCG_ACCOUNTS.every((a) => codes.has(a.code))).toBe(true)
  })
})

describe('isOptionalChartAccount', () => {
  it('keeps no account of the overlay, nor its ancestors, optional for an association', () => {
    const chart = chartAccountsFor('ASSOCIATION')
    const byCode = new Map(chart.map((a) => [a.code, a]))
    for (const { code } of ANC_2018_06_ACCOUNTS) {
      let current: string | undefined = code
      while (current) {
        expect(isOptionalChartAccount(current, 'ASSOCIATION'), `${current} (from ${code})`).toBe(false)
        current = byCode.get(current)?.parentCode
      }
    }
    expect(isOptionalChartAccount('8', 'ASSOCIATION')).toBe(false)
  })

  it('still leaves the optional accounts of the PCG optional for an association', () => {
    expect(isOptionalChartAccount('801', 'ASSOCIATION')).toBe(true)
    expect(isOptionalChartAccount('44567', 'ASSOCIATION')).toBe(true)
    expect(isOptionalChartAccount('401', 'ASSOCIATION')).toBe(false)
    expect(isOptionalChartAccount('44562', 'ASSOCIATION')).toBe(false)
  })

  it('leaves the rule of the PCG unchanged for a company', () => {
    expect(isOptionalChartAccount('86', 'SAS')).toBe(true)
    expect(isOptionalChartAccount('801', null)).toBe(true)
    expect(isOptionalChartAccount('44567', undefined)).toBe(true)
    expect(isOptionalChartAccount('401', 'SARL')).toBe(false)
  })

  it('creates every non optional account of an association under a parent that is created too', () => {
    const chart = chartAccountsFor('ASSOCIATION').filter((a) => !isOptionalChartAccount(a.code, 'ASSOCIATION'))
    const codes = new Set(chart.map((a) => a.code))
    for (const code of ['75411', '75412', '4681', '86', '87', '860', '875', '8', '19', '196', '6896', '7896']) {
      expect(codes.has(code), code).toBe(true)
    }
    expect(codes.has('801')).toBe(false)
    for (const account of chart) {
      if (account.parentCode) expect(codes.has(account.parentCode), `parent of ${account.code}`).toBe(true)
    }
  })
})
