import { describe, expect, it } from 'vitest'

import { organizationSlugFrom } from '@/lib/banking/providers/helloasso/config'

describe('organizationSlugFrom', () => {
  it.each([
    ['https://www.helloasso.com/associations/les-amis-du-parc/formulaires/1', 'les-amis-du-parc'],
    ['https://www.helloasso.com/associations/les-amis-du-parc', 'les-amis-du-parc'],
    ['helloasso.com/associations/les-amis-du-parc/', 'les-amis-du-parc'],
    ['  https://www.helloasso.com/associations/les-amis-du-parc?utm_source=x#haut ', 'les-amis-du-parc'],
    ['  les-amis-du-parc ', 'les-amis-du-parc'],
    // A slug has no capital: a phone capitalises the first letter typed
    ['Les-Amis-du-Parc', 'les-amis-du-parc'],
    ['https://www.helloasso.com/associations/Les-Amis-du-Parc', 'les-amis-du-parc'],
    // Not an address of an association page: only lowercased, for the schema to refuse
    ['https://www.helloasso.com/e/reunion', 'https://www.helloasso.com/e/reunion'],
    ['https://example.com/associations/les-amis', 'https://example.com/associations/les-amis'],
  ])('reads %s', (typed, slug) => {
    expect(organizationSlugFrom(typed)).toBe(slug)
  })
})
