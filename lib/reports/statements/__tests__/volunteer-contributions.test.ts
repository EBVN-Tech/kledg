/**
 * Block "Contributions volontaires en nature" at the foot of an association's
 * income statement: règlement ANC 2018-06, art. 211-3 (class 8 at the foot of
 * the income statement, two columns with equal totals), art. 422-1 (rows of
 * the block), art. 410-2 (a block without amount is omitted) and art. 320-2
 * (accounts).
 */

import { describe, expect, it } from 'vitest'
import type { AccountTotals } from '../allocation'
import { buildVolunteerContributions } from '../volunteer-contributions'

const credit = (code: string, cents: number): AccountTotals => ({ code, debitCents: 0, creditCents: cents })
const debit = (code: string, cents: number): AccountTotals => ({ code, debitCents: cents, creditCents: 0 })

describe('buildVolunteerContributions', () => {
  it('lists the rows of art. 422-1 in order, each amount being the account balance in cents', () => {
    const block = buildVolunteerContributions([
      credit('870', 1_000),
      credit('871', 2_000),
      credit('875', 3_000),
      debit('860', 100),
      debit('861', 200),
      debit('862', 300),
      debit('864', 5_400),
    ])

    expect(block).toEqual({
      byCategory: {
        rows: [
          { label: 'Dons en nature', amountCents: 1_000 },
          { label: 'Prestations en nature', amountCents: 2_000 },
          { label: 'Bénévolat', amountCents: 3_000 },
        ],
        totalCents: 6_000,
      },
      byDestination: {
        rows: [
          { label: 'Secours en nature', amountCents: 100 },
          { label: 'Mises à disposition gratuite de biens', amountCents: 200 },
          { label: 'Prestations en nature', amountCents: 300 },
          { label: 'Personnel bénévole', amountCents: 5_400 },
        ],
        totalCents: 6_000,
      },
      warnings: [],
    })
  })

  it('uses credit minus debit for class 87 and debit minus credit for class 86', () => {
    const block = buildVolunteerContributions([
      { code: '875', debitCents: 400, creditCents: 1_000 },
      { code: '864', debitCents: 1_000, creditCents: 400 },
      { code: '870', debitCents: 500, creditCents: 0 },
    ])

    expect(block?.byCategory.rows.map((r) => r.amountCents)).toEqual([-500, 0, 600])
    expect(block?.byDestination.rows.map((r) => r.amountCents)).toEqual([0, 0, 0, 600])
  })

  it('puts a sub-account on the row of its longest listed prefix', () => {
    const block = buildVolunteerContributions([credit('8751', 700), credit('8700', 50), debit('8641', 900)])

    expect(block?.byCategory.rows.map((r) => r.amountCents)).toEqual([50, 0, 700])
    expect(block?.byDestination.rows.map((r) => r.amountCents)).toEqual([0, 0, 0, 900])
    expect(block?.warnings).toEqual([])
  })

  it('counts an unlisted 86 or 87 account in its total and warns with the account number', () => {
    const block = buildVolunteerContributions([credit('875', 1_000), credit('8721', 250), debit('8651', 400)])

    expect(block?.byCategory.rows.map((r) => r.amountCents)).toEqual([0, 0, 1_000])
    expect(block?.byCategory.totalCents).toBe(1_250)
    expect(block?.byDestination.totalCents).toBe(400)
    expect(block?.warnings).toEqual([
      'Compte 8721 sans ligne dans ce bloc, son solde est compté dans le total.',
      'Compte 8651 sans ligne dans ce bloc, son solde est compté dans le total.',
    ])
  })

  it('is null when every 86 and 87 balance is zero, whatever the other accounts are', () => {
    expect(buildVolunteerContributions([])).toBeNull()
    expect(
      buildVolunteerContributions([
        { code: '875', debitCents: 500, creditCents: 500 },
        credit('706', 9_000),
        debit('606', 4_000),
      ])
    ).toBeNull()
  })

  it('ignores class 8 accounts outside 86 and 87', () => {
    expect(buildVolunteerContributions([debit('801', 100), credit('88', 100)])).toBeNull()
  })
})
