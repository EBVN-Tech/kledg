export interface StatementResource {
  id: string
  fiscalYearId: string
  country: string
  contributorKind: string
  nature: string
  channel: string
  paymentMethod: string | null
  date: string
  periodEnd: string | null
  amountCents: number
  entry: { id: string; number: string; status: 'draft' | 'validated'; reversed: boolean } | null
}

export interface ForeignResourceStatement {
  resources: Array<StatementResource & { countedReason: 'draft' | 'reversed' | null }>
  groups: Array<{ country: string; countryName: string; resources: ForeignResourceStatement['resources']; totalCents: number }>
  totalCents: number
}

export function buildStatement(_resources: readonly StatementResource[]): ForeignResourceStatement {
  return { resources: [], groups: [], totalCents: 0 }
}
