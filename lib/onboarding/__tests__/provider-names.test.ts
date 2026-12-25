import { describe, expect, it } from 'vitest'

import { BANK_PROVIDERS } from '@/lib/banking/providers'
import { BANK_PROVIDER_NAMES } from '../provider-names'

describe('BANK_PROVIDER_NAMES', () => {
  it('names HelloAsso in the sentences of the getting started card', () => {
    expect(BANK_PROVIDER_NAMES.HELLOASSO).toBe('HelloAsso')
  })

  it('names every bank connection provider', () => {
    expect(BANK_PROVIDERS.filter((provider) => !BANK_PROVIDER_NAMES[provider])).toEqual([])
  })
})
