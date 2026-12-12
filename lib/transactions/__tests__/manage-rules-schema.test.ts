/**
 * Body of POST /api/transaction-rules (RuleInputSchema): the donation source
 * is one of the two sources of DONATION_SOURCES or null, anything else is
 * refused with a French message.
 */

import { describe, expect, it } from 'vitest'
import { DONATION_SOURCE_INVALID_MESSAGE, RuleInputSchema } from '../manage-rules.service'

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
