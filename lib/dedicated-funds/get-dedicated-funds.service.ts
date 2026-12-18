export interface FundAmounts {
  openingCents: number
  reportsCents: number
  utilisationsCents: number
  closingCents: number
}

export async function getDedicatedFunds(_companyId: string, _fiscalYearId: string): Promise<never> {
  throw new Error('not implemented')
}
