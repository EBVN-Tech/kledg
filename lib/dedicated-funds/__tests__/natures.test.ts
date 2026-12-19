import { describe, expect, it } from 'vitest'
import { FUND_NATURES, classifyFundAccount, natureInfo } from '../natures'

describe('fund natures (ANC 2018-06 art. 320-2)', () => {
  it('links each fund account to its report and utilisation accounts', () => {
    expect(FUND_NATURES.map((n) => [n.fundAccount, n.reportAccount, n.utilisationAccount, n.resourceAccount])).toEqual([
      ['194', '6894', '7894', '74'],
      ['195', '6895', '7895', '755'],
      ['196', '6896', '7896', '754'],
    ])
    expect(natureInfo('195').label).toBe("Contributions financières d'autres organismes")
  })

  it('reads the nature and the side of a 689x or 789x account, sub-accounts included', () => {
    expect(classifyFundAccount('6894')).toEqual({ nature: '194', kind: 'report' })
    expect(classifyFundAccount('689600')).toEqual({ nature: '196', kind: 'report' })
    expect(classifyFundAccount('7895')).toEqual({ nature: '195', kind: 'utilisation' })
    expect(classifyFundAccount('789410')).toEqual({ nature: '194', kind: 'utilisation' })
  })

  it('ignores any other account, including the 6815 provisions and the 7 classes', () => {
    expect(classifyFundAccount('6815')).toBeNull()
    expect(classifyFundAccount('74')).toBeNull()
    expect(classifyFundAccount('706000')).toBeNull()
  })
})
