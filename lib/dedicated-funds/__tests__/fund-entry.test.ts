import { describe, expect, it } from 'vitest'
import { fundEntryDescription, fundEntryLines } from '../fund-entry'

describe('draft entry of a report or a utilisation (ANC 2018-06 art. 132-1, 132-3, 320-2)', () => {
  it('debits 689x and credits 19x for a report, the 689x line being the tagged one', () => {
    expect(fundEntryLines('report', '194', 500_000)).toEqual([
      { code: '6894', label: "Reports en fonds dédiés sur subventions d'exploitation", debitCents: 500_000, creditCents: 0, tagged: true },
      { code: '194', label: "Fonds dédiés sur subventions d'exploitation", debitCents: 0, creditCents: 500_000, tagged: false },
    ])
  })

  it('debits 19x and credits 789x for a utilisation, the 789x line being the tagged one', () => {
    expect(fundEntryLines('utilisation', '196', 300_000)).toEqual([
      { code: '196', label: 'Fonds dédiés sur ressources liées à la générosité du public', debitCents: 300_000, creditCents: 0, tagged: false },
      { code: '7896', label: 'Utilisations des fonds dédiés sur ressources liées à la générosité du public', debitCents: 0, creditCents: 300_000, tagged: true },
    ])
  })

  it('uses 6895 and 195 for the contributions financières', () => {
    expect(fundEntryLines('report', '195', 100).map((l) => l.code)).toEqual(['6895', '195'])
  })

  it('labels the entry with the project', () => {
    expect(fundEntryDescription('report', "Camp d'été")).toBe("Report en fonds dédiés\u00a0: Camp d'été")
    expect(fundEntryDescription('utilisation', "Camp d'été")).toBe("Utilisation de fonds dédiés\u00a0: Camp d'été")
  })
})
