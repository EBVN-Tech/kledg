/**
 * Derived status of an expense report: a report whose waivers make its whole
 * total is abandoned (« Abandonnée »), lettered or not; the status is never
 * stored (docs/notes-de-frais.md).
 */

import { describe, expect, it } from 'vitest'
import { EXPENSE_STATUS_FILTERS, EXPENSE_STATUS_LABELS, EXPENSE_STATUS_TONES, expenseReportStatus } from '../status'

const posted = { status: 'VALIDATED', posted: true, totalCents: 10_000 } as const

describe('expenseReportStatus with waivers', () => {
  it('is abandoned when the waived total equals the report total, lettered or not', () => {
    expect(expenseReportStatus({ ...posted, lettered: false, waivedCents: 10_000 })).toBe('abandoned')
    expect(expenseReportStatus({ ...posted, lettered: true, waivedCents: 10_000 })).toBe('abandoned')
  })

  it('is reimbursed when lettered with waivers below the total', () => {
    expect(expenseReportStatus({ ...posted, lettered: true, waivedCents: 3_000 })).toBe('reimbursed')
  })

  it('stays posted when partly waived and not lettered', () => {
    expect(expenseReportStatus({ ...posted, lettered: false, waivedCents: 3_000 })).toBe('posted')
  })

  it('is not abandoned without waiver, even for a report of 0 €', () => {
    expect(expenseReportStatus({ ...posted, lettered: false, waivedCents: 0 })).toBe('posted')
    expect(expenseReportStatus({ status: 'VALIDATED', posted: true, lettered: false, totalCents: 0, waivedCents: 0 })).toBe('posted')
  })

  it('derives comptabilisée and remboursée from the entry and its lettering when nothing is waived', () => {
    expect(expenseReportStatus({ ...posted, lettered: false, waivedCents: 0 })).toBe('posted')
    expect(expenseReportStatus({ ...posted, lettered: true, waivedCents: 0 })).toBe('reimbursed')
  })

  it('leaves the workflow statuses of a report that is not posted unchanged', () => {
    expect(expenseReportStatus({ status: 'DRAFT', posted: false, lettered: false, totalCents: 10_000, waivedCents: 0 })).toBe('draft')
    expect(expenseReportStatus({ status: 'VALIDATED', posted: false, lettered: false, totalCents: 10_000, waivedCents: 0 })).toBe('validated')
  })
})

describe('abandoned label, tone and filter', () => {
  it('is labelled « Abandonnée » with the neutral tone', () => {
    expect(EXPENSE_STATUS_LABELS.abandoned).toBe('Abandonnée')
    expect(EXPENSE_STATUS_TONES.abandoned).toBe('neutral')
  })

  it('is offered by the list filter after reimbursed', () => {
    expect(EXPENSE_STATUS_FILTERS.slice(-2)).toEqual(['reimbursed', 'abandoned'])
  })
})
