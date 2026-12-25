/**
 * The statement of the year: grouped by State, in date order, with a total
 * per State (décret n° 2021-1812 art. 3 and 4; règlement ANC 2018-06 art.
 * 434-3). A resource counts without an entry, or when its entry is validated
 * and not reversed.
 */

import { describe, expect, it } from 'vitest'
import { buildStatement, type StatementResource } from '../statement'

const validated = { id: 'e', number: '12', status: 'validated' as const, reversed: false }

const resource = (id: string, country: string, date: string, amountCents: number, entry: StatementResource['entry'] = validated): StatementResource => ({
  id,
  fiscalYearId: 'fy',
  country,
  contributorKind: 'legal_person',
  nature: 'cash_gift',
  channel: 'direct',
  paymentMethod: 'transfer',
  date,
  periodEnd: null,
  amountCents,
  entry,
})

describe('statement of foreign resources', () => {
  it('groups by State sorted by French name, rows in date order, with a total per State and overall', () => {
    const statement = buildStatement([
      resource('ch-june', 'CH', '2026-06-01', 10_000),
      resource('us', 'US', '2026-02-01', 2_000),
      resource('de', 'DE', '2026-05-01', 300),
      resource('ch-march', 'CH', '2026-03-01', 5),
    ])
    // Allemagne, États-Unis (É sorts with E), Suisse
    expect(statement.groups.map((g) => [g.countryName, g.resources.map((r) => r.id), g.totalCents])).toEqual([
      ['Allemagne', ['de'], 300],
      ['États-Unis', ['us'], 2_000],
      ['Suisse', ['ch-march', 'ch-june'], 10_005],
    ])
    expect(statement.totalCents).toBe(12_305)
    expect(statement.resources.map((r) => r.id)).toEqual(['us', 'ch-march', 'de', 'ch-june'])
  })

  it('counts a resource without entry or on a validated entry, and says why it leaves the others out', () => {
    const statement = buildStatement([
      resource('no-entry', 'CH', '2026-01-01', 1, null),
      resource('booked', 'CH', '2026-01-02', 20),
      resource('draft', 'CH', '2026-01-03', 300, { ...validated, status: 'draft' }),
      resource('reversed', 'CH', '2026-01-04', 4_000, { ...validated, reversed: true }),
    ])
    expect(statement.resources.map((r) => [r.id, r.countedReason])).toEqual([
      ['no-entry', null],
      ['booked', null],
      ['draft', 'draft'],
      ['reversed', 'reversed'],
    ])
    expect(statement.groups).toMatchObject([{ country: 'CH', totalCents: 21 }])
    expect(statement.groups[0].resources).toHaveLength(4)
    expect(statement.totalCents).toBe(21)
  })

  it('is empty without resources', () => {
    expect(buildStatement([])).toEqual({ resources: [], groups: [], totalCents: 0 })
  })
})
