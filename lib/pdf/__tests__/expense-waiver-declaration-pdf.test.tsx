// @vitest-environment node
/**
 * The waiver declaration of a volunteer (abandon de frais): the association,
 * the volunteer, the report, the amounts and the sentence that turns the
 * expenses into a gift (BOI-IR-RICI-250-20 §170 to 240), then blanks for the
 * date and the signature. Rendered for real and read back as text.
 */

import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToBuffer } from '@react-pdf/renderer'

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { pdfTextLines } from '@/lib/receipts/read/pdf-text'
import { ExpenseWaiverDeclarationPDF } from '../templates/expense-waiver-declaration-pdf'

const declaration = {
  associationName: 'EBVN',
  volunteerName: 'Camille Martin',
  reportNumber: 'NDF-0007',
  periodStart: '2026-03-01',
  periodEnd: '2026-03-31',
  totalCents: 45_678,
  amountCents: 1_234,
}

async function textOf(over: Partial<typeof declaration> = {}): Promise<string> {
  const document = <ExpenseWaiverDeclarationPDF {...declaration} {...over} />
  const lines = await pdfTextLines(new Uint8Array(await renderToBuffer(document as Parameters<typeof renderToBuffer>[0])))
  if (!lines) throw new Error('The PDF has no text')
  return lines.join('\n').replace(/\u00a0|\u202f/g, ' ')
}

describe('expense waiver declaration PDF', () => {
  it('names the association, the volunteer, the report number and its period', async () => {
    const text = await textOf()
    expect(text).toContain('EBVN')
    expect(text).toContain('Camille Martin')
    expect(text).toContain('NDF-0007')
    expect(text).toContain('01/03/2026')
    expect(text).toContain('31/03/2026')
  })

  it('shows the report total and the amount waived', async () => {
    const text = await textOf()
    expect(text).toContain('456,78 €')
    expect(text).toContain('12,34 €')
  })

  it('carries the sentence that leaves the expenses to the association as a gift', async () => {
    const text = (await textOf()).replace(/\s+/g, ' ')
    expect(text).toContain("certifie renoncer au remboursement des frais ci-dessus et les laisser à l'association en tant que don")
  })

  it('ends with the blanks for the date and the signature', async () => {
    const text = await textOf()
    expect(text).toContain('Date :')
    expect(text).toContain('Signature :')
  })
})
