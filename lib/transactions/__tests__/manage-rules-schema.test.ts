/**
 * Body of POST /api/transaction-rules (RuleInputSchema): the donation source
 * is one of the two sources of DONATION_SOURCES or null, anything else is
 * refused with a French message.
 */

import { describe, expect, it } from 'vitest'
import { DONATION_SOURCE_INVALID_MESSAGE, RuleInputSchema } from '../manage-rules.service'
import { DONATION_SOURCES, ENTRY_DONATION_SOURCES, isDonationSource } from '../types'

describe('RuleInputSchema donationSource', () => {
  it.each(['transfer', 'helloasso', null])('accepts %s', (donationSource) => {
    expect(RuleInputSchema.parse({ name: 'Dons', donationSource }).donationSource).toBe(donationSource)
  })

  it('leaves the field undefined when it is omitted, so an update keeps the stored value', () => {
    expect(RuleInputSchema.parse({ name: 'Dons' }).donationSource).toBeUndefined()
  })

  it('refuses any other value with a French message', () => {
    const result = RuleInputSchema.safeParse({ name: 'Dons', donationSource: 'cheque' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(DONATION_SOURCE_INVALID_MESSAGE)
  })
})

describe('the expense_waiver donation source', () => {
  it('is accepted on entries, next to the two sources of the rules', () => {
    expect(ENTRY_DONATION_SOURCES).toEqual([...DONATION_SOURCES, 'expense_waiver'])
    expect(DONATION_SOURCES).toEqual(['transfer', 'helloasso'])
  })

  it('is refused on a transaction rule: a waiver is not a bank flow', () => {
    expect(isDonationSource('expense_waiver')).toBe(false)
    const result = RuleInputSchema.safeParse({ name: 'Dons', donationSource: 'expense_waiver' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(DONATION_SOURCE_INVALID_MESSAGE)
  })
})
