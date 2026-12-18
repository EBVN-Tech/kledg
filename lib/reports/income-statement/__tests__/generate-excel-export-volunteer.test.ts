/**
 * The Excel export prints the "Contributions volontaires en nature" block
 * below the result, in the sheet "Résultat" (N only, like the rest of the export).
 */

import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { buildVolunteerContributions } from '../../statements/volunteer-contributions'
import { generateIncomeStatementExcel } from '../generate-excel-export.service'
import type { IncomeStatementData } from '../types'

const section = { label: '', lines: [], total: 0 }

function statementWith(volunteerContributions: IncomeStatementData['volunteerContributions']): IncomeStatementData {
  return {
    companyId: 'c',
    fiscalYearId: 'fy',
    reportVariant: 'complete',
    produits: section,
    charges: section,
    totalProduits: 0,
    totalCharges: 0,
    netResult: 0,
    volunteerContributions,
    generatedAt: new Date('2026-12-31'),
  }
}

async function resultRows(statement: IncomeStatementData): Promise<Array<Array<string | number | null>>> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load((await generateIncomeStatementExcel(statement)) as never)
  const sheet = workbook.getWorksheet('Résultat')!
  const rows: Array<Array<string | number | null>> = []
  sheet.eachRow({ includeEmpty: true }, (row) => {
    rows.push([row.getCell(1).value as string | null, row.getCell(2).value as number | null])
  })
  return rows
}

describe('income statement Excel export: volunteer contributions', () => {
  it('prints the block under RÉSULTAT NET after one blank row, in euros', async () => {
    const block = buildVolunteerContributions([
      { code: '875', debitCents: 0, creditCents: 123_456 },
      { code: '8651', debitCents: 1_000, creditCents: 0 },
      { code: '864', debitCents: 123_456, creditCents: 0 },
    ])

    const rows = await resultRows(statementWith(block))
    const net = rows.findIndex((r) => r[0] === 'RÉSULTAT NET')

    expect(rows.slice(net + 1)).toEqual([
      [null, null],
      ['CONTRIBUTIONS VOLONTAIRES EN NATURE', null],
      ['Par catégorie', null],
      ['Libellé', 'Montant'],
      ['Dons en nature', 0],
      ['Prestations en nature', 0],
      ['Bénévolat', 1234.56],
      ['Total', 1234.56],
      ['Par destination', null],
      ['Libellé', 'Montant'],
      ['Secours en nature', 0],
      ['Mises à disposition gratuite de biens', 0],
      ['Prestations en nature', 0],
      ['Personnel bénévole', 1234.56],
      ['Total', 1244.56],
      ['Compte 8651 sans ligne dans ce bloc, son solde est compté dans le total.', null],
    ])
  })

  it('adds nothing without a block', async () => {
    const rows = await resultRows(statementWith(null))

    expect(rows.at(-1)).toEqual(['RÉSULTAT NET', 0])
  })
})
